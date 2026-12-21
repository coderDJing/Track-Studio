import { usePlaylistColumnSettings } from '@renderer/pages/modules/songsArea/composables/usePlaylistColumnSettings'
import { usePlaylistViewSettingsStore } from '@renderer/stores/playlistViewSettings'
import type { ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import { icloudDirectory, icloudState } from './icloudLibrary'
import { computed, ref, reactive, watch, type ComputedRef } from 'vue'
import type { ISongsAreaColumn } from 'src/types/globals'
import {
  buildSongsAreaDefaultColumns,
  normalizeSongColumns
} from '@renderer/pages/modules/songsArea/composables/songColumnStorage'
import { useColumnDragPreview } from '@renderer/pages/modules/songsArea/composables/useColumnDragPreview'
const storageKey = 'icloudSongColumnData'
const statusStorageKey = 'icloudColumnStatus:v1'
// 普通歌单没有状态列。按目录单独保存它所在的相邻位置，null 表示第一列。
type StatusPreference = ISongsAreaColumn & { afterKey?: string | null }
const supported = new Set([
  'index',
  'cover',
  'waveformPreview',
  'title',
  'artist',
  'album',
  'duration',
  'bpm',
  'key',
  'comment',
  'genre',
  'label',
  'fileFormat',
  'bitrate',
  'fileName',
  'container'
])
const icloudStatusColumn: ISongsAreaColumn = {
  key: 'icloudStatus',
  columnName: 'icloud.cloudStatus',
  show: true,
  width: 160,
  filterType: undefined
}

/** Previous iCloud default: ordinary supported columns with status last. */
export const PREVIOUS_ICLOUD_DEFAULT_COLUMN_KEYS = [
  'index',
  'cover',
  'waveformPreview',
  'title',
  'artist',
  'duration',
  'bpm',
  'key',
  'album',
  'label',
  'genre',
  'fileFormat',
  'bitrate',
  'fileName',
  'container',
  'icloudStatus'
] as const

export function buildIcloudDefaultColumns() {
  const columns = buildSongsAreaDefaultColumns('default').filter((column) =>
    supported.has(column.key)
  )
  const titleIndex = columns.findIndex((column) => column.key === 'title')
  columns.splice(titleIndex + 1, 0, { ...icloudStatusColumn })
  return columns
}

export function normalizeIcloudColumns(saved: unknown) {
  const columns = normalizeSongColumns(saved, 'default', true, buildIcloudDefaultColumns())
  if (Array.isArray(saved)) {
    for (const [key, previous] of [
      ['cover', 'index'],
      ['comment', 'genre']
    ]) {
      if (saved.some((col) => col?.key === key)) continue
      const [added] = columns.splice(
        columns.findIndex((col) => col.key === key),
        1
      )
      columns.splice(columns.findIndex((col) => col.key === previous) + 1, 0, added)
    }
  }
  // 旧版没有备注列，云端状态默认在末尾。新版的末尾位置可能是用户手动设置的。
  if (
    Array.isArray(saved) &&
    !saved.some((column) => column?.key === 'comment') &&
    columns.at(-1)?.key === 'icloudStatus'
  ) {
    const status = columns.pop()!
    columns.splice(columns.findIndex((column) => column.key === 'title') + 1, 0, status)
  }
  return columns
}
export { sortSongColumns as sortIcloudSongs } from './songListColumnSort'
export function useIcloudColumns(
  runtime = { setting: { persistSongFilters: false } } as ReturnType<typeof useRuntimeStore>,
  identity: ComputedRef<string> = computed(
    () => `${icloudState.value?.folder || 'iCloud Drive'}:${icloudDirectory.value}`
  )
) {
  const store = usePlaylistViewSettingsStore(),
    libraryUuid = computed(() => 'icloud-drive-view')
  const pane = reactive({
    songListUUID: identity.value,
    compatibleKeyOnly: false,
    columnCacheByMode: {}
  }) as ISongsAreaPaneRuntimeState
  const statusByDirectory = ref<Record<string, StatusPreference>>({})
  try {
    const saved = JSON.parse(localStorage.getItem(statusStorageKey) || '{}')
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) statusByDirectory.value = saved
  } catch {
    /* discard malformed view preference */
  }
  const project = (raw: ISongsAreaColumn[]) => {
    const columns = normalizeIcloudColumns(raw)
    const status = statusByDirectory.value[pane.songListUUID]
    if (status?.key !== 'icloudStatus') return columns
    const { afterKey, ...statusColumn } = status
    if (statusColumn.order) {
      for (const col of columns) col.order = undefined
    }
    const index = columns.findIndex((col) => col.key === 'icloudStatus')
    columns[index] = { ...columns[index], ...statusColumn }
    if (afterKey === null || (afterKey !== undefined && supported.has(afterKey))) {
      const [item] = columns.splice(index, 1)
      columns.splice(columns.findIndex((col) => col.key === afterKey) + 1, 0, item)
    }
    return columns
  }
  const scope = {
    libraryUuid,
    canCustomize: computed(() => true),
    project,
    mergeShared: (columns: ISongsAreaColumn[], shared: ISongsAreaColumn[]) => {
      // 只替换 iCloud 支持的列，保留评分、标签等本地列的原位置和未修改的排序。
      const previous = project(shared).find((col) => col.order)
      const selected = columns.find((col) => col.order)
      const keepSort =
        selected?.key === 'icloudStatus' ||
        (selected?.key === previous?.key && selected?.order === previous?.order)
      const sort = keepSort ? shared.find((col) => col.order) : selected
      const edited = columns.filter((col) => supported.has(col.key))
      let index = 0
      return shared.map((col) => {
        const next = supported.has(col.key) ? edited[index++] : col
        const order = next.key === sort?.key ? sort.order : undefined
        return next.order === order ? next : { ...next, order }
      })
    }
  }
  const {
    columnData: columns,
    persistColumnData,
    resetToSharedSettings,
    independentSettings,
    independentSettingsHint
  } = usePlaylistColumnSettings({
    runtime,
    songsAreaState: pane,
    columnMode: computed(() => 'default'),
    shouldPersistToLocalStorage: () => true,
    onSettingsChange: () => {},
    externalScope: scope
  })
  watch(
    identity,
    (value) => {
      pane.songListUUID = value
    },
    { flush: 'sync' }
  )
  const menuOpen = ref(false),
    menuEvent = ref<MouseEvent | null>(null)
  const visibleColumns = computed(() => columns.value.filter((column) => column.show))
  const { rowsVisibleColumns, handleColumnDragPreview } = useColumnDragPreview(visibleColumns)
  const updateColumns = (value: ISongsAreaColumn[]) => {
    const next = normalizeIcloudColumns(value)
    const statusIndex = next.findIndex((col) => col.key === 'icloudStatus')
    columns.value = next
    // Persist before changing the projected extra column; its synchronous settings watcher
    // must not restore an older shared snapshot over the user's current edit.
    persistColumnData()
    statusByDirectory.value[pane.songListUUID] = {
      ...next[statusIndex],
      afterKey: next[statusIndex - 1]?.key ?? null
    }
    localStorage.setItem(statusStorageKey, JSON.stringify(statusByDirectory.value))
  }
  // Previous versions always kept their own snapshot. Keep it as an independent preference on migration.
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null')
    if (Array.isArray(saved) && !store.getPlaylist(libraryUuid.value, pane.songListUUID, false)) {
      independentSettings.value = true
      updateColumns(saved)
    }
  } catch {
    /* keep shared settings */
  }
  const resetColumns = () => {
    if (!independentSettings.value) return
    delete statusByDirectory.value[pane.songListUUID]
    localStorage.setItem(statusStorageKey, JSON.stringify(statusByDirectory.value))
    resetToSharedSettings()
  }
  const sortColumn = (column: ISongsAreaColumn) => {
    if (column.key === 'cover') return
    updateColumns(
      columns.value.map((value) => ({
        ...value,
        order: value.key === column.key ? (value.order === 'asc' ? 'desc' : 'asc') : undefined
      }))
    )
  }
  const toggleColumn = (key: string) =>
    updateColumns(
      columns.value.map((value) => (value.key === key ? { ...value, show: !value.show } : value))
    )
  const contextMenu = (event: MouseEvent) => {
    menuEvent.value = event
    menuOpen.value = true
  }
  return {
    columns,
    independentSettings,
    independentSettingsHint,
    visibleColumns,
    rowsVisibleColumns,
    handleColumnDragPreview,
    updateColumns,
    sortColumn,
    toggleColumn,
    resetColumns,
    contextMenu,
    menuOpen,
    menuEvent
  }
}
