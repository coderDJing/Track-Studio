import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, shallowRef } from 'vue'
import { expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { ISongInfo } from 'src/types/globals'
import { requestPlaylistImports, usePlaylistImports } from './usePlaylistImports'
import { useSongsAreaColumns } from './useSongsAreaColumns'

vi.mock('@renderer/utils/libraryUtils', () => ({
  default: {
    findDirPathByUuid: () => 'library/FilterLibrary/Inbox',
    getLibraryTreeByUUID: () => ({ type: 'songList' })
  }
}))

it('filters the normal pane, updates remaining totals, locates the selection and restores the previous scroll position', async () => {
  setActivePinia(createPinia())
  const scope = effectScope()
  const rows = ['a', 'b', 'c'].map((filePath) => ({ filePath, title: filePath }) as ISongInfo)
  const history = [
    { id: 'new', startedAt: 200, imported: 2, filePaths: ['c', 'gone'] },
    { id: 'old', startedAt: 100, imported: 2, filePaths: ['a', 'b'] }
  ]
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  const invoke = vi.fn().mockResolvedValue(history)
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  try {
    const runtime = useRuntimeStore()
    const state = runtime.songsAreaPanels.panes.single
    state.songListUUID = 'inbox'
    const source = shallowRef(rows)
    const viewport = { scrollTop: 85 } as HTMLElement
    const locate = vi.fn()
    const model = scope.run(() =>
      usePlaylistImports('single', state, source, () => viewport, locate)
    )!
    const columns = scope.run(() =>
      useSongsAreaColumns({
        runtime,
        songsAreaState: state,
        originalSongInfoArr: source,
        shouldPersistToLocalStorage: () => false,
        importSubset: model.subset
      })
    )!
    columns.applyFiltersAndSorting()
    requestPlaylistImports('single', 'inbox')
    await nextTick()
    await Promise.resolve()
    expect(model.picker.value).toBe(true)
    expect(invoke).toHaveBeenCalledWith(
      'playlist:recent-imports',
      'inbox',
      'library/FilterLibrary/Inbox'
    )
    model.choose('new')
    await nextTick()
    expect(state.songInfoArr.map((s) => s.filePath)).toEqual(['c'])
    expect(model.remaining.value.get('new')).toBe(1)
    model.choose('old')
    await nextTick()
    expect(state.songInfoArr.map((s) => s.filePath)).toEqual(['a', 'b'])
    source.value = rows.slice(1)
    columns.applyFiltersAndSorting()
    state.selectedSongFilePath = ['b']
    await model.showFull()
    expect(state.selectedSongFilePath).toEqual(['b'])
    expect(state.songInfoArr.map((s) => s.filePath)).toEqual(['b', 'c'])
    expect(locate).toHaveBeenCalledWith(0)
    expect(model.remaining.value.get('old')).toBe(1)
    expect(model.marked.value).toBe(true)
    model.clear()
    expect(model.members.value).toBeNull()
    viewport.scrollTop = 42
    model.choose('old')
    await nextTick()
    state.selectedSongFilePath = []
    await model.showFull()
    expect(viewport.scrollTop).toBe(42)
    state.songListUUID = 'other'
    expect(model.active.value).toBeUndefined()
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})

it('keeps queued batch scrolls from moving a different list or a superseded view', async () => {
  setActivePinia(createPinia())
  const scope = effectScope()
  const state = useRuntimeStore().songsAreaPanels.panes.single
  const viewport = { scrollTop: 85 } as HTMLElement
  const batch = { id: 'recent', startedAt: 200, imported: 1, filePaths: ['one'] }
  const invoke = vi.fn().mockResolvedValue([batch])
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  try {
    state.songListUUID = 'first'
    const locate = vi.fn()
    const model = scope.run(() =>
      usePlaylistImports('single', state, shallowRef([]), () => viewport, locate)
    )!
    await model.refresh()
    model.choose(batch.id)
    state.songListUUID = 'second'
    viewport.scrollTop = 34
    await nextTick()
    expect(viewport.scrollTop).toBe(34)
    expect(model.active.value).toBeUndefined()

    await model.refresh()
    model.choose(batch.id)
    await nextTick()
    expect(viewport.scrollTop).toBe(0)
    state.songInfoArr = [{ filePath: 'one' } as ISongInfo]
    state.selectedSongFilePath = ['one']
    const restoring = model.showFull()
    model.choose(batch.id)
    await restoring
    await nextTick()
    expect(viewport.scrollTop).toBe(0)
    expect(model.marked.value).toBe(false)
    expect(locate).not.toHaveBeenCalled()
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})
