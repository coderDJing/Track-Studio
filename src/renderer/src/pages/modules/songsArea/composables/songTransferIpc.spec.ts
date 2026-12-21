import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { usePioneerSongDrag } from '../../pioneerSongsArea/usePioneerSongDrag'
import { computed, ref, toRaw } from 'vue'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import type { ISongInfo } from '../../../../../../types/globals'
import { useHorizontalBrowseDeckDrop } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckDrop'
import { useSelectAndMoveSongs } from './useSelectAndMoveSongs'
import { useDragSongs } from './useDragSongs'
import showSetCueDialog from '@renderer/components/setCueDialog'

vi.mock('@renderer/utils/libraryUtils', () => ({
  default: {
    getLibraryTreeByUUID: vi.fn(),
    findDirPathByUuid: vi.fn(() => 'D:/Target'),
    buildDisplayPathByUuid: vi.fn(() => 'Filter Library / Source')
  }
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

// Simulate Electron's structured-clone boundary without moving any real files.
const invoke = vi.fn((channel: string, payload: unknown) => {
  structuredClone(payload)
  return Promise.resolve(channel === 'mixtape:append' ? { inserted: 1, skippedNoBpm: 0 } : [])
})

const createSong = (): ISongInfo => ({
  filePath: 'D:/Music/Track.mp3',
  fileName: 'Track.mp3',
  fileFormat: 'MP3',
  cover: null,
  title: 'Track',
  artist: 'Artist',
  album: undefined,
  duration: '03:00',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined,
  key: '2A',
  keyAnalysisAlgorithmVersion: 1,
  bpm: 128,
  energyScore: 5,
  energyAlgorithmVersion: 11,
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
  default: vi.fn(async (rows: { index: number }[]) => new Set(rows.map((row) => row.index)))
}))

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
})

afterEach(() => {
  emitter.all.clear()
  vi.unstubAllGlobals()
})

describe('song transfer IPC payloads', () => {
  it('does not move a new selection from a previously opened destination dialog', async () => {
    const state = useRuntimeStore().songsArea
    state.songListUUID = EXTERNAL_PLAYLIST_UUID
    state.songInfoArr = [createSong()]
    state.selectedSongFilePath = [state.songInfoArr[0].filePath]
    const transfer = useSelectAndMoveSongs({ songsAreaState: state })
    await transfer.initiateMoveSongs('FilterLibrary', 'move')
    state.selectedSongFilePath = ['D:/Music/Other.mp3']
    await transfer.handleMoveSongsConfirm('target-list')
    expect(invoke).not.toHaveBeenCalled()
    expect(state.selectedSongFilePath).toEqual(['D:/Music/Other.mp3'])
  })

  it.each(['dialog', 'drag'] as const)(
    'keeps only failed rows in the audition after a partial %s move',
    async (entry) => {
      const runtime = useRuntimeStore()
      const state = runtime.songsArea
      const first = createSong()
      const second = { ...first, filePath: 'D:/Music/Second.mp3' }
      state.songListUUID = EXTERNAL_PLAYLIST_UUID
      state.songInfoArr = [first, second]
      runtime.externalPlaylist.songs = [first, second]
      state.selectedSongFilePath = [first.filePath, second.filePath]
      vi.mocked(libraryUtils.getLibraryTreeByUUID).mockImplementation((uuid) => ({
        uuid,
        type: 'songList',
        dirName: uuid
      }))
      vi.mocked(window.electron.ipcRenderer.invoke).mockResolvedValueOnce({
        movedEntries: [{ sourcePath: first.filePath, targetPath: 'D:/Target/Track.mp3' }],
        failed: 1
      })
      if (entry === 'dialog') {
        const move = useSelectAndMoveSongs({ songsAreaState: state })
        await move.initiateMoveSongs('FilterLibrary', 'move')
        await expect(move.handleMoveSongsConfirm('target-list')).rejects.toThrow('incomplete')
      } else {
        const drag = useDragSongs({ songsAreaState: state })
        drag.startDragSongs([first, second], 'ExternalPlaylist', EXTERNAL_PLAYLIST_UUID)
        await expect(drag.handleDropToSongList('target-list', 'FilterLibrary')).rejects.toThrow(
          'incomplete'
        )
      }
      expect(runtime.externalPlaylist.songs).toEqual([second])
    }
  )

  it('cancels an external drag without replacing playback or clearing a newer drag to a deck', () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('window', { setTimeout, electron: { ipcRenderer: { invoke } } })
      const runtime = useRuntimeStore()
      const a = { ...createSong(), mixtapeItemId: 'a' }
      const b = { ...a, mixtapeItemId: 'b' }
      runtime.playingData.playingSong = a
      runtime.playingData.playingSongListUUID = 'audition'
      runtime.playingData.playingSongListData = [a]
      const queue = runtime.playingData.playingSongListData
      const event = {
        dataTransfer: { types: ['application/x-song-drag'], setData: vi.fn() }
      } as unknown as DragEvent
      const drag = usePioneerSongDrag({
        selectedRowKeys: ref<string[]>([]),
        visibleSongs: ref([a, b]),
        currentPlaybackListKey: computed(() => 'usb:playlist'),
        resolveSelectedTracks: (song) => (song ? [song] : [])
      })
      drag.handleSongDragStart(event, a)
      drag.handleSongDragEnd()
      drag.handleSongDragStart(event, b)
      vi.advanceTimersByTime(800)
      const assignSongToDeck = vi.fn(async () => {})
      useHorizontalBrowseDeckDrop({
        resolveSongsAreaStateBySongListUUID: () => null,
        resolveSongListSnapshot: () => [],
        assignSongToDeck
      }).handleRegionDrop(5, event)
      expect(assignSongToDeck).toHaveBeenCalledWith('bottom', b, {
        sourceSongListUUID: 'usb:playlist',
        sourceSongListData: [a, b]
      })
      drag.handleSongDragEnd()
      vi.advanceTimersByTime(800)
      expect(runtime.externalLibraryDrag).toBeNull()
      expect(runtime.playingData.playingSongListData).toBe(queue)
      expect(runtime.playingData.playingSongListUUID).toBe('audition')
      expect(runtime.playingData.playingSong).toEqual(a)
    } finally {
      vi.useRealTimers()
    }
  })

  it('copies USB songs dragged into SET through custody instead of a USB file reference', async () => {
    const runtime = useRuntimeStore()
    const song = createSong()
    song.externalSourceKind = 'usb'
    const other = { ...song, mixtapeItemId: 'other', title: 'Other entry' }
    const visible = [other, song]
    const queue = runtime.playingData.playingSongListData
    const drag = usePioneerSongDrag({
      selectedRowKeys: ref<string[]>([]),
      visibleSongs: ref(visible),
      currentPlaybackListKey: computed(() => 'usb:playlist'),
      resolveSelectedTracks: () => [song]
    })
    drag.handleSongDragStart({} as DragEvent, song)
    expect(runtime.playingData.playingSongListData).toBe(queue)
    expect(runtime.playingData.playingSongListUUID).toBe('')
    vi.mocked(libraryUtils.getLibraryTreeByUUID).mockImplementation((uuid) =>
      uuid === 'target-set' ? { uuid, type: 'setList', dirName: 'SET' } : null
    )
    const transfer = useDragSongs()
    await transfer.handleDropToSongList('target-set', 'SetLibrary')
    expect(invoke).toHaveBeenCalledExactlyOnceWith('setList:append-custody-items', {
      playlistUuid: 'target-set',
      items: [{ song, originPathSnapshot: 'rekordbox' }]
    })
    expect(runtime.playingData.playingSongListData).toBe(queue)
  })

  it.each([
    ['dialog', 'setList'],
    ['drag', 'setList'],
    ['dialog', 'mixtapeList'],
    ['drag', 'mixtapeList']
  ] as const)(
    '%s preserves reactive analysis and cues when adding to %s',
    async (entry, target) => {
      const runtime = useRuntimeStore()
      const state = runtime.songsArea
      state.songListUUID = 'source-list'
      state.songInfoArr = [createSong()]
      state.selectedSongFilePath = [state.songInfoArr[0].filePath]
      const song = state.songInfoArr[0]
      const expectedAnalysis = {
        key: song.key,
        keyAnalysisAlgorithmVersion: song.keyAnalysisAlgorithmVersion,
        energyScore: song.energyScore,
        energyAlgorithmVersion: song.energyAlgorithmVersion,
        energyAnalysis: structuredClone(toRaw(song.energyAnalysis)),
        hotCues: structuredClone(toRaw(song.hotCues)),
        memoryCues: structuredClone(toRaw(song.memoryCues))
      }
      expect(() => structuredClone(song.energyAnalysis)).toThrow()
      vi.mocked(libraryUtils.getLibraryTreeByUUID).mockImplementation((uuid) => ({
        uuid,
        type: uuid === 'source-list' ? 'songList' : target,
        dirName: uuid
      }))
      const changed = vi.fn()
      emitter.on('playlistContentChanged', changed)

      if (entry === 'dialog') {
        const transfer = useSelectAndMoveSongs({ songsAreaState: state })
        transfer.initiateMoveSongs(target === 'setList' ? 'SetLibrary' : 'MixtapeLibrary')
        await transfer.handleMoveSongsConfirm('target-list')
        expect(state.selectedSongFilePath).toEqual([])
      } else {
        const transfer = useDragSongs({ songsAreaState: state })
        transfer.startDragSongs(song, 'FilterLibrary', 'source-list')
        await expect(transfer.handleDropToSongList('target-list', '')).resolves.toEqual([])
        expect(transfer.isDragging.value).toBe(false)
        expect(runtime.songDragActive).toBe(false)
      }

      // Later edits must not mutate the snapshot submitted to the main process.
      song.energyAnalysis!.energyCurve![0].score = 9
      song.hotCues![0].label = 'Changed'
      song.memoryCues![0].comment = 'Changed'
      const item = {
        filePath: song.filePath,
        originPlaylistUuid: 'source-list',
        originPathSnapshot: 'Filter Library / Source',
        ...(target === 'setList'
          ? { analysis: expectedAnalysis }
          : { info: expect.objectContaining(expectedAnalysis) })
      }
      expect(invoke).toHaveBeenCalledExactlyOnceWith(
        target === 'setList' ? 'setList:append-items' : 'mixtape:append',
        {
          ...(target === 'setList'
            ? { playlistUuid: 'target-list' }
            : { playlistId: 'target-list' }),
          items: [expect.objectContaining(item)]
        }
      )
      expect(changed).toHaveBeenCalledExactlyOnceWith({ uuids: ['target-list'] })
      expect(state.songInfoArr).toEqual([song])
    }
  )
})

describe('SET Cue choices', () => {
  const setup = () => {
    const state = useRuntimeStore().songsArea
    state.songListUUID = 'source'
    state.songInfoArr = [
      { ...createSong(), setItemId: 'one', hotCues: [{ slot: 0, sec: 1 }] },
      { ...createSong(), setItemId: 'two', hotCues: [], memoryCues: [] },
      {
        ...createSong(),
        setItemId: 'three',
        hotCues: [{ slot: 0, sec: 3, isLoop: true, loopEndSec: 4 }]
      }
    ]
    state.selectedSongFilePath = ['one', 'two', 'three']
    vi.mocked(libraryUtils.getLibraryTreeByUUID).mockImplementation((uuid) => ({
      uuid,
      type: 'setList',
      dirName: uuid
    }))
    return state
  }
  it('prompts once for marked rows only and keeps distinct occurrences when dragging', async () => {
    const state = setup()
    vi.mocked(showSetCueDialog).mockResolvedValueOnce(new Set([2]))
    const transfer = useDragSongs({ songsAreaState: state })
    transfer.startDragSongs(state.songInfoArr, 'SetLibrary', 'source')
    await transfer.handleDropToSongList('target', 'SetLibrary')
    expect(showSetCueDialog).toHaveBeenCalledExactlyOnceWith(
      [
        expect.objectContaining({ index: 0, hot: 1, memory: 1 }),
        expect.objectContaining({ index: 2, loops: 1 })
      ],
      3
    )
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      'setList:append-items',
      expect.objectContaining({
        items: [
          expect.objectContaining({
            analysis: expect.objectContaining({ hotCues: [], memoryCues: [] })
          }),
          expect.objectContaining({
            analysis: expect.objectContaining({ hotCues: [], memoryCues: [] })
          }),
          expect.objectContaining({
            analysis: expect.objectContaining({ hotCues: state.songInfoArr[2].hotCues })
          })
        ]
      })
    )
    expect(state.songInfoArr[0].hotCues).toEqual([{ slot: 0, sec: 1 }])
  })
  it('cancels the complete batch and keeps the selection', async () => {
    const state = setup()
    vi.mocked(showSetCueDialog).mockResolvedValueOnce(null)
    const transfer = useSelectAndMoveSongs({ songsAreaState: state })
    transfer.initiateMoveSongs('SetLibrary')
    await transfer.handleMoveSongsConfirm('target')
    expect(showSetCueDialog).toHaveBeenCalledOnce()
    expect(invoke).not.toHaveBeenCalled()
    expect(state.selectedSongFilePath).toEqual(['one', 'two', 'three'])
  })
  it('skips the dialog for a blank source even when another row has the same path', async () => {
    const state = setup()
    state.selectedSongFilePath = ['two']
    const transfer = useSelectAndMoveSongs({ songsAreaState: state })
    transfer.initiateMoveSongs('SetLibrary')
    await transfer.handleMoveSongsConfirm('target')
    expect(showSetCueDialog).not.toHaveBeenCalled()
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      'setList:append-items',
      expect.objectContaining({
        items: [
          expect.objectContaining({
            analysis: expect.objectContaining({ hotCues: [], memoryCues: [] })
          })
        ]
      })
    )
  })
})
