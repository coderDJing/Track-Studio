// Run: pnpm exec vitest run src/renderer/src/pages/modules/songPlayer/playbackSavedFilterSource.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useSavedSongFiltersStore } from '@renderer/stores/savedSongFilters'
import emitter from '@renderer/utils/mitt'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import {
  removePlayingSavedFilterVirtualItem,
  resolvePlaybackChangedPlaylistUuids,
  resolvePlaybackEffectiveSourceUuid,
  resolvePlaybackSourceLibraryName,
  syncRemovedPlaybackSourcePaths
} from './playbackSavedFilterSource'

vi.mock('@renderer/utils/libraryUtils', () => ({
  default: {
    findDirPathByUuid: (uuid: string) => {
      if (uuid === 'list-filter') return 'library/FilterLibrary/ListA'
      if (uuid === 'list-curated') return 'library/CuratedLibrary/ListB'
      if (uuid === 'list-set') return 'library/SetLibrary/SetA'
      return ''
    },
    getLibraryTreeByUUID: (uuid: string) => {
      if (uuid === 'list-set') return { uuid, type: 'setList' }
      if (uuid === 'list-mix') return { uuid, type: 'mixtapeList' }
      return undefined
    }
  }
}))

describe('playbackSavedFilterSource', () => {
  beforeEach(() => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value)
      },
      removeItem: (key: string) => {
        storage.delete(key)
      }
    })
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('resolves effective source uuid, library name and changed playlist uuids for smart playlist playback', () => {
    const runtime = useRuntimeStore()
    const savedFilters = useSavedSongFiltersStore()
    const saved = savedFilters.save(runtime.libraryTree.uuid, 'FilterLibrary', 'Smart', {
      scope: 'library',
      targets: [],
      filters: []
    })
    const song = {
      filePath: '/lib/a/1.wav',
      savedFilterSourceUuid: 'list-filter'
    } as ISongInfo

    expect(resolvePlaybackEffectiveSourceUuid(saved.id, song)).toBe('list-filter')
    expect(resolvePlaybackEffectiveSourceUuid('list-curated', song)).toBe('list-curated')
    expect(resolvePlaybackSourceLibraryName(runtime, saved.id, song)).toBe('FilterLibrary')
    expect(resolvePlaybackChangedPlaylistUuids(saved.id, song, [RECYCLE_BIN_UUID])).toEqual([
      RECYCLE_BIN_UUID,
      'list-filter'
    ])
  })

  it('removes Set/Mixtape smart playlist items virtually instead of deleting physical files', async () => {
    const runtime = useRuntimeStore()
    const savedFilters = useSavedSongFiltersStore()
    const setSaved = savedFilters.save(runtime.libraryTree.uuid, 'SetLibrary', 'Set Smart', {
      scope: 'library',
      targets: [],
      filters: []
    })
    const mixSaved = savedFilters.save(runtime.libraryTree.uuid, 'MixtapeLibrary', 'Mix Smart', {
      scope: 'library',
      targets: [],
      filters: []
    })
    const invoke = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })

    const contentChanged = vi.fn()
    const setItemsChanged = vi.fn()
    const songsRemoved = vi.fn()
    emitter.on('playlistContentChanged', contentChanged)
    emitter.on('setList/itemsChanged', setItemsChanged)
    emitter.on('songsRemoved', songsRemoved)
    try {
      const setRes = await removePlayingSavedFilterVirtualItem(runtime, setSaved.id, {
        filePath: '/lib/1.wav',
        setItemId: 's1',
        savedFilterSourceUuid: 'list-set'
      } as ISongInfo)
      expect(setRes).toEqual({ handled: true, itemId: 's1' })
      expect(invoke).toHaveBeenCalledWith('setList:remove-items', ['s1'])
      expect(setItemsChanged).toHaveBeenCalledWith({ uuids: ['list-set'] })
      expect(contentChanged).toHaveBeenCalledWith({ uuids: ['list-set'] })

      const mixRes = await removePlayingSavedFilterVirtualItem(runtime, mixSaved.id, {
        filePath: '/lib/2.wav',
        mixtapeItemId: 'm1',
        savedFilterSourceUuid: 'list-mix'
      } as ISongInfo)
      expect(mixRes).toEqual({ handled: true, itemId: 'm1' })
      expect(invoke).toHaveBeenCalledWith('mixtape:remove', {
        playlistId: 'list-mix',
        itemIds: ['m1']
      })
      expect(contentChanged).toHaveBeenCalledWith({ uuids: ['list-mix'] })
      expect(songsRemoved).toHaveBeenCalledWith({ listUUID: mixSaved.id, itemIds: ['m1'] })
    } finally {
      emitter.off('playlistContentChanged', contentChanged)
      emitter.off('setList/itemsChanged', setItemsChanged)
      emitter.off('songsRemoved', songsRemoved)
    }
  })

  it('notifies original source playlist when syncing removed playback paths from a smart playlist', () => {
    const runtime = useRuntimeStore()
    const savedId = 'saved-filter:local'
    const song = {
      filePath: '/lib/a/1.wav',
      savedFilterSourceUuid: 'list-filter'
    } as ISongInfo
    runtime.playingData.playingSongListUUID = savedId
    runtime.playingData.playingSong = song
    runtime.playingData.playingSongListData = [song]

    const contentChanged = vi.fn()
    const songsRemoved = vi.fn()
    emitter.on('playlistContentChanged', contentChanged)
    emitter.on('songsRemoved', songsRemoved)
    try {
      syncRemovedPlaybackSourcePaths(runtime, [song.filePath], savedId, song)
      expect(runtime.playingData.playingSong).toBeNull()
      expect(runtime.playingData.playingSongListData).toEqual([])
      expect(songsRemoved).toHaveBeenCalledWith({ listUUID: savedId, paths: [song.filePath] })
      expect(contentChanged).toHaveBeenCalledWith({ uuids: ['list-filter'] })
    } finally {
      emitter.off('playlistContentChanged', contentChanged)
      emitter.off('songsRemoved', songsRemoved)
    }
  })
})
