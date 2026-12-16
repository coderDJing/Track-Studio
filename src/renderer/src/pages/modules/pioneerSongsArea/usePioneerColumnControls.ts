import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import { clearColumnFilter, isLayoutOnlyColumnUpdate } from '@renderer/utils/songColumnFilterEdit'
import type { ISongInfo, ISongsAreaColumn } from '../../../../../types/globals'

type UsePioneerColumnControlsParams = {
  runtime: ReturnType<typeof useRuntimeStore>
  pioneerSongsAreaState: ISongsAreaPaneRuntimeState
  columnData: Ref<ISongsAreaColumn[]>
  persistColumnData: () => void
  historySelected: ComputedRef<boolean>
  historySort: Ref<{ key: string; order: 'asc' | 'desc' }>
  selectedRowKeys: Ref<string[]>
  applyFiltersAndSorting: (reason: string) => void | Promise<void>
  resolveTrackKey: (song: ISongInfo) => string
}

export const usePioneerColumnControls = (params: UsePioneerColumnControlsParams) => {
  const {
    runtime,
    pioneerSongsAreaState,
    columnData,
    persistColumnData,
    historySelected,
    historySort,
    selectedRowKeys,
    applyFiltersAndSorting,
    resolveTrackKey
  } = params

  const hasActiveTrackFilters = computed(
    () =>
      Boolean(
        pioneerSongsAreaState.searchQuery.trim() || pioneerSongsAreaState.compatibleKeyOnly
      ) || columnData.value.some((col) => Boolean(col.filterActive))
  )

  const hasClearableTrackFilters = computed(
    () =>
      Boolean(pioneerSongsAreaState.searchQuery.trim()) ||
      (pioneerSongsAreaState.compatibleKeyOnly && runtime.mainWindowBrowseMode !== 'browser') ||
      columnData.value.some((col) => Boolean(col.filterActive))
  )

  const sortedTrackColumn = computed(
    () => columnData.value.find((col) => Boolean(col.order)) || null
  )

  const colRightClickMenuShow = ref(false)
  const triggeringColContextEvent = ref<MouseEvent | null>(null)
  const contextmenuEvent = (event: MouseEvent) => {
    triggeringColContextEvent.value = event
    colRightClickMenuShow.value = true
  }

  const handleColumnsUpdate = (nextColumns: ISongsAreaColumn[]) => {
    const previousSort = columnData.value.find((col) => col.order)
    const resolvedColumns = historySelected.value
      ? nextColumns.map((col) => ({
          ...col,
          order: col.key === previousSort?.key ? previousSort.order : undefined
        }))
      : nextColumns
    const layoutOnly = isLayoutOnlyColumnUpdate(columnData.value, resolvedColumns)
    columnData.value = resolvedColumns
    persistColumnData()
    if (layoutOnly) return
    void applyFiltersAndSorting('columns-updated')
    const visibleKeys = new Set(pioneerSongsAreaState.songInfoArr.map(resolveTrackKey))
    if (selectedRowKeys.value.some((key) => !visibleKeys.has(key))) {
      selectedRowKeys.value = selectedRowKeys.value.filter((key) => visibleKeys.has(key))
    }
  }

  const clearAllActiveFilters = () => {
    if (pioneerSongsAreaState.searchQuery) {
      pioneerSongsAreaState.searchQuery = ''
    }
    if (pioneerSongsAreaState.compatibleKeyOnly) {
      pioneerSongsAreaState.compatibleKeyOnly = false
    }
    if (columnData.value.some((col) => Boolean(col.filterActive))) {
      handleColumnsUpdate(columnData.value.map((col) => clearColumnFilter({ ...col })))
    }
  }

  const handleToggleColumnVisibility = (columnKey: string) => {
    const columnIndex = columnData.value.findIndex((col) => col.key === columnKey)
    if (columnIndex !== -1) {
      columnData.value = columnData.value.map((col, index) => {
        if (index === columnIndex) {
          return { ...col, show: !col.show }
        }
        return col
      })
    }
  }

  const handleColumnClick = (column: ISongsAreaColumn) => {
    if (column.key === 'cover' || column.key === 'waveformPreview' || column.key === 'myTags')
      return
    if (historySelected.value) {
      historySort.value = {
        key: column.key,
        order:
          historySort.value.key === column.key && historySort.value.order === 'asc' ? 'desc' : 'asc'
      }
      void applyFiltersAndSorting('history-column-sort-click')
      return
    }
    columnData.value = columnData.value.map((item) => {
      if (item.key !== column.key) return { ...item, order: undefined }
      const nextOrder = item.order === 'asc' ? 'desc' : item.order === 'desc' ? 'asc' : 'asc'
      return { ...item, order: nextOrder as 'asc' | 'desc' }
    })
    persistColumnData()
    void applyFiltersAndSorting('column-sort-click')
  }

  return {
    hasActiveTrackFilters,
    hasClearableTrackFilters,
    sortedTrackColumn,
    colRightClickMenuShow,
    triggeringColContextEvent,
    contextmenuEvent,
    handleColumnsUpdate,
    clearAllActiveFilters,
    handleToggleColumnVisibility,
    handleColumnClick
  }
}
