// Run: pnpm exec vitest run src/renderer/src/pages/modules/songsArea/composables/savedFilterContextActions.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { ISongInfo } from '../../../../../../types/globals'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import {
  buildSavedFilterBpmFixTrackSources,
  groupSavedFilterPathsForIcloudExport
} from './savedFilterContextActions'
import { handleSongDeleteMenuAction } from './songItemContextMenuDeleteActions'

vi.mock('@renderer/utils/libraryUtils', () => ({
  default: {
    findDirPathByUuid: (uuid: string) => {
      if (uuid === 'list-a') return 'library/FilterLibrary/ListA'
      if (uuid === 'list-b') return 'library/FilterLibrary/ListB'
      if (uuid === 'mix-a') return 'library/MixtapeLibrary/MixA'
      if (uuid === 'mix-b') return 'library/MixtapeLibrary/MixB'
      return ''
    }
  }
}))

describe('savedFilterContextActions & cross-source delete', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('builds per-track BPM fix sources and iCloud export groups from savedFilterSourceUuid', () => {
    const songs = [
      { filePath: '/lib/a/1.wav', savedFilterSourceUuid: 'list-a' },
      { filePath: '/lib/b/2.wav', savedFilterSourceUuid: 'list-b' },
      { filePath: '/lib/a/3.wav', savedFilterSourceUuid: 'list-a' }
    ] as ISongInfo[]

    expect(buildSavedFilterBpmFixTrackSources(songs)).toEqual([
      {
        filePath: '/lib/a/1.wav',
        songListUUID: 'list-a',
        songListPath: 'library/FilterLibrary/ListA'
      },
      {
        filePath: '/lib/b/2.wav',
        songListUUID: 'list-b',
        songListPath: 'library/FilterLibrary/ListB'
      },
      {
        filePath: '/lib/a/3.wav',
        songListUUID: 'list-a',
        songListPath: 'library/FilterLibrary/ListA'
      }
    ])
    expect(groupSavedFilterPathsForIcloudExport(songs)).toEqual([
      { localPlaylistUuid: 'list-a', paths: ['/lib/a/1.wav', '/lib/a/3.wav'] },
      { localPlaylistUuid: 'list-b', paths: ['/lib/b/2.wav'] }
    ])
  })

  it('deletes physical tracks from a FilterLibrary smart playlist grouped by their original playlist paths', async () => {
    const runtime = useRuntimeStore()
    const songsAreaState = runtime.songsAreaPanels.panes.single
    const songA = {
      filePath: '/lib/a/1.wav',
      savedFilterSourceUuid: 'list-a'
    } as ISongInfo
    const songB = {
      filePath: '/lib/b/2.wav',
      savedFilterSourceUuid: 'list-b'
    } as ISongInfo
    songsAreaState.songListUUID = 'saved-filter:local'
    songsAreaState.songInfoArr = [songA, songB]
    songsAreaState.selectedSongFilePath = [songA.filePath, songB.filePath]

    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ total: 1, success: 1, failed: 0, removedPaths: [songA.filePath] })
      .mockResolvedValueOnce({ total: 1, success: 1, failed: 0, removedPaths: [songB.filePath] })
    vi.stubGlobal('window', {
      electron: { process: { platform: 'darwin' }, ipcRenderer: { invoke } }
    })

    const contentChanged = vi.fn()
    const songsRemoved = vi.fn()
    emitter.on('playlistContentChanged', contentChanged)
    emitter.on('songsRemoved', songsRemoved)
    try {
      const result = await handleSongDeleteMenuAction('tracks.deleteTracks', songA, {
        songsAreaState,
        runtime,
        songsAreaHostElementRef: ref(null),
        isMixtapeView: () => false,
        isSetView: () => false,
        isRecycleBinView: false,
        isExternalView: false,
        savedFilterLibrary: 'FilterLibrary',
        normalizePath: (p) => String(p || ''),
        getRowKey: (song) => song.filePath,
        resolveSelectedKeys: () => songsAreaState.selectedSongFilePath,
        resolveSelectedSongs: () => [songA, songB],
        resolveSelectedFilePaths: () => [songA.filePath, songB.filePath],
        resolveSelectedItemIds: () => [],
        resolveSelectedSetItemIds: () => []
      })

      expect(result).toEqual({ action: 'songsRemoved', paths: [songA.filePath, songB.filePath] })
      expect(invoke.mock.calls).toEqual([
        [
          'delSongsAwaitable',
          { filePaths: [songA.filePath], songListPath: 'library/FilterLibrary/ListA' }
        ],
        [
          'delSongsAwaitable',
          { filePaths: [songB.filePath], songListPath: 'library/FilterLibrary/ListB' }
        ]
      ])
      expect(contentChanged).toHaveBeenCalledWith({ uuids: ['list-a', 'list-b'] })
      expect(songsRemoved).toHaveBeenCalledWith({
        listUUID: 'saved-filter:local',
        paths: [songA.filePath, songB.filePath]
      })
    } finally {
      emitter.off('playlistContentChanged', contentChanged)
      emitter.off('songsRemoved', songsRemoved)
    }
  })

  it('deletes all tracks above the clicked row in a FilterLibrary smart playlist grouped by original playlist paths', async () => {
    const runtime = useRuntimeStore()
    const songsAreaState = runtime.songsAreaPanels.panes.single
    const songA = {
      filePath: '/lib/a/1.wav',
      savedFilterSourceUuid: 'list-a'
    } as ISongInfo
    const songB = {
      filePath: '/lib/b/2.wav',
      savedFilterSourceUuid: 'list-b'
    } as ISongInfo
    const songC = {
      filePath: '/lib/a/3.wav',
      savedFilterSourceUuid: 'list-a'
    } as ISongInfo
    songsAreaState.songListUUID = 'saved-filter:local'
    songsAreaState.songInfoArr = [songA, songB, songC]
    songsAreaState.selectedSongFilePath = [songC.filePath]

    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ total: 1, success: 1, failed: 0, removedPaths: [songA.filePath] })
      .mockResolvedValueOnce({ total: 1, success: 1, failed: 0, removedPaths: [songB.filePath] })
    vi.stubGlobal('HTMLElement', class {})
    vi.stubGlobal('window', {
      electron: { process: { platform: 'darwin' }, ipcRenderer: { invoke } }
    })

    const contentChanged = vi.fn()
    const songsRemoved = vi.fn()
    emitter.on('playlistContentChanged', contentChanged)
    emitter.on('songsRemoved', songsRemoved)
    try {
      const result = await handleSongDeleteMenuAction('tracks.deleteAllAbove', songC, {
        songsAreaState,
        runtime,
        songsAreaHostElementRef: ref(null),
        isMixtapeView: () => false,
        isSetView: () => false,
        isRecycleBinView: false,
        isExternalView: false,
        savedFilterLibrary: 'FilterLibrary',
        normalizePath: (p) => String(p || ''),
        getRowKey: (song) => song.filePath,
        resolveSelectedKeys: () => songsAreaState.selectedSongFilePath,
        resolveSelectedSongs: () => [songC],
        resolveSelectedFilePaths: () => [songC.filePath],
        resolveSelectedItemIds: () => [],
        resolveSelectedSetItemIds: () => []
      })

      expect(result).toEqual({ action: 'songsRemoved', paths: [songA.filePath, songB.filePath] })
      expect(invoke.mock.calls).toEqual([
        [
          'delSongsAwaitable',
          { filePaths: [songA.filePath], songListPath: 'library/FilterLibrary/ListA' }
        ],
        [
          'delSongsAwaitable',
          { filePaths: [songB.filePath], songListPath: 'library/FilterLibrary/ListB' }
        ]
      ])
      expect(contentChanged).toHaveBeenCalledWith({ uuids: ['list-a', 'list-b'] })
      expect(songsRemoved).toHaveBeenCalledWith({
        listUUID: 'saved-filter:local',
        paths: [songA.filePath, songB.filePath]
      })
    } finally {
      emitter.off('playlistContentChanged', contentChanged)
      emitter.off('songsRemoved', songsRemoved)
    }
  })

  it('removes selected clips from each source Mixtape project in a MixtapeLibrary smart playlist', async () => {
    const runtime = useRuntimeStore()
    const songsAreaState = runtime.songsAreaPanels.panes.single
    const clipA = {
      filePath: '/lib/1.wav',
      mixtapeItemId: 'm1',
      savedFilterSourceUuid: 'mix-a'
    } as ISongInfo
    const clipB = {
      filePath: '/lib/2.wav',
      mixtapeItemId: 'm2',
      savedFilterSourceUuid: 'mix-b'
    } as ISongInfo
    songsAreaState.songListUUID = 'saved-filter:mix'
    songsAreaState.songInfoArr = [clipA, clipB]
    songsAreaState.selectedSongFilePath = ['m1', 'm2']

    const invoke = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', {
      electron: { process: { platform: 'darwin' }, ipcRenderer: { invoke } }
    })

    const contentChanged = vi.fn()
    const songsRemoved = vi.fn()
    emitter.on('playlistContentChanged', contentChanged)
    emitter.on('songsRemoved', songsRemoved)
    try {
      const result = await handleSongDeleteMenuAction('tracks.deleteTracks', clipA, {
        songsAreaState,
        runtime,
        songsAreaHostElementRef: ref(null),
        isMixtapeView: () => true,
        isSetView: () => false,
        isRecycleBinView: false,
        isExternalView: false,
        savedFilterLibrary: 'MixtapeLibrary',
        normalizePath: (p) => String(p || ''),
        getRowKey: (song) => song.mixtapeItemId || song.filePath,
        resolveSelectedKeys: () => songsAreaState.selectedSongFilePath,
        resolveSelectedSongs: () => [clipA, clipB],
        resolveSelectedFilePaths: () => [clipA.filePath, clipB.filePath],
        resolveSelectedItemIds: () => ['m1', 'm2'],
        resolveSelectedSetItemIds: () => []
      })

      expect(result).toEqual({ action: 'songsRemoved', itemIds: ['m1', 'm2'] })
      expect(invoke.mock.calls).toEqual([
        ['mixtape:remove', { playlistId: 'mix-a', itemIds: ['m1'] }],
        ['mixtape:remove', { playlistId: 'mix-b', itemIds: ['m2'] }]
      ])
      expect(contentChanged).toHaveBeenCalledWith({ uuids: ['mix-a', 'mix-b'] })
      expect(songsRemoved).toHaveBeenCalledWith({
        listUUID: 'saved-filter:mix',
        itemIds: ['m1', 'm2']
      })
      expect(songsRemoved).toHaveBeenCalledWith({ listUUID: 'mix-a', itemIds: ['m1'] })
      expect(songsRemoved).toHaveBeenCalledWith({ listUUID: 'mix-b', itemIds: ['m2'] })
    } finally {
      emitter.off('playlistContentChanged', contentChanged)
      emitter.off('songsRemoved', songsRemoved)
    }
  })

  it('removes selected SET rows across source SET playlists and notifies each source SET', async () => {
    const runtime = useRuntimeStore()
    const songsAreaState = runtime.songsAreaPanels.panes.single
    const itemA = {
      filePath: '/lib/1.wav',
      setItemId: 's1',
      savedFilterSourceUuid: 'set-a'
    } as ISongInfo
    const itemB = {
      filePath: '/lib/2.wav',
      setItemId: 's2',
      savedFilterSourceUuid: 'set-b'
    } as ISongInfo
    songsAreaState.songListUUID = 'saved-filter:set'
    songsAreaState.songInfoArr = [itemA, itemB]
    songsAreaState.selectedSongFilePath = ['s1', 's2']

    const invoke = vi.fn().mockResolvedValue(2)
    vi.stubGlobal('window', {
      electron: { process: { platform: 'darwin' }, ipcRenderer: { invoke } }
    })

    const contentChanged = vi.fn()
    const setItemsChanged = vi.fn()
    const songsRemoved = vi.fn()
    emitter.on('playlistContentChanged', contentChanged)
    emitter.on('setList/itemsChanged', setItemsChanged)
    emitter.on('songsRemoved', songsRemoved)
    try {
      const result = await handleSongDeleteMenuAction('library.removeFromSet', itemA, {
        songsAreaState,
        runtime,
        songsAreaHostElementRef: ref(null),
        isMixtapeView: () => false,
        isSetView: () => true,
        isRecycleBinView: false,
        isExternalView: false,
        savedFilterLibrary: 'SetLibrary',
        normalizePath: (p) => String(p || ''),
        getRowKey: (song) => song.setItemId || song.filePath,
        resolveSelectedKeys: () => songsAreaState.selectedSongFilePath,
        resolveSelectedSongs: () => [itemA, itemB],
        resolveSelectedFilePaths: () => [itemA.filePath, itemB.filePath],
        resolveSelectedItemIds: () => [],
        resolveSelectedSetItemIds: () => ['s1', 's2']
      })

      expect(result).toEqual({ action: 'songsRemoved', itemIds: ['s1', 's2'] })
      expect(invoke.mock.calls).toEqual([['setList:remove-items', ['s1', 's2']]])
      expect(contentChanged).toHaveBeenCalledWith({ uuids: ['set-a', 'set-b'] })
      expect(setItemsChanged).toHaveBeenCalledWith({ uuids: ['set-a', 'set-b'] })
      expect(songsRemoved).toHaveBeenCalledWith({
        listUUID: 'saved-filter:set',
        itemIds: ['s1', 's2']
      })
      expect(songsRemoved).toHaveBeenCalledWith({ listUUID: 'set-a', itemIds: ['s1'] })
      expect(songsRemoved).toHaveBeenCalledWith({ listUUID: 'set-b', itemIds: ['s2'] })
    } finally {
      emitter.off('playlistContentChanged', contentChanged)
      emitter.off('setList/itemsChanged', setItemsChanged)
      emitter.off('songsRemoved', songsRemoved)
    }
  })
})
