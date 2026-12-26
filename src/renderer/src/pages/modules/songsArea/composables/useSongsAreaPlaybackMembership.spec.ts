// Run: pnpm exec vitest run src/renderer/src/pages/modules/songsArea/composables/useSongsAreaPlaybackMembership.spec.ts
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcRendererEvent } from 'electron'
import type { ISongInfo } from 'src/types/globals'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useSavedSongFiltersStore } from '@renderer/stores/savedSongFilters'
import emitter from '@renderer/utils/mitt'
import { useHorizontalBrowseDeckSourceState } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckSourceState'
import { useSongsAreaColumns } from './useSongsAreaColumns'
import { useSongsAreaEvents } from './useSongsAreaEvents'
import { useSavedFilterPane } from './useSavedFilterPane'
import { useSongsLoader } from './useSongsLoader'
import {
  removeExternalPlaylistSongs,
  replaceExternalPlaylistFromPaths
} from '@renderer/utils/externalPlaylist'

const lifecycle = vi.hoisted(() => ({
  mounted: [] as Array<() => void>,
  unmounted: [] as Array<() => void>
}))

vi.mock('vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue')>()),
  onMounted: (callback: () => void) => lifecycle.mounted.push(callback),
  onUnmounted: (callback: () => void) => lifecycle.unmounted.push(callback)
}))
const libraryUtilsMock = vi.hoisted(() => ({
  nodeType: 'songList' as 'songList' | 'setList' | 'mixtapeList'
}))

vi.mock('@renderer/utils/libraryUtils', () => ({
  default: {
    getLibraryTreeByUUID: () => ({ type: libraryUtilsMock.nodeType }),
    findDirPathByUuid: () => 'library/FilterLibrary/test'
  }
}))

const makeSong = (index: number, key = 'Am'): ISongInfo => ({
  filePath: `D:/Music/${index}.mp3`,
  fileName: `${index}.mp3`,
  fileFormat: 'MP3',
  cover: null,
  title: `${index}`,
  artist: undefined,
  album: undefined,
  duration: '03:00',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined,
  playlistTrackNumber: index + 1,
  key
})

const scopes: ReturnType<typeof effectScope>[] = []
const setup = (songListUUID = 'playlist') => {
  const runtime = useRuntimeStore()
  runtime.setting.platform = 'win32'
  runtime.mainWindowBrowseMode = 'horizontal'
  const state = runtime.songsAreaPanels.panes.single
  state.songListUUID = songListUUID
  const initial = Array.from({ length: 16 }, (_, index) => makeSong(index))
  const original = shallowRef(initial)
  runtime.horizontalBrowseDecks.topSong = initial[0]
  runtime.horizontalBrowseDecks.leaderDeck = 'top'
  const deckSources = useHorizontalBrowseDeckSourceState()
  const scope = effectScope()
  scopes.push(scope)
  const openSongList = vi.fn(async () => {})
  const isSongListRequesting = ref(false)
  const columns = scope.run(() => {
    const savedFilter = useSavedFilterPane(runtime, state)
    const columns = useSongsAreaColumns({
      runtime,
      songsAreaState: state,
      originalSongInfoArr: original,
      savedFilterQuery: savedFilter.query,
      savedFilterColumns: savedFilter.definitionColumns,
      shouldPersistToLocalStorage: () => false
    })
    useSongsAreaEvents({
      runtime,
      songsAreaState: state,
      originalSongInfoArr: original,
      applyFiltersAndSorting: columns.applyFiltersAndSorting,
      shouldApplyFiltersAndSortingForSongChange: columns.shouldApplyFiltersAndSortingForSongChange,
      openSongList,
      isSongListRequesting,
      invalidatePendingSongListLoads: vi.fn(),
      scheduleSweepCovers: vi.fn()
    })
    return columns
  })!
  columns.applyFiltersAndSorting()
  deckSources.setDeckSongListSource('top', {
    sourceSongListUUID: state.songListUUID,
    sourceSongListData: initial
  })
  lifecycle.mounted.splice(0).forEach((mount) => mount())
  return { runtime, state, original, columns, deckSources, openSongList, isSongListRequesting }
}

beforeEach(() => {
  libraryUtilsMock.nodeType = 'songList'
  setActivePinia(createPinia())
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  vi.stubGlobal('window', {
    electron: { ipcRenderer: { on: vi.fn(), removeListener: vi.fn() } }
  })
})

afterEach(() => {
  lifecycle.unmounted.splice(0).forEach((unmount) => unmount())
  lifecycle.mounted.length = 0
  scopes.splice(0).forEach((scope) => scope.stop())
  emitter.all.clear()
  vi.unstubAllGlobals()
})

describe('live cue changes in smart playlists', () => {
  function cueEvents() {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    const send = (channel: string, payload: Partial<ISongInfo>) => {
      const handler = vi
        .mocked(window.electron.ipcRenderer.on)
        .mock.calls.find(([name]) => name === channel)?.[1]
      expect(handler).toBeTypeOf('function')
      handler?.({} as IpcRendererEvent, payload)
    }
    return {
      frames,
      flushFrame() {
        expect(frames).toHaveLength(1)
        frames.shift()?.(0)
      },
      hot: (filePath: string, hotCues: ISongInfo['hotCues']) =>
        send('song-hot-cues-updated', { filePath, hotCues }),
      memory: (filePath: string, memoryCues: ISongInfo['memoryCues']) =>
        send('song-memory-cues-updated', { filePath, memoryCues })
    }
  }

  it('merges cue writes and undo without reloading sources or interrupting playback', async () => {
    const byTitle = [{ key: 'title', filterActive: true, filterValue: '15' }]
    const rule = useSavedSongFiltersStore().save(
      useRuntimeStore().libraryTree.uuid,
      'CuratedLibrary',
      'Pending',
      {
        scope: 'library',
        targets: [],
        filters: byTitle,
        groups: [{ filters: byTitle }, { filters: [{ key: 'noCues', filterActive: true }] }]
      }
    )
    const { runtime, state, original, openSongList } = setup(rule.id)
    await nextTick()
    const { frames, flushFrame, hot, memory } = cueEvents()
    const sourceRows = original.value
    const queue = state.songInfoArr
    const [playing, second, kept] = queue
    const byOtherRule = queue[15]
    state.selectedSongFilePath = [playing.filePath, kept.filePath, byOtherRule.filePath]
    state.scrollTop = 90
    runtime.playingData.playingSongListUUID = rule.id
    runtime.playingData.playingSongListData = queue
    runtime.playingData.playingSong = playing
    const hotCues = [{ slot: 0, sec: 0 }]
    hot(playing.filePath, hotCues)
    memory(second.filePath, [{ sec: 5, isLoop: true, loopEndSec: 10 }])
    hot(byOtherRule.filePath, hotCues)
    flushFrame()
    await nextTick()
    expect(state.totalSongCount).toBe(14)
    expect(state.songInfoArr[0]).toBe(kept)
    expect(state.songInfoArr.at(-1)?.filePath).toBe(byOtherRule.filePath)
    expect(state.selectedSongFilePath).toEqual([kept.filePath, byOtherRule.filePath])
    expect(state.scrollTop).toBe(90)
    expect(runtime.playingData.playingSong?.filePath).toBe(playing.filePath)
    expect(runtime.playingData.playingSongListData).toBe(queue)
    expect(original.value).toBe(sourceRows)
    expect(sourceRows).toHaveLength(16)
    hot(playing.filePath, hotCues)
    expect(frames).toHaveLength(0)
    hot(playing.filePath, [])
    memory(second.filePath, [])
    flushFrame()
    expect(state.totalSongCount).toBe(16)
    expect(state.songInfoArr.slice(0, 2).map((song) => song.filePath)).toEqual([
      playing.filePath,
      second.filePath
    ])
    expect(openSongList).toHaveBeenCalledTimes(1)
  })

  it('adds hidden tracks to a negated rule and removes them only after the last cue is cleared', () => {
    const rule = useSavedSongFiltersStore().save(
      useRuntimeStore().libraryTree.uuid,
      'FilterLibrary',
      'With cues',
      {
        scope: 'library',
        targets: [],
        filters: [{ key: 'noCues', filterActive: true, filterNegated: true }]
      }
    )
    const { state, original } = setup(rule.id)
    const { flushFrame, hot, memory } = cueEvents()
    const path = original.value[0].filePath
    expect(state.songInfoArr).toHaveLength(0)
    memory(path, [{ sec: 4 }])
    flushFrame()
    expect(state.songInfoArr[0].filePath).toBe(path)
    hot(path, [{ slot: 0, sec: 8 }])
    memory(path, [])
    flushFrame()
    expect(state.songInfoArr[0].filePath).toBe(path)
    hot(path, [])
    flushFrame()
    expect(state.songInfoArr).toHaveLength(0)
  })

  it('patches an ordinary playlist without reapplying its text search', async () => {
    const { state } = setup()
    state.searchQuery = '15'
    await nextTick()
    const { frames, memory } = cueEvents()
    memory(state.songInfoArr[0].filePath, [{ sec: 1 }])
    expect(state.songInfoArr[0].memoryCues?.[0].sec).toBe(1)
    expect(frames).toHaveLength(0)
  })
})

describe('playlist membership is independent of playback queue snapshots', () => {
  it.each(['setList', 'mixtapeList'] as const)(
    'keeps %s references and selection in a second pane across screening and undo',
    async (type) => {
      libraryUtilsMock.nodeType = type
      const { original, columns, state } = setup()
      await nextTick()
      const other = original.value[2]
      const from = makeSong(0).filePath
      const to = 'D:/Music/Peak/0 (1).mp3'
      const itemKey = type === 'setList' ? 'setItemId' : 'mixtapeItemId'
      original.value[0] = { ...makeSong(0), [itemKey]: 'first' }
      original.value[1] = { ...makeSong(0), [itemKey]: 'second' }
      columns.applyFiltersAndSorting()
      state.selectedSongFilePath = ['second']
      for (const [oldPath, newPath] of [
        [from, to],
        [to, from]
      ]) {
        emitter.emit('songsRemoved', {
          listUUID: 'elsewhere',
          paths: [oldPath],
          screeningMovedTo: newPath
        })
        await nextTick()
        expect(original.value).toHaveLength(16)
        expect(original.value[2]).toBe(other)
        expect(original.value.slice(0, 2).map((row) => row[itemKey])).toEqual(['first', 'second'])
        expect(state.songInfoArr.slice(0, 2).map((row) => row.filePath)).toEqual([newPath, newPath])
        expect(state.selectedSongFilePath).toEqual(['second'])
      }
    }
  )

  it('keeps newly added tracks after toggling compatibility and restoring an older deck queue', async () => {
    const { state, original, columns, deckSources, openSongList } = setup()
    await nextTick()
    const added = [makeSong(16, '2A'), makeSong(17, '2A')]
    original.value = [...original.value, ...added]
    columns.applyFiltersAndSorting()
    expect(state.songInfoArr).toHaveLength(18)

    state.compatibleKeyOnly = true
    await nextTick()
    expect(state.songInfoArr).toHaveLength(16)
    state.compatibleKeyOnly = false
    // Clearing the other deck restores the first deck's pre-addition 16-track snapshot.
    deckSources.clearDeckSongListSource('bottom')
    await nextTick()

    expect(original.value).toHaveLength(18)
    expect(state.songInfoArr).toHaveLength(18)
    expect(state.songInfoArr.slice(-2)).toEqual(added)
    expect(state.totalSongCount).toBe(18)
    expect(openSongList).toHaveBeenCalledTimes(1)
  })

  it('does not remove hidden tracks when a filtered playback queue receives a metadata update', async () => {
    const { runtime, state, original, columns } = setup()
    await nextTick()
    original.value = [...original.value, makeSong(16, '2A'), makeSong(17, '2A')]
    columns.applyFiltersAndSorting()
    state.compatibleKeyOnly = true
    await nextTick()
    columns.handleColumnsUpdate(columns.columnData.value)
    await nextTick()
    expect(runtime.playingData.playingSongListData).toHaveLength(16)

    state.compatibleKeyOnly = false
    runtime.playingData.playingSongListData[0].title = 'Updated title'
    await nextTick()
    expect(original.value).toHaveLength(18)
    expect(state.songInfoArr).toHaveLength(18)
    expect(state.totalSongCount).toBe(18)
  })

  it.each(['songsRemoved', 'songsArea/optimistic-remove'] as const)(
    'still removes a hidden track through the explicit %s event',
    async (event) => {
      const { state, original, columns } = setup()
      await nextTick()
      const hiddenSong = makeSong(16, '2A')
      original.value = [...original.value, hiddenSong]
      columns.applyFiltersAndSorting()
      state.compatibleKeyOnly = true
      await nextTick()
      emitter.emit(event, { listUUID: state.songListUUID, paths: [hiddenSong.filePath] })
      await nextTick()
      state.compatibleKeyOnly = false
      await nextTick()

      expect(original.value).toHaveLength(16)
      expect(state.songInfoArr).toHaveLength(16)
      expect(state.songInfoArr.some((song) => song.filePath === hiddenSong.filePath)).toBe(false)
      expect(state.totalSongCount).toBe(16)
    }
  )
})

it('preserves the displayed audition order, including a filtered prefix, when assigning a deck', () => {
  const { runtime, deckSources } = setup()
  const [a, b, c] = [makeSong(0), makeSong(1), makeSong(2)]
  runtime.externalPlaylist.songs = [a, b, c]
  for (const queue of [[c, b, a], [a], []]) {
    deckSources.setDeckSongListSource('top', {
      sourceSongListUUID: EXTERNAL_PLAYLIST_UUID,
      sourceSongListData: queue
    })
    expect(runtime.horizontalBrowseDecks.topSongListData).toEqual(queue)
    expect(runtime.playingData.playingSongListData).toEqual(queue)
  }
})

it('reopens the audition view without replacing the playing queue, then removes a detached track in place', async () => {
  const { runtime, state, original, columns } = setup()
  state.songListUUID = EXTERNAL_PLAYLIST_UUID
  const visible = makeSong(30)
  const previous = makeSong(29)
  runtime.externalPlaylist.songs = [previous, visible]
  runtime.playingData.playingSongListUUID = EXTERNAL_PLAYLIST_UUID
  runtime.playingData.playingSong = previous
  runtime.playingData.playingSongListData = [previous, visible]
  const queue = runtime.playingData.playingSongListData
  Object.assign(window.electron.ipcRenderer, {
    invoke: vi.fn(async () => ({ scanData: [visible] }))
  })
  await replaceExternalPlaylistFromPaths([visible.filePath])
  const scope = effectScope()
  scopes.push(scope)
  const loader = scope.run(() =>
    useSongsLoader({
      runtime,
      songsAreaState: state,
      originalSongInfoArr: original,
      applyFiltersAndSorting: columns.applyFiltersAndSorting
    })
  )!
  await loader.openSongList()
  await nextTick()
  expect(state.songInfoArr.map((song) => song.filePath)).toEqual([visible.filePath])
  expect(runtime.playingData.playingSongListData).toBe(queue)
  expect(runtime.playingData.playingSong?.filePath).toBe(previous.filePath)
  columns.handleColumnsUpdate(columns.columnData.value)
  expect(runtime.playingData.playingSongListData).toBe(queue)
  state.selectedSongFilePath = [visible.filePath]
  const selected = state.selectedSongFilePath
  const rows = state.songInfoArr
  emitter.emit('songsMovedByDrag', ['D:/Music/unrelated.wav'])
  expect(state.songInfoArr).toBe(rows)
  expect(runtime.playingData.playingSongListData).toBe(queue)
  expect(removeExternalPlaylistSongs([previous.filePath])).toBe(true)
  await nextTick()
  expect(runtime.playingData.playingSong?.filePath).toBe(visible.filePath)
  expect(state.songInfoArr).toBe(rows)
  expect(state.selectedSongFilePath).toBe(selected)
})

it('does not reopen a playlist when the delayed import refresh is superseded by navigation', async () => {
  vi.useFakeTimers()
  try {
    const { state, openSongList, isSongListRequesting } = setup()
    const onImportFinished = vi
      .mocked(window.electron.ipcRenderer.on)
      .mock.calls.find(([channel]) => channel === 'importFinished')?.[1]
    expect(onImportFinished).toBeTypeOf('function')
    const event = {} as IpcRendererEvent
    onImportFinished?.(event, 'playlist', { importedToPlaylistCount: 2 })
    state.songListUUID = 'another playlist'
    state.songListUUID = 'playlist'
    await vi.advanceTimersByTimeAsync(1100)
    expect(openSongList).toHaveBeenCalledTimes(1)

    isSongListRequesting.value = true
    onImportFinished?.(event, 'playlist', { importedToPlaylistCount: 1 })
    onImportFinished?.(event, 'playlist', { importedToPlaylistCount: 1 })
    await vi.advanceTimersByTimeAsync(1100)
    expect(openSongList).toHaveBeenCalledTimes(1)
    isSongListRequesting.value = false
    await vi.advanceTimersByTimeAsync(200)
    expect(openSongList).toHaveBeenCalledTimes(2)
    expect(openSongList).toHaveBeenLastCalledWith({
      waitForFreshAnalysisFields: true,
      background: true
    })
  } finally {
    vi.useRealTimers()
  }
})

it('merges imported rows into an open playlist and preserves it on an incomplete read', async () => {
  const { runtime, state, original, columns } = setup()
  const previous = state.songInfoArr[0]
  state.selectedSongFilePath = [previous.filePath]
  state.scrollTop = 120
  const added = makeSong(16)
  const scanData = [...state.songInfoArr.map((song) => ({ ...song })), added]
  original.value = []
  const scan = vi
    .fn()
    .mockResolvedValueOnce({
      songListUUID: 'playlist',
      scanData,
      perf: { failedCount: 0, skippedCount: 0 }
    })
    .mockResolvedValueOnce({
      songListUUID: 'playlist',
      scanData: [],
      perf: { failedCount: 0, skippedCount: 1 }
    })
  Object.assign(window.electron.ipcRenderer, {
    invoke: vi.fn(async (channel: string) =>
      channel === 'scanSongList' ? scan() : { scheduled: false }
    ),
    send: vi.fn()
  })
  const scope = effectScope()
  scopes.push(scope)
  const loader = scope.run(() =>
    useSongsLoader({
      runtime,
      songsAreaState: state,
      originalSongInfoArr: original,
      applyFiltersAndSorting: columns.applyFiltersAndSorting
    })
  )!
  await loader.openSongList({ background: true })
  expect(original.value).toHaveLength(17)
  expect(state.songInfoArr).toHaveLength(17)
  expect(original.value[0]).toBe(previous)
  expect(original.value.at(-1)).toBe(added)
  expect(loader.loadingShow.value).toBe(false)
  expect(loader.isRequesting.value).toBe(false)
  expect(state.selectedSongFilePath).toEqual([previous.filePath])
  expect(state.scrollTop).toBe(120)

  const previousRows = original.value
  await expect(loader.openSongList({ background: true })).rejects.toThrow(
    'playlist-scan-incomplete'
  )
  expect(original.value).toBe(previousRows)
})

it('renumbers SET playlistTrackNumber contiguously after removing items via songsRemoved', async () => {
  libraryUtilsMock.nodeType = 'setList'
  const { state, original, columns } = setup()
  const rows: ISongInfo[] = [
    { ...makeSong(0), setItemId: 'inserted', playlistTrackNumber: 1 },
    { ...makeSong(1), setItemId: 'b1', playlistTrackNumber: 2, orderBlockId: 'block-1' },
    { ...makeSong(2), setItemId: 'b2', playlistTrackNumber: 3, orderBlockId: 'block-1' },
    { ...makeSong(3), setItemId: 'b3', playlistTrackNumber: 4, orderBlockId: 'block-1' },
    { ...makeSong(4), setItemId: 'b4', playlistTrackNumber: 5, orderBlockId: 'block-1' }
  ]
  original.value = rows
  columns.applyFiltersAndSorting()

  emitter.emit('songsRemoved', {
    listUUID: state.songListUUID,
    itemIds: ['b1', 'b2']
  })
  await nextTick()

  expect(
    state.songInfoArr.map((song) => ({
      id: song.setItemId,
      num: song.playlistTrackNumber,
      block: song.orderBlockId
    }))
  ).toEqual([
    { id: 'inserted', num: 1, block: undefined },
    { id: 'b3', num: 2, block: 'block-1' },
    { id: 'b4', num: 3, block: 'block-1' }
  ])
})
