// Run: pnpm exec vitest run src/renderer/src/utils/reactiveIpcFlows.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { computed, defineComponent, ref } from 'vue'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { HostNode, renderer } from '../../../../tests/vueHost'
import {
  MINI_PLAYER_CHANNELS,
  miniPlayerTrackTarget,
  type MiniPlayerCommand
} from '@shared/miniPlayerWindow'
import { useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from './libraryUtils'
import emitter from './mitt'
import { appendOrderedTracksToMixtape } from './mixtapePlaylistAppend'
import { exportPlayingSong } from '@renderer/pages/modules/songPlayer/exportPlayingSong'
import { handleSongExportMenuAction } from '@renderer/pages/modules/songsArea/composables/songItemContextMenuExportActions'
import { usePlayerControlsLogic } from '@renderer/pages/modules/songPlayer/usePlayerControlsLogic'
import { useHorizontalBrowseDeckMove } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckMove'
import { useHorizontalBrowseDeckDelete } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckDelete'
import { useMainPlayerMiniPlayer } from '@renderer/pages/modules/songPlayer/useMainPlayerMiniPlayer'
import { removeQqPlayerDownloads } from './qqMusicSourceActions'
import { importQqPlaylist } from './qqMusicPlaylistImport'
import { importQqTracks, queueRow } from './qqMusic'
import confirm from '@renderer/components/confirmDialog'
import exportDialog from '@renderer/components/exportDialog'
import openPlaylistImportDialog from '@renderer/components/streamingPlaylistImportDialog'
import { useMiniPlayerHost } from '@renderer/composables/miniPlayer/useMiniPlayerHost'
import { usePioneerTrackCopyDialog } from '@renderer/pages/modules/pioneerSongsArea/usePioneerTrackCopyDialog'
import { useI18n } from '@renderer/composables/useI18n'
import type { ISongInfo } from 'src/types/globals'

vi.mock('@renderer/utils/libraryUtils', () => ({
  default: {
    getLibraryTreeByUUID: vi.fn(),
    findDirPathByUuid: vi.fn(() => 'D:/Target'),
    buildDisplayPathByUuid: vi.fn(() => 'Library / Source')
  }
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/components/exportDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/components/streamingPlaylistImportDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/components/selectSongListDialog', () => ({
  default: vi.fn(async () => ({ uuid: 'target-list' }))
}))
vi.mock('@renderer/pages/modules/songPlayer/webAudioPlayer', () => ({
  WebAudioPlayer: class {}
}))
vi.mock('@renderer/pages/modules/songPlayer/usePlayerDeleteAllAbove', () => ({
  createDelAllAbove: () => vi.fn()
}))
vi.mock('@renderer/composables/rekordboxDesktop/usePioneerUsbPlaybackDeletion', () => ({
  usePioneerUsbPlaybackDeletion: vi.fn()
}))
vi.mock('@renderer/composables/miniPlayer/useMiniPlayerHost', () => ({
  useMiniPlayerHost: vi.fn()
}))
vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: ref('zh-CN') })
}))
vi.mock('@renderer/i18n', () => ({ setLocale: vi.fn() }))

const songPath = 'D:/Music/Track.mp3'
const invoke = vi.fn((channel: string, ...args: unknown[]): Promise<unknown> => {
  // Electron rejects Proxy values anywhere inside its argument graph.
  structuredClone(args)
  if (channel === 'songList:resolve-by-file-path') {
    return Promise.resolve({ songListUuid: 'source-list' })
  }
  if (channel === 'mixtape:copy-files-to-vault') {
    return Promise.resolve([{ sourcePath: songPath, targetPath: 'D:/Vault/Track.mp3' }])
  }
  return Promise.resolve(channel === 'mixtape:append' ? { inserted: 1, skippedNoBpm: 0 } : [])
})

const createSong = (): ISongInfo => ({
  filePath: songPath,
  fileName: 'Track.mp3',
  fileFormat: 'MP3',
  cover: { format: 'image/png', data: new Uint8Array([1, 2, 3]) },
  title: 'Track',
  artist: 'Artist',
  album: undefined,
  duration: '03:00',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined,
  energyAnalysis: {
    version: 11,
    model: 'musicnn-deam-emomusic-structure-v11',
    sustainedScore: 5,
    averageScore: 5,
    medianScore: 5,
    peakScore: 7,
    rangeScore: 2,
    confidence: 0.9,
    patchCount: 2,
    energyCurve: [{ timeMs: 0, score: 5, role: 'intro' }]
  },
  hotCues: [{ slot: 0, sec: 12, label: 'Start' }],
  memoryCues: [{ sec: 24, comment: 'Verse' }]
})

vi.mock('@renderer/components/setCueDialog', () => ({
  default: async (rows: { index: number }[]) => new Set(rows.map((row) => row.index))
}))

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  vi.mocked(libraryUtils.getLibraryTreeByUUID).mockImplementation((uuid) => ({
    uuid,
    type: uuid === 'source-list' ? 'songList' : uuid === 'target-set' ? 'setList' : 'mixtapeList',
    dirName: uuid
  }))
})

afterEach(() => {
  emitter.all.clear()
  vi.unstubAllGlobals()
})

const prepareRuntime = () => {
  const runtime = useRuntimeStore()
  runtime.songsArea.songListUUID = 'source-list'
  runtime.songsArea.songInfoArr = [createSong()]
  runtime.playingData.playingSong = runtime.songsArea.songInfoArr[0]
  runtime.playingData.playingSongListUUID = 'source-list'
  runtime.playingData.playingSongListData = runtime.songsArea.songInfoArr
  return runtime
}

const expectSnapshotSubmitted = (channel: string) => {
  const call = invoke.mock.calls.find(([name]) => name === channel)
  expect(call).toBeDefined()
  expect(() => structuredClone(call)).not.toThrow()
  const snapshot = expect.objectContaining({
    energyAnalysis: createSong().energyAnalysis,
    hotCues: createSong().hotCues,
    memoryCues: createSong().memoryCues
  })
  expect(call?.[1]).toEqual(
    expect.objectContaining({
      items: [
        expect.objectContaining(
          channel === 'setList:append-items' ? { analysis: snapshot } : { info: snapshot }
        )
      ]
    })
  )
}

const playerControls = (runtime: ReturnType<typeof prepareRuntime>) =>
  usePlayerControlsLogic({
    runtime,
    audioPlayer: ref(null),
    bpm: ref<number | string>(''),
    waveformShow: ref(false),
    selectSongListDialogShow: ref(false),
    selectSongListDialogLibraryName: ref(''),
    selectSongListDialogActionMode: ref('move'),
    isInternalSongChange: ref(false),
    requestLoadSong: vi.fn(),
    setLoadPlayIntent: vi.fn(),
    ignoreNextEmptyError: ref(false)
  })

describe('reactive data crossing IPC boundaries', () => {
  it.each([
    ['serato', 'Serato'],
    ['traktor', 'Traktor'],
    ['engineDj', 'Engine DJ']
  ] as const)('protects %s audio in deck and player file actions', async (kind, name) => {
    const runtime = prepareRuntime()
    const source = kind + ':library:3'
    const song = runtime.playingData.playingSong!
    runtime.playingData.playingSongListUUID = source
    runtime.horizontalBrowseDecks.topSongListUUID = source
    const ejectDeckSong = vi.fn()
    const controls = playerControls(runtime)
    const deck = useHorizontalBrowseDeckDelete({
      runtime,
      getDeckSong: () => song,
      ejectDeckSong
    })
    await deck.deleteDeckSong('top')
    await controls.delSong()
    expect(invoke).not.toHaveBeenCalled()
    expect(ejectDeckSong).not.toHaveBeenCalled()
    // Smart playlist rows can retain the source metadata under a different list UUID.
    song.externalLibraryKind = kind
    runtime.playingData.playingSongListUUID = 'saved-filter'
    controls.moveToSetLibrary()
    await controls.handleMoveSong('target-set')
    expect(invoke).toHaveBeenCalledWith(
      'setList:append-custody-items',
      expect.objectContaining({
        items: [
          expect.objectContaining({
            originPathSnapshot: name
          })
        ]
      })
    )
  })

  it.each(['lookup', 'confirm'] as const)(
    'cancels a stale deck deletion during %s',
    async (stage) => {
      const runtime = prepareRuntime()
      let loaded = createSong()
      const ejectDeckSong = vi.fn()
      const deck = useHorizontalBrowseDeckDelete({
        runtime,
        getDeckSong: () => loaded,
        ejectDeckSong
      })
      const ipc = vi.mocked(window.electron.ipcRenderer.invoke)
      let finish!: () => void
      if (stage === 'lookup') {
        ipc.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = () => resolve({ songListUuid: 'source-list' })
            })
        )
      } else {
        ipc.mockResolvedValueOnce({ songListUuid: RECYCLE_BIN_UUID })
        vi.mocked(confirm).mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = () => resolve('confirm')
            })
        )
      }
      const deleting = deck.deleteDeckSong('top')
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
      if (stage === 'lookup') runtime.horizontalBrowseDecks.topSongListUUID = 'another-source'
      else loaded = { ...loaded, filePath: 'D:/Other/chosen.wav' }
      finish()
      await deleting
      expect(ipc.mock.calls.map(([channel]) => channel)).toEqual(['songList:resolve-by-file-path'])
      expect(ejectDeckSong).not.toHaveBeenCalled()
    }
  )

  it('keeps the replacement deck song when a previously requested file deletion finishes', async () => {
    const runtime = prepareRuntime()
    let loaded = createSong()
    const ejectDeckSong = vi.fn()
    let finish!: (summary: unknown) => void
    const ipc = vi.mocked(window.electron.ipcRenderer.invoke)
    ipc.mockResolvedValueOnce({ songListUuid: 'source-list' })
    ipc.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const deck = useHorizontalBrowseDeckDelete({
      runtime,
      getDeckSong: () => loaded,
      ejectDeckSong
    })
    const deleting = deck.deleteDeckSong('top')
    await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith('delSongsAwaitable', expect.anything()))
    loaded = { ...loaded, filePath: 'D:/Other/chosen.wav' }
    finish({ total: 1, success: 1, removedPaths: [songPath] })
    await deleting
    expect(ejectDeckSong).not.toHaveBeenCalled()
  })
  it.each(['serato', 'traktor', 'desktop', 'usb'])(
    'copies a %s deck track without replacing the loaded original',
    async (kind) => {
      const runtime = prepareRuntime()
      runtime.horizontalBrowseDecks.topSongListUUID = kind + ':fixture:1'
      const song = createSong()
      const setDeckSong = vi.fn()
      const move = useHorizontalBrowseDeckMove({ getDeckSong: () => song, setDeckSong })
      move.openDeckMoveDialog('top', 'FilterLibrary', 'move')
      expect(move.selectSongListDialogActionMode.value).toBe('copy')
      vi.mocked(libraryUtils.getLibraryTreeByUUID).mockImplementation((uuid) => ({
        uuid,
        type: 'songList',
        dirName: uuid
      }))
      vi.mocked(window.electron.ipcRenderer.invoke)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(['D:/Target/Track.mp3'])
      await move.handleDeckMoveSong('target')
      expect(invoke).toHaveBeenCalledWith(
        'moveSongsToDir',
        [songPath],
        'D:/Target',
        expect.objectContaining({ mode: 'copy' })
      )
      expect(setDeckSong).not.toHaveBeenCalled()
    }
  )
  it('shows the source position in a QQ playlist and the actual filename in Downloads', () => {
    const track = {
      mid: '00123456789abc',
      artist: 'Artist',
      title: 'Track',
      album: '',
      seconds: 60,
      canDownload: true,
      playlistTrackNumber: 4
    }
    expect(queueRow('liked', track)).toMatchObject({
      fileName: 'Artist - Track',
      playlistTrackNumber: 4
    })
    const localTrack = {
      ...track,
      playlistTrackNumber: undefined,
      downloaded: true,
      localFilePath: 'D:\\downloads\\cached.flac'
    }
    expect(queueRow('downloaded', localTrack)).toMatchObject({
      fileName: 'cached.flac',
      fileFormat: 'FLAC',
      container: 'FLAC',
      playlistTrackNumber: undefined
    })
  })

  it('copies an entire QQ playlist in source order with batch deduplication and preserves the source', async () => {
    const destination = {
      songListPath: 'library/FilterLibrary/Local',
      songListUuid: 'target-list',
      isPushSongFingerprintLibrary: true,
      deduplicateMode: 'batch' as const
    }
    const mids = ['00123456789012', '00123456789013']
    invoke.mockResolvedValueOnce(mids.map((mid) => ({ mid }))).mockResolvedValueOnce({
      imported: 1,
      skippedDuplicate: 1,
      skippedUnavailable: 0,
      failed: 0,
      importedSongIds: mids.slice(0, 1),
      skippedDuplicateSongIds: mids.slice(1),
      errorSamples: []
    })
    vi.mocked(openPlaylistImportDialog).mockResolvedValueOnce(destination)
    await importQqPlaylist('liked', 'FilterLibrary')
    expect(invoke.mock.calls).toEqual([
      ['qqmusic:tracks', 'liked'],
      [
        'qqmusic:import',
        {
          playlistId: 'liked',
          mids,
          songListPath: destination.songListPath,
          songListUUID: destination.songListUuid,
          pushFingerprintLibrary: true,
          deduplicateMode: 'batch'
        }
      ]
    ])
  })

  it.each([0, 1])(
    'reports missing QQ selection entries when %i tracks reach the SET',
    async (added) => {
      const hint = vi.fn()
      emitter.on('songsArea/clipboardHint', hint)
      invoke.mockResolvedValueOnce({ added, missing: 2 - added })
      await importQqTracks(
        'liked',
        ['00123456789012', '00123456789013'],
        'SetLibrary',
        'target-set'
      )
      expect(confirm).toHaveBeenCalledWith(
        expect.objectContaining({ content: ['qqMusic.setSelectionChanged'] })
      )
      expect(hint).not.toHaveBeenCalled()
    }
  )

  it.each(['set', 'mixtape', 'usb-set', 'desktop-set'] as const)(
    'main player adds a song to %s',
    async (target) => {
      const runtime = prepareRuntime()
      const custody = target === 'usb-set' || target === 'desktop-set'
      if (custody) {
        runtime.playingData.playingSongListUUID = `${target === 'usb-set' ? 'usb' : 'desktop'}:playlist`
        runtime.playingData.playingSong!.externalSourceKind =
          target === 'usb-set' ? 'usb' : 'desktop'
      }
      const controls = playerControls(runtime)
      if (target !== 'mixtape') controls.moveToSetLibrary()
      else {
        // A Set source is copied into a Mixtape.
        runtime.playingData.playingSongListUUID = 'source-set'
        vi.mocked(libraryUtils.getLibraryTreeByUUID).mockImplementation((uuid) => ({
          uuid,
          type: uuid === 'source-set' ? 'setList' : 'mixtapeList',
          dirName: uuid
        }))
        controls.moveToMixtapeLibrary()
      }
      await controls.handleMoveSong(target !== 'mixtape' ? 'target-set' : 'target-list')
      if (custody) {
        expect(invoke).toHaveBeenCalledExactlyOnceWith('setList:append-custody-items', {
          playlistUuid: 'target-set',
          items: [
            {
              song: runtime.playingData.playingSong,
              originPathSnapshot: target === 'usb-set' ? 'Pioneer USB' : 'rekordbox'
            }
          ]
        })
        // Completion must release the operation flag for the next addition.
        controls.moveToSetLibrary()
        await controls.handleMoveSong('target-set')
        expect(invoke).toHaveBeenCalledTimes(2)
      } else {
        expectSnapshotSubmitted(target === 'set' ? 'setList:append-items' : 'mixtape:append')
      }
    }
  )

  it.each(['main', 'deck'] as const)(
    'keeps the playing USB source and its tempo when adding from %s',
    async (player) => {
      const runtime = prepareRuntime()
      const source = 'usb:drive-A:11'
      const song = Object.assign(runtime.playingData.playingSong!, {
        externalSourceKind: 'usb' as const,
        externalSourceName: 'USB A',
        bpm: 128,
        key: '8A'
      })
      runtime.pioneerDeviceLibrary.selectedSourceName = 'USB B'
      runtime.playingData.playingSongListUUID = source
      runtime.horizontalBrowseDecks.topSongListUUID = source
      if (player === 'main') {
        const controls = playerControls(runtime)
        controls.moveToMixtapeLibrary()
        await controls.handleMoveSong('target-list')
      } else {
        const move = useHorizontalBrowseDeckMove({ getDeckSong: () => song, setDeckSong: vi.fn() })
        move.openDeckMoveDialog('top', 'MixtapeLibrary')
        await move.handleDeckMoveSong('target-list')
      }
      expect(invoke).toHaveBeenCalledWith('mixtape:append', {
        playlistId: 'target-list',
        items: [
          expect.objectContaining({
            filePath: 'D:/Vault/Track.mp3',
            originPathSnapshot: 'USB A',
            info: expect.objectContaining({ originalBpm: 128, originalKey: '8A' })
          })
        ]
      })
    }
  )

  it.each(['move', 'copy'] as const)('deck player adds to Mixtape in %s mode', async (mode) => {
    const runtime = prepareRuntime()
    runtime.horizontalBrowseDecks.topSongListUUID = 'source-list'
    const move = useHorizontalBrowseDeckMove({
      getDeckSong: () => runtime.playingData.playingSong,
      setDeckSong: vi.fn()
    })
    move.openDeckMoveDialog('top', 'MixtapeLibrary', mode)
    await move.handleDeckMoveSong('target-list')
    expectSnapshotSubmitted('mixtape:append')
    expect(invoke).toHaveBeenCalledWith(
      'mixtape:append',
      expect.objectContaining({
        items: [
          expect.objectContaining({
            originPathSnapshot: 'Library / Source',
            originPlaylistUuid: 'source-list'
          })
        ]
      })
    )
  })

  it('adds an audition track to a Mixtape without moving the audio or interrupting playback', async () => {
    const runtime = prepareRuntime()
    const song = runtime.playingData.playingSong
    runtime.playingData.playingSongListUUID = EXTERNAL_PLAYLIST_UUID
    vi.mocked(libraryUtils.getLibraryTreeByUUID).mockImplementation((uuid) =>
      uuid === 'target-list' ? { uuid, type: 'mixtapeList', dirName: 'Target' } : null
    )
    const controls = playerControls(runtime)
    controls.moveToMixtapeLibrary()
    await controls.handleMoveSong('target-list')
    expect(invoke.mock.calls.map(([channel]) => channel)).toEqual(['mixtape:append'])
    expect(invoke.mock.calls[0][1]).toMatchObject({
      items: [{ filePath: songPath, originPathSnapshot: 'library.externalPlaylist' }]
    })
    expect(runtime.playingData.playingSong).toBe(song)
  })

  it('adds ordered reactive tracks to a Mixtape', async () => {
    const runtime = prepareRuntime()
    await appendOrderedTracksToMixtape({
      entries: runtime.songsArea.songInfoArr.map((song) => ({ song }))
    })
    expectSnapshotSubmitted('mixtape:append')
  })

  it.each(['MixtapeLibrary', 'SetLibrary'] as const)(
    'copies external reactive song snapshots into %s',
    async (target) => {
      const runtime = prepareRuntime()
      const songs = runtime.songsArea.songInfoArr
      const copy = usePioneerTrackCopyDialog({
        resolveTrackKey: (song) => song.filePath,
        resolveSelectedTracksByKeys: () => songs,
        resolveSelectedTracks: () => songs,
        resolveExistingOperationTracks: async () => ({ missingTracks: [], existingTracks: songs }),
        showFileMissingHint: vi.fn(),
        normalizePath: (path) => path,
        buildSongSnapshot: (filePath, song) => ({
          ...song,
          cover: null,
          filePath,
          key: song.key,
          originalKey: song.key,
          originalBpm: song.bpm,
          energyScore: song.energyScore,
          energyAlgorithmVersion: song.energyAlgorithmVersion,
          energyAnalysis: song.energyAnalysis,
          hotCues: song.hotCues || [],
          memoryCues: song.memoryCues || []
        }),
        getOriginPath: () => 'External Library'
      })
      copy.openCopyTargetDialog(target, songs)
      await copy.handleSelectSongListDialogConfirm('target-list')
      if (target === 'SetLibrary') {
        expect(invoke).toHaveBeenCalledExactlyOnceWith('setList:append-custody-items', {
          playlistUuid: 'target-list',
          items: [{ song: songs[0], originPathSnapshot: 'External Library' }]
        })
      } else {
        expectSnapshotSubmitted('mixtape:append')
      }
    }
  )

  it.each([false, true])(
    'preserves a newly opened audition when removal of the last managed track settles (success=%s)',
    async (success) => {
      const runtime = prepareRuntime()
      let finish!: () => void
      vi.mocked(window.electron.ipcRenderer.invoke).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () =>
              resolve({
                total: 1,
                success: success ? 1 : 0,
                failed: success ? 0 : 1,
                removedPaths: success ? [songPath] : []
              })
          })
      )
      const deletion = playerControls(runtime).delSong()
      await vi.waitFor(() =>
        expect(invoke).toHaveBeenCalledWith('delSongsAwaitable', expect.anything())
      )
      const external = { ...createSong(), filePath: 'D:/Audition/new.mp3' }
      runtime.playingData.playingSongListUUID = EXTERNAL_PLAYLIST_UUID
      runtime.playingData.playingSong = external
      runtime.playingData.playingSongListData = [external]
      finish()
      await deletion
      expect(runtime.playingData.playingSongListUUID).toBe(EXTERNAL_PLAYLIST_UUID)
      expect(runtime.playingData.playingSong).toEqual(external)
      expect(runtime.playingData.playingSongListData).toEqual([external])
    }
  )

  it('keeps the new playback and the original audition row when a pending move fails', async () => {
    const runtime = prepareRuntime()
    const original = createSong()
    const next = { ...original, filePath: 'D:/Music/Next.mp3' }
    runtime.externalPlaylist.songs = [original, next]
    runtime.playingData.playingSongListUUID = EXTERNAL_PLAYLIST_UUID
    runtime.playingData.playingSong = original
    runtime.playingData.playingSongListData = [original, next]
    vi.mocked(libraryUtils.getLibraryTreeByUUID).mockImplementation((uuid) => ({
      uuid,
      type: 'songList',
      dirName: uuid
    }))
    let reject!: (error: Error) => void
    vi.mocked(window.electron.ipcRenderer.invoke).mockImplementationOnce(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        })
    )
    const controls = playerControls(runtime)
    const move = controls.handleMoveSong('target', {
      libraryName: 'FilterLibrary',
      actionMode: 'move'
    })
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        'moveSongsToDir',
        expect.anything(),
        expect.anything(),
        expect.anything()
      )
    )
    const chosen = { ...original, filePath: 'D:/Other/chosen.mp3' }
    runtime.playingData.playingSongListUUID = 'other'
    runtime.playingData.playingSong = chosen
    runtime.playingData.playingSongListData = [chosen]
    reject(new Error('disk unavailable'))
    await move
    expect(runtime.playingData.playingSong).toEqual(chosen)
    expect(runtime.playingData.playingSongListData).toEqual([chosen])
    expect(runtime.externalPlaylist.songs).toEqual([original, next])
    expect(invoke.mock.calls.some(([channel]) => channel === 'check-path-exists')).toBe(false)
  })

  it('drops a deck transfer when its target song changed while the dialog was open', async () => {
    const runtime = prepareRuntime()
    const deckMove = useHorizontalBrowseDeckMove({
      getDeckSong: () => runtime.playingData.playingSong,
      setDeckSong: vi.fn()
    })
    deckMove.openDeckMoveDialog('top', 'FilterLibrary')
    runtime.playingData.playingSong = { ...createSong(), filePath: 'D:/Other.mp3' }
    await deckMove.handleDeckMoveSong('target')
    expect(invoke).not.toHaveBeenCalled()
  })

  it('uses the mini-player copy choice and ignores an earlier main-window move context', async () => {
    const runtime = prepareRuntime()
    const controls = playerControls(runtime)
    controls.moveToSetLibrary()
    const current = { ...createSong(), filePath: 'D:/Audition/New.mp3' }
    runtime.playingData.playingSong = current
    runtime.playingData.playingSongListUUID = 'audition'
    runtime.playingData.playingSongListData = [current]
    vi.mocked(libraryUtils.getLibraryTreeByUUID).mockImplementation((uuid) => ({
      uuid,
      type: 'songList',
      dirName: uuid
    }))
    await controls.handleMoveSong('target', { actionMode: 'copy', libraryName: 'FilterLibrary' })
    expect(invoke).toHaveBeenCalledWith(
      'moveSongsToDir',
      [current.filePath],
      'D:/Target',
      expect.objectContaining({ mode: 'copy' })
    )
    expect(runtime.playingData.playingSong?.filePath).toBe(current.filePath)
  })

  it.each(['source-list', 'traktor:fixture:1', 'serato:fixture:1'])(
    'exports %s from the mini player with its binary cover intact',
    async (listUUID) => {
      const runtime = prepareRuntime()
      runtime.playingData.playingSongListUUID = listUUID
      const action = vi.fn()
      useMainPlayerMiniPlayer({
        runtime,
        audioPlayer: ref(null),
        isPlaying: computed(() => false),
        playerCurrentSeconds: ref(0),
        playerWaveformDurationSec: computed(() => 180),
        playerWaveformRenderRevision: ref(0),
        waveformShow: ref(false),
        bpm: ref<number | string>(''),
        isInternalSongChange: ref(false),
        requestLoadSong: action,
        play: action,
        actions: {
          jumpSection: action,
          playAtSeconds: action,
          pause: action,
          togglePlayPause: action,
          nextSong: action,
          previousSong: action,
          fastForward: action,
          fastBackward: action,
          delSong: action,
          delAllAbove: action,
          handleMoveSong: async () => {},
          setPlaybackRangeStartPercent: action,
          setPlaybackRangeEndPercent: action,
          savePlaybackRange: action,
          togglePlaybackRange: action
        },
        setVolume: action,
        getVolume: () => 1
      })
      const host = vi.mocked(useMiniPlayerHost).mock.calls[0][0]
      await host.actions.exportTrackWithFolder('D:/Export', listUUID !== 'source-list')
      const call = invoke.mock.calls.find(([name]) => name === 'exportSongsToDir')
      expect(() => structuredClone(call)).not.toThrow()
      expect(call?.[3]).toEqual([createSong()])
      expect(call?.[2]).toBe(false)
      expect(runtime.playingData.playingSong?.filePath).toBe(songPath)
    }
  )

  it('keeps the newly playing song when an earlier export finishes deleting its source', async () => {
    const runtime = prepareRuntime()
    const source = runtime.playingData.playingSong!
    const next = { ...createSong(), filePath: 'D:/Audition/Next.mp3' }
    runtime.playingData.playingSongListData = [source, next]
    const result = { removedPaths: [source.filePath], removedSetItemIds: [] }
    let finish!: () => void
    vi.mocked(window.electron.ipcRenderer.invoke).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(result)
        })
    )
    const requestLoadSong = vi.fn()
    const exporting = exportPlayingSong(
      {
        runtime,
        audioPlayer: ref(null),
        waveformShow: ref(true),
        bpm: ref<number | string>(''),
        isInternalSongChange: ref(false),
        requestLoadSong
      },
      source,
      'source-list',
      'D:/Export',
      true
    )
    runtime.playingData.playingSong = next
    finish()
    await exporting
    expect(runtime.playingData.playingSong).toEqual(next)
    expect(runtime.playingData.playingSongListData).toEqual([next])
    expect(requestLoadSong).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'applies only removals reported for the original playlist (removed: %s)',
    async (removed) => {
      const runtime = prepareRuntime()
      const source = runtime.songsArea.songInfoArr[0]
      const other = { ...source, filePath: 'D:/Music/Other.mp3' }
      runtime.songsArea.selectedSongFilePath = [source.filePath, other.filePath]
      runtime.playingData.playingSongListData = [source, other]
      runtime.playingData.playingSong = other
      vi.mocked(exportDialog).mockResolvedValueOnce({
        folderPathVal: 'D:/Export',
        deleteSongsAfterExport: true,
        useSetOrderFileNames: false,
        generateM3u8: false
      })
      const event = vi.fn()
      emitter.on('songsRemoved', event)
      invoke.mockImplementationOnce(async () => {
        expect(runtime.isProgressing).toBe(true)
        runtime.songsArea.songListUUID = 'other-list'
        runtime.songsArea.selectedSongFilePath = [other.filePath]
        return {
          total: 2,
          failed: 1,
          skipped: 0,
          errorMessages: ['copy denied'],
          exportedPaths: ['D:/Export/Track.mp3'],
          removedSetItemIds: [],
          removedPaths: removed ? [source.filePath] : []
        }
      })
      const result = await handleSongExportMenuAction('tracks.exportTracks', {
        runtime,
        songsAreaState: runtime.songsArea,
        isSetView: () => false,
        isMixtapeView: () => false,
        isExternalView: false,
        isNeteaseView: false,
        hasStreamSong: false,
        resolveSelectedSongs: () => [source, other],
        resolveLocalSongsForAction: async () => [source, other]
      })
      expect(result).toBeNull()
      expect(runtime.songsArea.selectedSongFilePath).toEqual([other.filePath])
      expect(runtime.playingData.playingSongListData).toEqual(removed ? [other] : [source, other])
      if (removed) {
        expect(event).toHaveBeenCalledExactlyOnceWith({
          listUUID: 'source-list',
          paths: [source.filePath]
        })
      } else {
        expect(event).not.toHaveBeenCalled()
      }
      expect(confirm).toHaveBeenCalledWith(
        expect.objectContaining({
          confirmShow: false,
          content: ['tracks.exportIncompleteSummary', 'copy denied']
        })
      )
      expect(runtime.isProgressing).toBe(false)
    }
  )

  const miniPlayer = (runtime: ReturnType<typeof useRuntimeStore>) => {
    const action = vi.fn()
    useMainPlayerMiniPlayer({
      runtime,
      audioPlayer: ref(null),
      isPlaying: computed(() => false),
      playerCurrentSeconds: ref(0),
      playerWaveformDurationSec: computed(() => 180),
      playerWaveformRenderRevision: ref(0),
      waveformShow: ref(false),
      bpm: ref<number | string>(''),
      isInternalSongChange: ref(false),
      requestLoadSong: action,
      play: action,
      actions: {
        pause: action,
        jumpSection: action,
        playAtSeconds: action,
        togglePlayPause: action,
        nextSong: action,
        previousSong: action,
        fastForward: action,
        fastBackward: action,
        delSong: action,
        delAllAbove: action,
        handleMoveSong: async () => {},
        setPlaybackRangeStartPercent: action,
        setPlaybackRangeEndPercent: action,
        savePlaybackRange: action,
        togglePlaybackRange: action
      },
      setVolume: action,
      getVolume: () => 1
    })
    return vi.mocked(useMiniPlayerHost).mock.calls[0][0].actions
  }
  it('exports a reactive playing song from the mini player with its binary cover intact', async () => {
    const runtime = prepareRuntime()
    const actions = miniPlayer(runtime)
    await actions.exportTrackWithFolder('D:/Export', false)
    const call = invoke.mock.calls.find(([name]) => name === 'exportSongsToDir')
    expect(() => structuredClone(call)).not.toThrow()
    expect(call?.[3]).toEqual([createSong()])
    expect(runtime.playingData.playingSong?.filePath).toBe(songPath)
  })

  it('exports a full QQ file from the mini player and keeps it when the command requested a move', async () => {
    const runtime = prepareRuntime()
    const origin = { id: 'liked', mid: '00123456789abc', title: 'Track', canDownload: true }
    runtime.playingData.playingSong = {
      ...createSong(),
      qqMusicOrigin: origin,
      filePath: 'frkb-preview://qqmusic/test'
    }
    const actions = miniPlayer(runtime)
    const track = { ...origin, artist: 'Artist', album: '', seconds: 180 }
    invoke.mockResolvedValueOnce({
      items: [{ track, filePath: songPath }],
      errors: [],
      failures: []
    })
    await actions.exportTrackWithFolder('D:/Export', true)
    expect(invoke).toHaveBeenCalledWith('qqmusic:localize', 'liked', [origin.mid])
    expect(invoke).toHaveBeenCalledWith('exportSongsToDir', 'D:/Export', false, [
      expect.objectContaining({ filePath: songPath })
    ])
    invoke.mockResolvedValueOnce({ added: 1, missing: 0 })
    await actions.handleMoveSong('target-set', { libraryName: 'SetLibrary', actionMode: 'copy' })
    expect(invoke).toHaveBeenCalledWith(
      'qqmusic:append-set',
      'target-set',
      'liked',
      [origin.mid],
      [{ mid: origin.mid, hotCues: createSong().hotCues, memoryCues: createSong().memoryCues }]
    )
    expect(runtime.playingData.playingSong?.filePath).toBe('frkb-preview://qqmusic/test')
  })

  it('only deletes the confirmed local QQ downloads above the playing row and retains playback', async () => {
    const runtime = prepareRuntime()
    const songs = ['a', 'b', 'c'].map((mid) => ({
      ...createSong(),
      filePath: 'D:/cache/' + mid + '.flac',
      qqMusicOrigin: { id: 'downloaded', mid, title: mid }
    }))
    const data = runtime.playingData
    data.playingSongListUUID = 'qqmusic:pl:downloaded'
    data.playingSongListData = songs
    data.playingSong = songs[2]
    const ask = vi.fn(async () => false)
    await removeQqPlayerDownloads(true, ask)
    expect(invoke).not.toHaveBeenCalled()
    expect(data.playingSongListData).toEqual(songs)
    ask.mockResolvedValue(true)
    await removeQqPlayerDownloads(true, ask)
    expect(invoke.mock.calls).toEqual([['qqmusic:delete-local', ['a', 'b'], undefined]])
    expect(data.playingSongListData).toEqual([songs[2]])
    expect(data.playingSong).toEqual(songs[2])
    await removeQqPlayerDownloads(false, ask)
    expect(data.playingSong).toBeNull()
  })

  it('confirms a mini-player deletion in its overlay and ignores an old menu after switching tracks', async () => {
    const runtime = prepareRuntime()
    const data = runtime.playingData
    const song = {
      ...createSong(),
      qqMusicOrigin: { id: 'downloaded', mid: 'current', title: 'Current' }
    }
    data.playingSongListUUID = 'qqmusic:pl:downloaded'
    data.playingSongListData = [song]
    data.playingSong = song
    miniPlayer(runtime)
    const params = vi.mocked(useMiniPlayerHost).mock.calls[0][0]
    const actual = await vi.importActual<
      typeof import('@renderer/composables/miniPlayer/useMiniPlayerHost')
    >('@renderer/composables/miniPlayer/useMiniPlayerHost')
    let handle!: (event: unknown, command: MiniPlayerCommand) => Promise<void>
    vi.stubGlobal('window', {
      electron: {
        ipcRenderer: {
          invoke,
          removeListener: vi.fn(),
          on: (channel: string, fn: typeof handle) => {
            if (channel === MINI_PLAYER_CHANNELS.command) handle = fn
          }
        }
      }
    })
    const app = renderer.createApp(
      defineComponent({
        setup() {
          actual.useMiniPlayerHost(params)
          return () => null
        }
      })
    )
    app.mount(new HostNode('root'))
    const command = {
      type: 'deleteQqDownloads',
      above: false,
      mid: 'current',
      anchor: { x: 0, y: 0, width: 32, height: 32 }
    } as const
    try {
      const target = miniPlayerTrackTarget(data.playingSongListUUID, data.playingSong)
      const transfer = {
        type: 'applyTransfer',
        libraryName: 'SetLibrary',
        actionMode: 'copy',
        targetUuid: 'target-set',
        target
      } as const
      await handle(null, {
        type: 'export',
        folderPath: 'D:/Export',
        deleteAfter: false,
        target: 'previous'
      })
      await handle(null, { ...transfer, target: 'previous' })
      await handle(null, { ...command, mid: 'old' })
      expect(invoke).not.toHaveBeenCalled()
      invoke.mockImplementationOnce(async () => {
        data.playingSongListUUID = 'qqmusic:pl:another'
        return null
      })
      await handle(null, transfer)
      expect(invoke).toHaveBeenCalledExactlyOnceWith('getLibrary')
      data.playingSongListUUID = 'qqmusic:pl:downloaded'
      invoke.mockClear()
      invoke.mockResolvedValueOnce({ type: 'confirm', ok: false })
      await handle(null, command)
      expect(invoke).toHaveBeenCalledExactlyOnceWith(
        MINI_PLAYER_CHANNELS.showOverlay,
        expect.objectContaining({ kind: 'confirm', anchor: command.anchor })
      )
      expect(data.playingSong).toEqual(song)
      invoke.mockResolvedValueOnce({ type: 'confirm', ok: true }).mockResolvedValueOnce(undefined)
      await handle(null, command)
      expect(invoke).toHaveBeenLastCalledWith('qqmusic:delete-local', ['current'], undefined)
      expect(data.playingSong).toBeNull()
    } finally {
      app.unmount()
    }
  })

  it('persists language changes with a plain settings snapshot', async () => {
    const runtime = prepareRuntime()
    runtime.setting.language = ''
    await useI18n().switchLanguage('en-US')
    expect(runtime.setting.language).toBe('enUS')
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      'setSetting',
      expect.objectContaining({ language: 'enUS' })
    )
    expect(() => structuredClone(invoke.mock.calls[0])).not.toThrow()
  })
})
