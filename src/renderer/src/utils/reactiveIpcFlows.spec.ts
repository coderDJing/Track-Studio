// Run: pnpm exec vitest run src/renderer/src/utils/reactiveIpcFlows.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { computed, ref } from 'vue'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import confirm from '@renderer/components/confirmDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from './libraryUtils'
import emitter from './mitt'
import { appendOrderedTracksToMixtape } from './mixtapePlaylistAppend'
import { exportPlayingSong } from '@renderer/pages/modules/songPlayer/exportPlayingSong'
import { usePlayerControlsLogic } from '@renderer/pages/modules/songPlayer/usePlayerControlsLogic'
import { useHorizontalBrowseDeckMove } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckMove'
import { useHorizontalBrowseDeckDelete } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckDelete'
import { useMainPlayerMiniPlayer } from '@renderer/pages/modules/songPlayer/useMainPlayerMiniPlayer'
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
const invoke = vi.fn((channel: string, ...args: unknown[]) => {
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
  it.each(['serato', 'traktor'] as const)(
    'protects %s audio in deck and player file actions',
    async (kind) => {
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
      // Saved filter rows can retain the source metadata under a different list UUID.
      song.externalLibraryKind = kind
      runtime.playingData.playingSongListUUID = 'saved-filter'
      controls.moveToSetLibrary()
      await controls.handleMoveSong('target-set')
      expect(invoke).toHaveBeenCalledWith(
        'setList:append-custody-items',
        expect.objectContaining({
          items: [
            expect.objectContaining({
              originPathSnapshot: kind === 'serato' ? 'Serato' : 'Traktor'
            })
          ]
        })
      )
    }
  )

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
