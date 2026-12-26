<script setup lang="ts">
import UsbPlaylistTools from './pioneerSongsArea/UsbPlaylistTools.vue'
import { createSongRowPlaybackLookup } from '@renderer/utils/songRowPlaybackIdentity'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'

import { computed, nextTick, onUnmounted, ref, shallowRef, watch, useTemplateRef, toRef } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import SongListHeader from '@renderer/pages/modules/songsArea/SongListHeader.vue'
import SongListRows from '@renderer/pages/modules/songsArea/SongListRows.vue'
import SongListState from '@renderer/pages/modules/songsArea/SongListState.vue'
import SongListViewport from '@renderer/pages/modules/songsArea/SongListViewport.vue'
import ascendingOrderAsset from '@renderer/assets/ascending-order.svg?asset'
import descendingOrderAsset from '@renderer/assets/descending-order.svg?asset'
import confirm from '@renderer/components/confirmDialog'
import selectSongListDialog from '@renderer/components/selectSongListDialog.vue'
import RekordboxDesktopWritingOverlay from '@renderer/components/RekordboxDesktopWritingOverlay.vue'
import emitter from '@renderer/utils/mitt'
import {
  beginSongListSelection,
  selectBrowserSong
} from '@renderer/utils/songListPlaybackSelection'
import { matchesPioneerUsbPlaylistDeleteRequest } from '@renderer/utils/pioneerUsbPlaylistRequest'
import { sendHorizontalBrowseInteractionTrace } from '@renderer/composables/horizontalBrowse/horizontalBrowseInteractionTrace'
import { beginHorizontalBrowseDeckInteraction } from '@renderer/composables/horizontalBrowse/horizontalBrowseInteractionTimeline'
import { t } from '@renderer/utils/translate'
import { rememberRekordboxSourceSelectedPlaylist } from '@renderer/utils/rekordboxLibraryCache'
import { getPioneerHistoryId } from '@shared/pioneerUsbHistory'
import { usePlaylistColumnSettings } from '@renderer/pages/modules/songsArea/composables/usePlaylistColumnSettings'
import { buildSavedFilterConditionColumns } from '@renderer/pages/modules/songsArea/composables/songColumnStorage'
import {
  applySavedColumnFilters,
  flattenSavedFilterFilters,
  getDjSavedFilterSourceKey,
  getUsbSavedFilterSource,
  resolveDjSavedFilterLibrary,
  useSavedSongFiltersStore
} from '@renderer/stores/savedSongFilters'
import { usePioneerPaneSource } from './pioneerSongsArea/usePioneerPaneSource'
import { useHarmonicReferenceKey } from '@renderer/composables/useHarmonicReferenceKey'
import { useColumnDragPreview } from '@renderer/pages/modules/songsArea/composables/useColumnDragPreview'
import ColumnHeaderContextMenu from '@renderer/pages/modules/songsArea/ColumnHeaderContextMenu.vue'
import { useKeyboardSelection } from '@renderer/pages/modules/songsArea/composables/useKeyboardSelection'
import { useAutoScrollToCurrent } from '@renderer/pages/modules/songsArea/composables/useAutoScrollToCurrent'
import { useSongLocateFlash } from '@renderer/pages/modules/songsArea/composables/useSongLocateFlash'
import type { FocusSongPayload } from '@renderer/pages/modules/songsArea/composables/useGlobalSearchFocus'
import type { SongsAreaPaneKey } from '@renderer/stores/runtime'
import { useParentRafSampler } from '@renderer/pages/modules/songsArea/composables/useParentRafSampler'
import { usePioneerDesktopPlaylistActions } from './pioneerSongsArea/usePioneerDesktopPlaylistActions'
import { usePioneerDjPlaylistRefresh } from './pioneerSongsArea/usePioneerDjPlaylistRefresh'
import { usePioneerUsbPlaylistActions } from './pioneerSongsArea/usePioneerUsbPlaylistActions'
import { usePioneerPlaylistTracks } from './pioneerSongsArea/usePioneerPlaylistTracks'
import { usePioneerFrkbAnalysisRefresh } from './pioneerSongsArea/usePioneerFrkbAnalysisRefresh'
import { usePioneerSongDrag } from './pioneerSongsArea/usePioneerSongDrag'
import { usePioneerSongContextMenu } from './pioneerSongsArea/usePioneerSongContextMenu'
import { usePioneerSongsPlaceholder } from './pioneerSongsArea/usePioneerSongsPlaceholder'
import { usePioneerSongsProjection } from './pioneerSongsArea/usePioneerSongsProjection'
import { usePioneerColumnControls } from './pioneerSongsArea/usePioneerColumnControls'
import { useDjSavedFilter } from './pioneerSongsArea/useDjSavedFilter'
import {
  readSavedUsbTrackRuntime,
  resolveDjPlaybackSong
} from './pioneerSongsArea/djSavedFilterSources'
import { getPlaylistNodeDisplayName } from '@renderer/composables/rekordboxDesktop/playlistNodeDisplayName'
import {
  usePioneerTrackCopyDialog,
  type PioneerTransferTarget
} from './pioneerSongsArea/usePioneerTrackCopyDialog'
import type { IPioneerPlaylistTrack, ISongInfo } from '../../../../types/globals'

type SongListViewportRef = InstanceType<typeof SongListViewport> | null

const props = defineProps<{ pane: SongsAreaPaneKey }>()
const runtime = useRuntimeStore()
let disposed = false
const pioneerSongsAreaState = runtime.songsAreaPanels.panes[props.pane]
const isActivePane = computed(
  () => !runtime.songsAreaPanels.splitEnabled || runtime.songsAreaPanels.activePane === props.pane
)
const songsAreaRef = useTemplateRef<SongListViewportRef>('songsAreaRef')
const viewportElement = ref<HTMLElement | null>(null)
const handleOverlayClick = (e: MouseEvent) => {
  if (e.button === 0) {
    runtime.focusArea = 'songsArea'
    selectedRowKeys.value = []
    runtime.selectedPlaylistIds = []
  }
}
const originalTracks = shallowRef<IPioneerPlaylistTrack[]>([])
const visibleSongs = toRef(pioneerSongsAreaState, 'songInfoArr')
const loading = ref(false)
const selectedRowKeys = toRef(pioneerSongsAreaState, 'selectedSongFilePath')
const savedFilters = useSavedSongFiltersStore()
const savedFilter = computed(() => {
  const entry = savedFilters.get(runtime.libraryTree.uuid, pioneerSongsAreaState.songListUUID)
  const source = pioneerSongsAreaState.djPlaylist
  if (
    entry &&
    source &&
    entry.sourceLibrary ===
      resolveDjSavedFilterLibrary(source.browser.selectedSourceKind, source.externalKind) &&
    entry.sourceKey &&
    entry.sourceKey === getDjSavedFilterSourceKey(source.browser)
  )
    return entry
  return undefined
})
const savedFilterColumns = computed(() =>
  savedFilter.value
    ? applySavedColumnFilters(
        buildSavedFilterConditionColumns(savedFilter.value.sourceLibrary),
        flattenSavedFilterFilters(savedFilter.value)
      )
    : undefined
)
const {
  columnData,
  persistColumnData,
  independentSettings,
  independentSettingsHint,
  resetToSharedSettings
} = usePlaylistColumnSettings({
  runtime,
  songsAreaState: pioneerSongsAreaState,
  columnMode: computed(() => 'default' as const),
  savedFilterQuery: savedFilter,
  shouldPersistToLocalStorage: () => true,
  onSettingsChange: () => {
    void applyFiltersAndSorting('view-settings-changed')
  }
})
const harmonicReferenceKey = useHarmonicReferenceKey(runtime)

const ascendingOrder = ascendingOrderAsset
const descendingOrder = descendingOrderAsset
const { externalScrollTop, externalViewportHeight } = useParentRafSampler({ songsAreaRef })

const { songClick, cancelPendingRepeatSingleClickDeselect, cancelPendingShiftSelect } =
  useKeyboardSelection({
    runtime,
    songsAreaState: pioneerSongsAreaState,
    externalViewportHeight,
    scrollToIndex: (index) => scrollToIndex(index),
    readOnly: true,
    onDeleteSelection: async () => {
      if (canEditUsbPlaylist.value && !playlistMutationPending.value)
        await deleteUsbTracks(resolveSelectedTracks())
    }
  })
let detachViewportScroll: (() => void) | undefined
const bindViewportElement = (viewport: HTMLElement) => {
  if (viewportElement.value === viewport) return
  detachViewportScroll?.()
  viewportElement.value = viewport
  viewport.scrollTop = pioneerSongsAreaState.scrollTop
  viewport.scrollLeft = pioneerSongsAreaState.scrollLeft
  const persist = () => {
    pioneerSongsAreaState.scrollTop = viewport.scrollTop
    pioneerSongsAreaState.scrollLeft = viewport.scrollLeft
  }
  viewport.addEventListener('scroll', persist, { passive: true })
  detachViewportScroll = () => viewport.removeEventListener('scroll', persist)
}
onUnmounted(() => {
  detachViewportScroll?.()
  viewportElement.value = null
})
watch(
  () => pioneerSongsAreaState.songListUUID,
  async () => {
    await nextTick()
    const viewport = viewportElement.value || songsAreaRef.value?.osInstance()?.elements().viewport
    if (viewport) {
      viewport.scrollTop = 0
      viewport.scrollLeft = 0
    }
  }
)
const selectedRowKeysForTemplate = computed(() => [...selectedRowKeys.value])

const {
  browser,
  selectedSourceKey,
  selectedSourceKind,
  selectedExternalKind,
  isExternalSource,
  isSeratoSource,
  isTraktorSource,
  isDesktopSource,
  selectedSourceName,
  selectedPlaylistId,
  selectedSourceRootPath,
  selectedLibraryType,
  selectedPlaylistNode,
  canEditUsbPlaylist: editableUsb,
  currentPlaybackListKey,
  selectedSourceCacheKey,
  treeNodes
} = usePioneerPaneSource(pioneerSongsAreaState)
const partial = ref(false)
const canEditUsbPlaylist = computed(() => editableUsb.value && !partial.value && !savedFilter.value)
watch(
  currentPlaybackListKey,
  () => {
    partial.value = false
  },
  { flush: 'sync' }
)
const savedUsbSource = computed(() =>
  savedFilter.value?.sourceLibrary === 'PioneerUsb'
    ? getUsbSavedFilterSource(browser.value)
    : undefined
)

const historySelected = computed(() => selectedPlaylistNode.value?.isHistory === true)
const historySort = ref<{ key: string; order: 'asc' | 'desc' }>({ key: 'index', order: 'asc' })
watch(
  currentPlaybackListKey,
  () => {
    historySort.value = { key: 'index', order: 'asc' }
  },
  { flush: 'sync' }
)
const displayColumnData = computed(() =>
  historySelected.value
    ? columnData.value.map((col) => ({
        ...col,
        order: col.key === historySort.value.key ? historySort.value.order : undefined
      }))
    : columnData.value
)
const visibleColumns = computed(() => displayColumnData.value.filter((item) => item.show))
const { rowsVisibleColumns, handleColumnDragPreview } = useColumnDragPreview(visibleColumns)
const totalWidth = computed(() =>
  visibleColumns.value.reduce((sum, col) => sum + Number(col.width || 0), 0)
)
const playingRowLookup = computed(() =>
  createSongRowPlaybackLookup(visibleSongs.value, (song) => song.mixtapeItemId || song.filePath)
)
const playingSongFilePathForRows = computed(
  () => playingRowLookup.value(runtime.playingData.playingSong)[0]
)
const playingSongFilePathsForRows = computed(() => [
  ...new Set([
    ...playingRowLookup.value(runtime.playingData.playingSong),
    ...playingRowLookup.value(runtime.horizontalBrowseDecks.topSong),
    ...playingRowLookup.value(runtime.horizontalBrowseDecks.bottomSong)
  ])
])
const harmonicReferenceKeyForRows = computed(() => {
  if (runtime.mainWindowBrowseMode === 'browser') return ''
  if (runtime.mainWindowBrowseMode === 'edit') {
    return String(runtime.horizontalBrowseDecks.topSong?.key || '').trim()
  }
  const leaderDeck = runtime.horizontalBrowseDecks.leaderDeck
  if (leaderDeck === 'top') {
    return String(runtime.horizontalBrowseDecks.topSong?.key || '').trim()
  }
  if (leaderDeck === 'bottom') {
    return String(runtime.horizontalBrowseDecks.bottomSong?.key || '').trim()
  }
  return ''
})
const getOriginPath = (song: ISongInfo) => {
  const driveLabel = selectedSourceName.value || 'Pioneer USB'
  const playlistLabel = savedFilter.value
    ? song.originalPlaylistPath
    : getPlaylistNodeDisplayName(selectedPlaylistNode.value)
  return playlistLabel ? `${driveLabel} / ${playlistLabel}` : driveLabel
}

const emitPioneerSongsAreaLog = (_event: string, _payload?: Record<string, unknown>) => {}

const {
  toSongInfo,
  applyFiltersAndSorting,
  applyFiltersAndSortingMerged,
  buildSongSnapshot,
  normalizePath,
  resolveSelectedTracks,
  resolveSelectedTracksByKeys,
  resolveTrackKey
} = usePioneerSongsProjection({
  originalTracks,
  visibleSongs,
  columnData: displayColumnData,
  savedFilterColumns,
  savedFilterQuery: savedFilter,
  getSavedPlaylistPath: (id) => savedView.getPlaylistPath(id),
  setSavedFilterCount: (count) => {
    if (pioneerSongsAreaState.totalSongCount !== count) pioneerSongsAreaState.totalSongCount = count
  },
  selectedRowKeys,
  selectedSourceRootPath,
  selectedSourceName,
  selectedSourceKind,
  selectedExternalKind,
  isExternalSource,
  getSearchQuery: () => pioneerSongsAreaState.searchQuery,
  getCompatibleKey: () =>
    pioneerSongsAreaState.compatibleKeyOnly && runtime.mainWindowBrowseMode !== 'browser'
      ? harmonicReferenceKey.value
      : null,
  getKeyDisplayStyle: () => runtime.setting.keyDisplayStyle || '',
  getCurrentPlaybackListKey: () => currentPlaybackListKey.value,
  selectedLibraryType,
  getPlayingSongListUUID: () => runtime.playingData.playingSongListUUID,
  setPlayingSongListData: (songs) => {
    runtime.playingData.playingSongListData = songs
  },
  emitPioneerSongsAreaLog
})

const savedView = useDjSavedFilter({
  query: savedFilter,
  sourceKey: selectedSourceKey,
  rootPath: selectedSourceRootPath,
  cacheKey: selectedSourceCacheKey,
  externalKind: selectedExternalKind,
  usb: savedUsbSource,
  treeNodes,
  applyUsbTree: (tree) => {
    if (JSON.stringify(tree) !== JSON.stringify(treeNodes.value)) browser.value.treeNodes = tree
    const navigator = runtime.pioneerDeviceLibrary
    if (
      navigator.selectedSourceKey === selectedSourceKey.value &&
      navigator.selectedLibraryType === selectedLibraryType.value &&
      JSON.stringify(tree) !== JSON.stringify(navigator.treeNodes)
    )
      navigator.treeNodes = tree
  },
  originalTracks,
  visibleSongs,
  selectedKeys: selectedRowKeys,
  loading,
  project: applyFiltersAndSortingMerged
})

const { scrollToIndex } = useAutoScrollToCurrent({
  runtime,
  songsAreaState: pioneerSongsAreaState,
  songsAreaRef
})
const {
  flashRowKey: locateFlashRowKey,
  flashRowToken: locateFlashRowToken,
  triggerFlash: triggerLocateFlash
} = useSongLocateFlash()

const handleFocusSongRequest = async (payload?: FocusSongPayload) => {
  if (payload?.pane !== props.pane && payload?.pane !== 'pioneer') return
  if (payload?.pane === 'pioneer' && !isActivePane.value) return
  const targetListUUID = String(payload.songListUUID || '').trim()
  if (targetListUUID && targetListUUID !== currentPlaybackListKey.value) return
  const targetPath = normalizePath(String(payload.filePath || ''))
  if (!targetPath) return
  const targetIndex = visibleSongs.value.findIndex(
    (song) =>
      normalizePath(song.filePath) === targetPath &&
      (!payload.rowKey || resolveTrackKey(song) === payload.rowKey)
  )
  if (targetIndex < 0) return
  const targetSong = visibleSongs.value[targetIndex]
  const rowKey = resolveTrackKey(targetSong)
  selectedRowKeys.value = [rowKey]
  await nextTick()
  scrollToIndex(targetIndex)
  triggerLocateFlash(rowKey)
}

emitter.on('songsArea/focus-song', handleFocusSongRequest)

const { placeholderText } = usePioneerSongsPlaceholder({
  loading,
  isDesktopSource,
  isExternalSource,
  isSeratoSource,
  isTraktorSource,
  selectedPlaylistId,
  originalTracks,
  visibleSongs,
  columnData,
  emitPioneerSongsAreaLog
})

const canRemoveTracksFromDesktopPlaylist = computed(
  () =>
    !savedFilter.value &&
    (isDesktopSource.value || isExternalSource.value) &&
    !selectedPlaylistNode.value?.readOnly &&
    Boolean(selectedPlaylistNode.value) &&
    (!isExternalSource.value || Boolean(selectedPlaylistNode.value?.externalId)) &&
    !selectedPlaylistNode.value?.isFolder &&
    !selectedPlaylistNode.value?.isAllTracks &&
    !selectedPlaylistNode.value?.isSmartPlaylist
)
const {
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
} = usePioneerColumnControls({
  runtime,
  pioneerSongsAreaState,
  columnData,
  persistColumnData,
  historySelected,
  historySort,
  selectedRowKeys,
  applyFiltersAndSorting,
  resolveTrackKey
})
const canReorderDesktopTracks = computed(
  () =>
    (canRemoveTracksFromDesktopPlaylist.value || canEditUsbPlaylist.value) &&
    !loading.value &&
    !playlistMutationPending.value &&
    !hasActiveTrackFilters.value &&
    (!sortedTrackColumn.value ||
      (sortedTrackColumn.value.key === 'index' && sortedTrackColumn.value.order === 'asc'))
)
const canRenumberDesktopTracks = computed(
  () =>
    (canRemoveTracksFromDesktopPlaylist.value || canEditUsbPlaylist.value) &&
    !loading.value &&
    !playlistMutationPending.value &&
    visibleSongs.value.length > 1 &&
    Boolean(sortedTrackColumn.value) &&
    sortedTrackColumn.value?.key !== 'index' &&
    (!canEditUsbPlaylist.value || !hasActiveTrackFilters.value)
)

const showFileMissingHint = async (missingTracks: ISongInfo[]) => {
  const paths = missingTracks.map((item) => item.filePath).filter(Boolean)
  const content = [
    t('pioneer.fileMissingHintDetail', { count: missingTracks.length }),
    t('pioneer.fileMissingHintAction'),
    paths.length ? t('pioneer.fileMissingPathListTitle') : t('pioneer.fileMissingPathUnavailable'),
    ...paths.slice(0, 10),
    ...(paths.length > 10 ? [t('pioneer.fileMissingPathMore', { count: paths.length - 10 })] : [])
  ]
  await confirm({
    title: t('pioneer.fileMissingHint'),
    content,
    confirmShow: false,
    innerWidth: 620,
    innerHeight: 0,
    textAlign: 'left',
    canCopyText: paths.length > 0
  })
}

const resolveExistingOperationTracks = async (selection: ISongInfo[]) => {
  const usb = savedUsbSource.value
  const listKey = currentPlaybackListKey.value
  const tracks = usb
    ? await readSavedUsbTrackRuntime(
        selectedSourceRootPath.value,
        usb,
        selection,
        originalTracks.value
      ).catch(() => null)
    : selection
  if (!tracks || listKey !== currentPlaybackListKey.value) {
    if (usb) void savedView.refresh()
    const unavailable = selection.map((song) => ({ ...song, fileMissing: true }))
    return { updatedTracks: unavailable, missingTracks: unavailable, existingTracks: [] }
  }
  const missingPathSet = new Set(
    tracks.filter((item) => item.fileMissing || !item.filePath).map((item) => item.filePath)
  )
  const pathsToCheck = Array.from(
    new Set(
      tracks.filter((item) => !item.fileMissing && item.filePath).map((item) => item.filePath)
    )
  )

  if (pathsToCheck.length) {
    const existenceMap = (await window.electron.ipcRenderer.invoke(
      'check-paths-exist',
      pathsToCheck
    )) as Record<string, boolean>
    for (const filePath of pathsToCheck) {
      if (existenceMap[filePath] === false) {
        missingPathSet.add(filePath)
      }
    }
  }

  if (listKey === currentPlaybackListKey.value && missingPathSet.size > 0) {
    originalTracks.value = originalTracks.value.map((track) =>
      missingPathSet.has(track.filePath) ? { ...track, fileMissing: true } : track
    )
    applyFiltersAndSorting('fileMissing-changed')
  }

  const updatedTracks = tracks.map((track) =>
    missingPathSet.has(track.filePath) ? { ...track, fileMissing: true } : track
  )
  const missingTracks = updatedTracks.filter((track) => track.fileMissing || !track.filePath)
  const existingTracks = updatedTracks.filter((track) => !track.fileMissing && track.filePath)

  return {
    updatedTracks,
    missingTracks,
    existingTracks
  }
}

const {
  selectSongListDialogVisible,
  selectSongListDialogTargetLibraryName,
  openCopyTargetDialog,
  handleSelectSongListDialogConfirm,
  handleSelectSongListDialogCancel
} = usePioneerTrackCopyDialog({
  resolveTrackKey,
  resolveSelectedTracksByKeys,
  resolveSelectedTracks,
  resolveExistingOperationTracks,
  showFileMissingHint,
  normalizePath,
  buildSongSnapshot,
  getOriginPath
})

watch(columnData, () => persistColumnData(), { deep: true })
watch(
  [
    () => pioneerSongsAreaState.searchQuery,
    () => pioneerSongsAreaState.compatibleKeyOnly,
    harmonicReferenceKey,
    () => savedFilter.value?.filters
  ],
  ([query, compatibleKey], [prevQuery, prevCompatibleKey]) => {
    void applyFiltersAndSorting('search-or-compatible-key-changed')
    if (query !== prevQuery || compatibleKey !== prevCompatibleKey) {
      pioneerSongsAreaState.scrollTop = 0
      const viewport =
        viewportElement.value || songsAreaRef.value?.osInstance()?.elements().viewport
      if (viewport) viewport.scrollTop = 0
    }
  }
)
watch(originalTracks, (tracks) => {
  if (!savedFilter.value && pioneerSongsAreaState.totalSongCount !== tracks.length) {
    pioneerSongsAreaState.totalSongCount = tracks.length
  }
})

const isCurrentPlaylistLoadTarget = (sourceCacheKey: string, playlistId: number) =>
  !disposed &&
  !savedFilter.value &&
  Boolean(pioneerSongsAreaState.djPlaylist) &&
  selectedSourceCacheKey.value === sourceCacheKey &&
  selectedPlaylistId.value === playlistId

const {
  loadPlaylistTracks,
  refreshPlaylistTracks,
  refreshFrkbAnalysisRows,
  resetPlaylistLoadIdentity
} = usePioneerPlaylistTracks({
  partial,
  selectedSourceCacheKey,
  currentPlaybackListKey,
  selectedPlaylistId,
  selectedSourceKind,
  selectedExternalKind,
  selectedSourceRootPath,
  selectedLibraryType,
  originalTracks,
  visibleSongs,
  loading,
  selectedRowKeys,
  applyFiltersAndSorting,
  applyFiltersAndSortingMerged,
  isCurrentPlaylistLoadTarget,
  emitPioneerSongsAreaLog
})
usePioneerFrkbAnalysisRefresh({
  enabled: computed(() => !isExternalSource.value && !isDesktopSource.value),
  originalTracks,
  savedFilterActive: computed(() => Boolean(savedFilter.value)),
  refreshRows: refreshFrkbAnalysisRows,
  refreshSavedView: () => void savedView.refresh({ force: true })
})

const desktopActionOriginToken = `dj-pane-${props.pane}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
usePioneerDjPlaylistRefresh({
  originToken: desktopActionOriginToken,
  isDesktopSource,
  isExternalSource,
  savedUsbSource,
  selectedSourceKey,
  selectedExternalKind,
  selectedPlaylistId,
  selectedPlaylistNode,
  savedFilter,
  refreshSavedView: () => void savedView.refresh({ force: true }),
  loadPlaylistTracks: () => void loadPlaylistTracks()
})

const {
  playlistMutationPending: desktopPlaylistMutationPending,
  removeTracksFromDesktopPlaylist,
  reorderTracksInDesktopPlaylist,
  renumberTracksInDesktopPlaylist
} = usePioneerDesktopPlaylistActions({
  runtime,
  selectedPlaylistId,
  selectedExternalKind,
  selectedSourceKey,
  selectedSourceRootPath,
  selectedSourceCacheKey,
  currentPlaybackListKey,
  selectedTreeNodes: treeNodes,
  visibleSongs,
  originToken: desktopActionOriginToken,
  refreshPlaylistTracks
})

const {
  usbWriting,
  removeUsbTracks,
  deleteUsbTracks,
  deleteUsbPlaylist,
  saveUsbOrder,
  applyAutoOrder,
  reorderUsbTracks
} = usePioneerUsbPlaylistActions({
  runtime,
  usbUuid: computed(() => browser.value.usbUuid || undefined),
  enabled: canEditUsbPlaylist,
  originalTracks,
  selectedRowKeys,
  selectedPlaylistId,
  selectedSourceRootPath,
  selectedLibraryType,
  selectedSourceCacheKey,
  selectedPlaylistNode,
  onTreeUpdated: (nodes, selectedId) => {
    browser.value.treeNodes = nodes
    if (!selectedId) runtime.clearSongsAreaPaneState(props.pane)
  },
  refreshPlaylistTracks
})
const playlistMutationPending = computed(
  () =>
    desktopPlaylistMutationPending.value ||
    usbWriting.value ||
    savedView.usbOffline.value ||
    (savedFilter.value && savedView.changingScope.value) ||
    false
)

const { handleSongContextMenu } = usePioneerSongContextMenu({
  runtime,
  selectedRowKeys,
  playlistMutationPending,
  canRemoveTracksFromDesktopPlaylist,
  canEditUsbPlaylist,
  selectedSourceCacheKey,
  removeUsbTracks,
  deleteUsbTracks,
  currentPlaybackListKey,
  cancelPendingRepeatSingleClickDeselect,
  resolveSelectedTracks,
  resolveExistingOperationTracks,
  showFileMissingHint,
  openCopyTargetDialog,
  removeTracksFromDesktopPlaylist,
  readOnlyHistory: computed(
    () => selectedPlaylistNode.value?.isPlayHistory === true && !selectedPlaylistNode.value.isFolder
  )
})

watch(
  () =>
    [
      selectedSourceCacheKey.value,
      selectedSourceRootPath.value,
      selectedPlaylistId.value,
      savedFilter.value?.id
    ] as const,
  () => {
    emitPioneerSongsAreaLog('source-or-playlist-changed')
    try {
      emitter.emit('waveform-preview:stop', { reason: 'switch' })
    } catch {}
    if (savedFilter.value) resetPlaylistLoadIdentity()
    else void loadPlaylistTracks()
  },
  { immediate: true }
)

watch(
  () =>
    [
      selectedSourceCacheKey.value,
      selectedPlaylistId.value,
      Array.isArray(treeNodes.value) ? treeNodes.value.length : 0
    ] as const,
  ([sourceCacheKey, playlistId, treeNodeCount]) => {
    if (!sourceCacheKey || savedFilter.value || getPioneerHistoryId(playlistId) !== null) return
    if (playlistId <= 0 && treeNodeCount <= 0) return
    rememberRekordboxSourceSelectedPlaylist(sourceCacheKey, playlistId)
  },
  { immediate: true }
)

watch(
  () => runtime.setting.keyDisplayStyle,
  () => {
    applyFiltersAndSorting('key-display-style-changed')
  }
)

const handleSongClick = (event: MouseEvent, song: ISongInfo) => {
  if (playlistMutationPending.value) return
  songClick(event, song)
}

const handlePreviewMoveRequest = (
  payload?: Record<string, unknown> & { song?: ISongInfo | null }
) => {
  if (String(payload?.sourceLibraryName || '').trim() !== 'PioneerDeviceLibrary') return
  if (payload?.sourcePane !== props.pane) return
  if (String(payload?.sourceSongListUUID || '').trim() !== currentPlaybackListKey.value) return
  const targetLibraryName = payload?.targetLibraryName as PioneerTransferTarget | undefined
  const song = payload?.song
  if (!song?.filePath || !targetLibraryName) return
  const rowKey = song.mixtapeItemId || song.filePath
  if (!rowKey) return
  const exists = visibleSongs.value.some((item) => (item.mixtapeItemId || item.filePath) === rowKey)
  if (!exists) return
  selectedRowKeys.value = [rowKey]
  openCopyTargetDialog(targetLibraryName)
}
emitter.on('preview-transfer:open-dialog', handlePreviewMoveRequest)
const handleUsbDeletePlaylistRequest = (payload: unknown) => {
  const panes = runtime.songsAreaPanels.splitEnabled
    ? [runtime.songsArea, runtime.songsAreaPanels.panes.left, runtime.songsAreaPanels.panes.right]
    : [runtime.songsAreaPanels.panes.single]
  const owner = panes.find((state) => state.songListUUID === currentPlaybackListKey.value)
  if (owner !== pioneerSongsAreaState) return
  if (
    !canEditUsbPlaylist.value ||
    !matchesPioneerUsbPlaylistDeleteRequest(
      payload,
      {
        sourceKind: selectedSourceKind.value,
        sourceKey: selectedSourceKey.value,
        rootPath: selectedSourceRootPath.value,
        libraryType: selectedLibraryType.value,
        external: isExternalSource.value
      },
      selectedPlaylistId.value
    )
  )
    return
  void deleteUsbPlaylist()
}
emitter.on('pioneerUsb/open-delete-playlist', handleUsbDeletePlaylistRequest)

// 播放器标记文件缺失时，同步更新原始数据使 UI 立即变色
const handleSongFileMissing = (payload: { listUUID?: string; filePath?: string }) => {
  if (!payload?.filePath) return
  if (currentPlaybackListKey.value && payload.listUUID === currentPlaybackListKey.value) {
    const missingPath = payload.filePath
    originalTracks.value = originalTracks.value.map((track) =>
      sameRendererFilePath(track.filePath, missingPath) ? { ...track, fileMissing: true } : track
    )
    return applyFiltersAndSorting('fileMissing-changed')
  }
}
emitter.on('songFileMissing', handleSongFileMissing)

const handleSongFileRestored = (payload: { listUUID?: string; filePath?: string }) => {
  if (!payload?.filePath) return
  if (currentPlaybackListKey.value && payload.listUUID === currentPlaybackListKey.value) {
    const restoredPath = payload.filePath
    originalTracks.value = originalTracks.value.map((track) =>
      sameRendererFilePath(track.filePath, restoredPath) ? { ...track, fileMissing: false } : track
    )
    return applyFiltersAndSorting('fileRestored-changed')
  }
}
emitter.on('songFileRestored', handleSongFileRestored)

const handlePlaylistReorder = async (payload: { sourceItemIds: string[]; targetIndex: number }) => {
  if (canEditUsbPlaylist.value) {
    if (canReorderDesktopTracks.value)
      await reorderUsbTracks(payload.sourceItemIds, payload.targetIndex, visibleSongs.value)
    return
  }
  await reorderTracksInDesktopPlaylist(
    payload.sourceItemIds,
    payload.targetIndex,
    canReorderDesktopTracks.value
  )
}

const handleRenumberTracksByVisibleOrder = async () => {
  if (canEditUsbPlaylist.value) {
    if (canRenumberDesktopTracks.value) await saveUsbOrder(visibleSongs.value)
    return
  }
  await renumberTracksInDesktopPlaylist(visibleSongs.value, canRenumberDesktopTracks.value)
}

const playHistoryReadOnly = computed(
  () => selectedPlaylistNode.value?.isPlayHistory === true && !selectedPlaylistNode.value.isFolder
)
const { handleSongDragStart, handleSongDragEnd } = usePioneerSongDrag({
  selectedRowKeys,
  visibleSongs,
  currentPlaybackListKey,
  resolveSelectedTracks,
  allowDrag: computed(() => !playHistoryReadOnly.value && !savedView.usbOffline.value),
  cartOnly: computed(() => Boolean(savedFilter.value))
})

const handleSongDblClick = async (song: ISongInfo, event?: MouseEvent) => {
  cancelPendingRepeatSingleClickDeselect()
  cancelPendingShiftSelect()
  if (playlistMutationPending.value) return
  const listUUID = currentPlaybackListKey.value
  const mode = runtime.mainWindowBrowseMode
  if (!listUUID) return
  const selection = beginSongListSelection(mode, event?.shiftKey)
  const isCurrent = () =>
    !disposed &&
    selection.isCurrent() &&
    mode === runtime.mainWindowBrowseMode &&
    listUUID === currentPlaybackListKey.value
  try {
    const usb = savedUsbSource.value
    const resolved = await resolveDjPlaybackSong(
      song,
      usb
        ? { rootPath: selectedSourceRootPath.value, source: usb, tracks: originalTracks.value }
        : undefined
    )
    if (!isCurrent()) return
    if (Boolean(song.fileMissing) !== resolved.fileMissing && song.filePath) {
      const update = resolved.fileMissing ? handleSongFileMissing : handleSongFileRestored
      await update({ listUUID, filePath: song.filePath })
      if (!isCurrent()) return
    }
    song = resolved
  } catch (error) {
    if (isCurrent()) {
      await confirm({
        title: t('common.error'),
        content: [error instanceof Error ? error.message : String(error)],
        confirmShow: false
      })
    }
    return
  }
  if (song.fileMissing) {
    const songName = String(song.title || song.fileName || '').trim()
    const content = [
      t('pioneer.fileMissingSingleDetail'),
      ...(songName ? [t('pioneer.fileMissingTrackName', { name: songName })] : []),
      song.filePath
        ? t('pioneer.fileMissingPathListTitle')
        : t('pioneer.fileMissingPathUnavailable'),
      ...(song.filePath ? [song.filePath] : []),
      t('pioneer.fileMissingSingleAction')
    ]
    await confirm({
      title: t('pioneer.fileMissingHint'),
      content,
      confirmShow: false,
      innerWidth: 620,
      innerHeight: 0,
      textAlign: 'left',
      canCopyText: Boolean(song.filePath)
    })
    return
  }
  if (playlistMutationPending.value) return
  try {
    emitter.emit('waveform-preview:stop', { reason: 'switch' })
  } catch {}
  runtime.activeMenuUUID = ''
  selectedRowKeys.value = []

  const normalizedSong = { ...song }
  if (selection.target !== 'browser') {
    const deck = selection.target
    beginHorizontalBrowseDeckInteraction(deck, String(normalizedSong.filePath || '').trim())
    sendHorizontalBrowseInteractionTrace('song-dblclick', {
      source: 'pioneerSongsArea',
      deck,
      filePath: String(normalizedSong.filePath || '').trim()
    })
    emitter.emit('horizontalBrowse/load-song', {
      deck,
      sourceSongListUUID: listUUID,
      sourceSongListData: [...visibleSongs.value],
      song: normalizedSong
    })
    return
  }
  selectBrowserSong(runtime, listUUID, [...visibleSongs.value], normalizedSong)
}

onUnmounted(() => {
  disposed = true
  cancelPendingRepeatSingleClickDeselect()
  emitter.off('songsArea/focus-song', handleFocusSongRequest)
  emitter.off('preview-transfer:open-dialog', handlePreviewMoveRequest)
  emitter.off('pioneerUsb/open-delete-playlist', handleUsbDeletePlaylistRequest)
  emitter.off('songFileMissing', handleSongFileMissing)
  emitter.off('songFileRestored', handleSongFileRestored)
})
</script>

<template>
  <div class="songsAreaShell">
    <UsbPlaylistTools
      v-if="
        editableUsb &&
        !savedFilter &&
        !partial &&
        browser.usbUuid &&
        selectedPlaylistId > 0 &&
        (selectedLibraryType === 'deviceLibrary' || selectedLibraryType === 'oneLibrary')
      "
      :source="{
        rootPath: selectedSourceRootPath,
        usbUuid: browser.usbUuid,
        playlistId: selectedPlaylistId,
        libraryType: selectedLibraryType
      }"
      :name="selectedPlaylistNode?.name || ''"
      :uuid="currentPlaybackListKey"
      :pane="props.pane"
      :rows="originalTracks"
      :project="toSongInfo"
      :apply="applyAutoOrder"
      :refresh="refreshPlaylistTracks"
      :disabled="loading || playlistMutationPending || hasActiveTrackFilters"
    />
    <div v-if="partial" role="status" class="usb-warning">{{ t('playlist.usbPartial') }}</div>
    <div
      v-if="savedFilter ? loading : placeholderText && (loading || !originalTracks.length)"
      class="songsAreaPlaceholder"
      role="status"
      :inert="desktopPlaylistMutationPending"
    >
      <span v-if="loading" class="songsAreaLoadingSpinner" aria-hidden="true"></span>
      <span>{{ placeholderText }}</span>
    </div>
    <SongListViewport
      v-else
      ref="songsAreaRef"
      :inert="desktopPlaylistMutationPending"
      style="flex: 1; min-height: 0; width: 100%; position: relative"
      @viewport="bindViewportElement"
      @click="handleOverlayClick"
    >
      <SongListHeader
        :columns="displayColumnData"
        :t="t"
        :ascending-order="ascendingOrder"
        :descending-order="descendingOrder"
        :total-width="totalWidth"
        :show-index-action="canRenumberDesktopTracks"
        :index-action-title="t('rekordboxDesktop.renumberPlaylistTracksAction')"
        :index-action-disabled="playlistMutationPending || loading"
        @update:columns="handleColumnsUpdate"
        @columns-preview="handleColumnDragPreview"
        @column-click="handleColumnClick"
        @header-contextmenu="contextmenuEvent"
        @index-action-click="handleRenumberTracksByVisibleOrder"
      />

      <SongListRows
        v-if="visibleSongs.length > 0"
        :songs="visibleSongs"
        :search-query="pioneerSongsAreaState.searchQuery"
        :visible-columns="rowsVisibleColumns"
        :selected-song-file-paths="selectedRowKeysForTemplate"
        :playing-song-file-path="playingSongFilePathForRows"
        :playing-song-file-paths="playingSongFilePathsForRows"
        :flash-row-key="locateFlashRowKey"
        :flash-row-token="locateFlashRowToken"
        :harmonic-reference-key="harmonicReferenceKeyForRows"
        :total-width="totalWidth"
        source-library-name="PioneerDeviceLibrary"
        :source-pane-key="props.pane"
        :source-song-list-u-u-i-d="
          currentPlaybackListKey ||
          `${selectedExternalKind || selectedSourceKind || 'usb'}:${selectedPlaylistId}`
        "
        :scroll-host-element="viewportElement || songsAreaRef?.osInstance()?.elements().viewport"
        :external-scroll-top="externalScrollTop"
        :external-viewport-height="externalViewportHeight"
        :external-waveform-root-path="selectedSourceRootPath"
        :read-only="true"
        :allow-context-menu-when-read-only="true"
        :allow-dblclick-when-read-only="!savedView.usbOffline.value"
        :allow-waveform-preview-when-read-only="!savedView.usbOffline.value"
        :allow-song-drag-when-read-only="!savedView.usbOffline.value"
        :disable-track-attribute-edit="savedView.usbOffline.value || playlistMutationPending"
        :internal-mouse-drag="canEditUsbPlaylist"
        :reorder-mode="canReorderDesktopTracks ? 'playlist' : 'none'"
        song-list-root-dir="library/PioneerDeviceLibrary"
        :enable-cover-thumbnails="true"
        @song-click="handleSongClick"
        @song-contextmenu="handleSongContextMenu"
        @song-dblclick="handleSongDblClick"
        @song-dragstart="handleSongDragStart"
        @song-dragend="handleSongDragEnd"
        @playlist-reorder="handlePlaylistReorder"
      />
    </SongListViewport>
    <SongListState
      v-if="
        !(savedFilter ? loading : placeholderText && (loading || !originalTracks.length)) &&
        !visibleSongs.length &&
        (!savedFilter || !savedView.notice.value)
      "
      :inert="desktopPlaylistMutationPending"
      :title="t('filters.noResults')"
      :hint="hasClearableTrackFilters ? t('filters.noResultsHint') : ''"
    >
      <template v-if="hasClearableTrackFilters" #actions>
        <button type="button" class="button button--compact" @click.stop="clearAllActiveFilters">
          {{ t('filters.clearAllFilters') }}
        </button>
      </template>
    </SongListState>
    <SongListState
      v-if="savedFilter && !loading && savedView.notice.value"
      :inert="desktopPlaylistMutationPending"
      :title="savedView.notice.value"
      :alert="savedView.loadError.value"
      :compact="visibleSongs.length > 0"
    >
      <template v-if="savedView.loadError.value" #actions>
        <button
          type="button"
          class="button button--compact"
          :disabled="savedView.refreshing.value"
          :aria-busy="savedView.refreshing.value"
          @click="savedView.refresh()"
        >
          {{ t('savedFilters.retry') }}
        </button>
      </template>
    </SongListState>
    <ColumnHeaderContextMenu
      v-model="colRightClickMenuShow"
      v-model:independent-settings="independentSettings"
      :target-event="triggeringColContextEvent"
      :columns="columnData"
      :settings-hint-key="independentSettingsHint"
      :reset-settings-label-key="
        savedFilter ? 'savedFilters.resetIndependentLayout' : 'tracks.resetIndependentListSettings'
      "
      @toggle-column-visibility="handleToggleColumnVisibility"
      @reset-to-shared-settings="resetToSharedSettings"
    />
    <RekordboxDesktopWritingOverlay v-if="desktopPlaylistMutationPending" />
    <Teleport to="body">
      <selectSongListDialog
        v-if="selectSongListDialogVisible"
        :library-name="selectSongListDialogTargetLibraryName"
        action-mode="copy"
        @confirm="handleSelectSongListDialogConfirm"
        @cancel="handleSelectSongListDialogCancel"
      />
    </Teleport>
  </div>
</template>

<style scoped lang="scss" src="./pioneerSongsArea/pane.scss"></style>
