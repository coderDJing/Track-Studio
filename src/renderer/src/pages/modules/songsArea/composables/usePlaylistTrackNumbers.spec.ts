import { createPinia, setActivePinia } from 'pinia'
import { effectScope, ref, shallowRef } from 'vue'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import type { ISongInfo, ISongsAreaColumn } from 'src/types/globals'
import confirm from '@renderer/components/confirmDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import { usePlaylistTrackNumbers } from './usePlaylistTrackNumbers'

vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/utils/libraryUtils', () => ({
  default: {
    getLibraryTreeByUUID: (uuid: string) => ({ type: uuid === 'set' ? 'setList' : 'songList' }),
    findDirPathByUuid: (uuid: string) => `library/FilterLibrary/${uuid}`
  }
}))

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function setup(uuid = 'first') {
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  const pane = runtime.songsAreaPanels.panes.single
  pane.songListUUID = uuid
  const rows = ['a', 'b', 'c'].map(
    (filePath, index) =>
      ({
        filePath,
        title: filePath,
        setItemId: uuid === 'set' ? `item-${index}` : undefined,
        playlistTrackNumber: index + 1
      }) as ISongInfo
  )
  const original = shallowRef(rows)
  pane.songInfoArr = rows
  const columnData = ref<ISongsAreaColumn[]>([
    { key: 'title', columnName: 'Title', show: true, order: 'desc', width: 160 }
  ])
  const invoke = vi.fn()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const applyFiltersAndSorting = vi.fn()
  const compatibleKeyFilterActive = ref(false)
  const lastAppliedSongListUUID = ref(uuid)
  const scope = effectScope()
  const model = scope.run(() =>
    usePlaylistTrackNumbers({
      runtime,
      songsAreaState: pane,
      originalSongInfoArr: original,
      columnData,
      isRequesting: ref(false),
      compatibleKeyFilterActive,
      lastAppliedSongListUUID,
      applyFiltersAndSorting,
      resolveCoreLibraryNameBySongListUUID: () => 'FilterLibrary'
    })
  )!
  onTestFinished(() => scope.stop())
  return {
    model,
    rows,
    original,
    pane,
    columnData,
    invoke,
    applyFiltersAndSorting,
    compatibleKeyFilterActive,
    lastAppliedSongListUUID
  }
}

it('blocks positional writes with text or compatible-key filtering, even when every row matches', async () => {
  const { model, pane, columnData, compatibleKeyFilterActive, invoke } = setup()
  expect(model.canRenumberPlaylistTracks.value).toBe(true)
  pane.searchQuery = 'search'
  expect(model.canRenumberPlaylistTracks.value).toBe(false)
  await model.handleRenumberTracksByVisibleOrder()
  pane.searchQuery = ''
  compatibleKeyFilterActive.value = true
  columnData.value[0].key = 'index'
  expect(model.canReorderPlaylistTracks.value).toBe(false)
  await model.handlePlaylistReorder({ sourceItemIds: ['a'], targetIndex: 2 })
  expect(invoke).not.toHaveBeenCalled()
  compatibleKeyFilterActive.value = false
  expect(model.canReorderPlaylistTracks.value).toBe(true)
})

it('does not write the previous rows when the newly opened playlist has not loaded', async () => {
  const { model, pane, invoke, lastAppliedSongListUUID } = setup()
  pane.songListUUID = 'second'
  expect(model.canRenumberPlaylistTracks.value).toBe(false)
  await model.handleRenumberTracksByVisibleOrder()
  expect(invoke).not.toHaveBeenCalled()
  lastAppliedSongListUUID.value = 'second'
  expect(model.canRenumberPlaylistTracks.value).toBe(true)
})

it('keeps newer rows when an earlier write fails after the pane changes', async () => {
  const { model, original, pane, rows, invoke, applyFiltersAndSorting, lastAppliedSongListUUID } =
    setup()
  pane.songInfoArr = [...rows].reverse()
  invoke.mockResolvedValue({ updated: false })
  const writing = model.handleRenumberTracksByVisibleOrder()
  expect(original.value).toBe(rows)

  pane.songListUUID = 'second'
  lastAppliedSongListUUID.value = 'second'
  const nextRows = [{ ...rows[0], title: 'New playlist' }]
  original.value = nextRows
  pane.songInfoArr = nextRows
  await writing

  expect(original.value).toBe(nextRows)
  expect(applyFiltersAndSorting).not.toHaveBeenCalled()
  expect(confirm).toHaveBeenCalledTimes(1)
})

it('publishes successful edits for the playlist that was saved', async () => {
  const { model, pane, rows, invoke, applyFiltersAndSorting } = setup()
  const emit = vi.spyOn(emitter, 'emit')
  pane.songInfoArr = [...rows].reverse()
  invoke.mockResolvedValue({ updated: true, total: rows.length })
  const writing = model.handleRenumberTracksByVisibleOrder()
  pane.songListUUID = 'second'
  await writing

  expect(emit).toHaveBeenCalledWith('playlistContentChanged', { uuids: ['first'] })
  expect(emit).not.toHaveBeenCalledWith('songsArea/clipboardHint', expect.anything())
  expect(applyFiltersAndSorting).not.toHaveBeenCalled()
})

it('notifies other SET panes after saving a manually reordered SET', async () => {
  const { model, pane, rows, invoke } = setup('set')
  const emit = vi.spyOn(emitter, 'emit')
  pane.songInfoArr = [...rows].reverse()
  invoke.mockResolvedValue(true)

  await model.handleRenumberTracksByVisibleOrder()

  expect(invoke).toHaveBeenCalledWith('setList:reorder', {
    playlistUuid: 'set',
    orderedIds: ['item-2', 'item-1', 'item-0']
  })
  expect(emit).toHaveBeenCalledWith('setList/itemsChanged', { uuids: ['set'] })
})

it('merges confirmed numbering into the current metadata and reuses unchanged rows', async () => {
  const { model, pane, rows, original, invoke } = setup()
  pane.songInfoArr = [...rows].reverse()
  invoke.mockResolvedValue({ updated: true, total: rows.length })
  const writing = model.handleRenumberTracksByVisibleOrder()
  const revised = { ...rows[1], title: 'Updated while saving' }
  original.value = [rows[0], revised, rows[2]]

  await writing

  expect(original.value.map((row) => [row.filePath, row.playlistTrackNumber])).toEqual([
    ['c', 1],
    ['b', 2],
    ['a', 3]
  ])
  expect(original.value[1]).toBe(revised)
})

it('repairs incorrect numbers even when the raw rows already match the displayed order', async () => {
  const { model, rows, original, invoke, applyFiltersAndSorting } = setup()
  rows[1].playlistTrackNumber = 7
  invoke.mockResolvedValue({ updated: true, total: rows.length })

  await model.handleRenumberTracksByVisibleOrder()
  expect(invoke).toHaveBeenCalledWith('songList:reorder-track-numbers', {
    songListPath: 'library/FilterLibrary/first',
    orderedFilePaths: ['a', 'b', 'c']
  })
  expect(original.value.map((row) => row.playlistTrackNumber)).toEqual([1, 2, 3])
  expect(original.value[0]).toBe(rows[0])
  expect(original.value[2]).toBe(rows[2])
  expect(applyFiltersAndSorting).toHaveBeenCalledTimes(1)
  await model.handleRenumberTracksByVisibleOrder()
  expect(invoke).toHaveBeenCalledTimes(1)
})

it.each(['asc', 'desc'] as const)(
  'previews a SET drop immediately in %s order, then commits once',
  async (order) => {
    const { model, pane, rows, original, columnData, invoke, applyFiltersAndSorting } = setup('set')
    const emit = vi.spyOn(emitter, 'emit')
    columnData.value = [{ ...columnData.value[0], key: 'index', order }]
    pane.songInfoArr = order === 'asc' ? rows : [...rows].reverse()
    pane.selectedSongFilePath = ['item-1']
    pane.scrollTop = 120
    let save!: (value: boolean) => void
    invoke.mockReturnValue(
      new Promise<boolean>((resolve) => {
        save = resolve
      })
    )
    const pending = model.handlePlaylistReorder({ sourceItemIds: ['item-1'], targetIndex: 0 })
    const preview = pane.songInfoArr
    expect(preview[0].setItemId).toBe('item-1')
    expect(preview[0].playlistTrackNumber).toBe(order === 'asc' ? 1 : 3)
    expect(original.value).toBe(rows)
    expect(model.canReorderPlaylistTracks.value).toBe(false)
    expect(emit).not.toHaveBeenCalled()
    save(true)
    await pending
    expect(pane.songInfoArr).toBe(preview)
    expect(original.value.map((s) => s.setItemId)).toEqual(
      order === 'asc' ? ['item-1', 'item-0', 'item-2'] : ['item-0', 'item-2', 'item-1']
    )
    const unchanged = order === 'asc' ? 2 : 0
    expect(original.value[unchanged]).toBe(rows[unchanged])
    expect(applyFiltersAndSorting).not.toHaveBeenCalled()
    expect(emit).toHaveBeenCalledWith('setList/itemsChanged', {
      uuids: ['set'],
      order: expect.any(Map)
    })
    expect(emit).not.toHaveBeenCalledWith('playlistContentChanged', expect.anything())
    expect(pane.selectedSongFilePath).toEqual(['item-1'])
    expect(pane.scrollTop).toBe(120)
    expect(model.canReorderPlaylistTracks.value).toBe(true)
  }
)

it('restores the visible SET and requests reconciliation on a rejected drop', async () => {
  const { model, pane, original, rows, columnData, invoke } = setup('set')
  const emit = vi.spyOn(emitter, 'emit')
  columnData.value = [{ ...columnData.value[0], key: 'index', order: 'asc' }]
  const previous = pane.songInfoArr
  invoke.mockResolvedValue(false)
  const pending = model.handlePlaylistReorder({ sourceItemIds: ['item-1'], targetIndex: 0 })
  expect(pane.songInfoArr[0].setItemId).toBe('item-1')
  await pending
  expect(original.value).toBe(rows)
  expect(pane.songInfoArr).toBe(previous)
  expect(emit).toHaveBeenCalledWith('setList/itemsChanged', { uuids: ['set'] })
  expect(confirm).toHaveBeenCalledOnce()
})

it.each([true, false])(
  'does not replace a different playlist when a SET drop settles, saved=%s',
  async (saved) => {
    const {
      model,
      pane,
      original,
      columnData,
      invoke,
      applyFiltersAndSorting,
      lastAppliedSongListUUID
    } = setup('set')
    columnData.value = [{ ...columnData.value[0], key: 'index', order: 'asc' }]
    invoke.mockResolvedValue(saved)
    const pending = model.handlePlaylistReorder({ sourceItemIds: ['item-1'], targetIndex: 0 })
    pane.songListUUID = lastAppliedSongListUUID.value = 'other'
    const other = [{ filePath: 'other.wav' } as ISongInfo]
    original.value = other
    pane.songInfoArr = other
    await pending
    expect(original.value).toBe(other)
    expect(pane.songInfoArr[0].filePath).toBe('other.wav')
    expect(applyFiltersAndSorting).not.toHaveBeenCalled()
  }
)

it('commits the new SET order against metadata refreshed during the drop', async () => {
  const { model, rows, pane, original, columnData, invoke, applyFiltersAndSorting } = setup('set')
  columnData.value = [{ ...columnData.value[0], key: 'index', order: 'asc' }]
  applyFiltersAndSorting.mockImplementation(() => {
    pane.songInfoArr = original.value
  })
  invoke.mockResolvedValue(true)
  const pending = model.handlePlaylistReorder({ sourceItemIds: ['item-1'], targetIndex: 0 })
  original.value = [rows[0], { ...rows[1], title: 'Updated' }, rows[2]]
  await pending
  expect(pane.songInfoArr[0]).toMatchObject({
    setItemId: 'item-1',
    title: 'Updated',
    playlistTrackNumber: 1
  })
  expect(original.value[2]).toBe(rows[2])
  expect(applyFiltersAndSorting).toHaveBeenCalledOnce()
})

it('moves an order block as a whole and keeps other tracks outside it', async () => {
  const { model, pane, rows, columnData, invoke } = setup('set')
  columnData.value = [{ ...columnData.value[0], key: 'index', order: 'asc' }]
  rows[0].orderBlockId = 'one'
  rows[1].orderBlockId = 'one'
  pane.songInfoArr = rows
  invoke.mockResolvedValue(true)

  await model.handlePlaylistReorder({ sourceItemIds: ['item-2'], targetIndex: 1 })
  expect(invoke).toHaveBeenCalledWith('setList:reorder', {
    playlistUuid: 'set',
    expectedIds: ['item-0', 'item-1', 'item-2'],
    orderedIds: ['item-2', 'item-0', 'item-1']
  })
})

it('drags one member of an order block and moves the whole block', async () => {
  const { model, pane, rows, columnData, invoke } = setup('set')
  columnData.value = [{ ...columnData.value[0], key: 'index', order: 'asc' }]
  rows[0].orderBlockId = 'one'
  rows[1].orderBlockId = 'one'
  pane.songInfoArr = rows
  invoke.mockResolvedValue(true)

  await model.handlePlaylistReorder({ sourceItemIds: ['item-1'], targetIndex: 3 })
  expect(invoke).toHaveBeenCalledWith('setList:reorder', {
    playlistUuid: 'set',
    expectedIds: ['item-0', 'item-1', 'item-2'],
    orderedIds: ['item-2', 'item-0', 'item-1']
  })
})

it('ignores stray orderBlockId when reordering a non-SET playlist', async () => {
  const { model, pane, rows, columnData, invoke } = setup('curated')
  columnData.value = [{ ...columnData.value[0], key: 'index', order: 'asc' }]
  rows[0].orderBlockId = 'polluted-block'
  rows[1].orderBlockId = 'polluted-block'
  pane.songInfoArr = rows
  invoke.mockResolvedValue({ updatedCount: 3 })

  await model.handlePlaylistReorder({ sourceItemIds: ['b'], targetIndex: 3 })
  expect(invoke).toHaveBeenCalledWith('songList:reorder-track-numbers', {
    songListPath: 'library/FilterLibrary/curated',
    orderedFilePaths: ['a', 'c', 'b']
  })
})
