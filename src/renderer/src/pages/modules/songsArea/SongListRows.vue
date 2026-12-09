<script setup lang="ts">
import type { SongCoverProvider } from '@renderer/utils/icloudCovers'
import { rendererFilePathKey } from '@renderer/utils/filePathComparison'

import { watch, PropType, computed, onUnmounted, ref as vRef, toRef } from 'vue'
import type { ISongInfo, ISongsAreaColumn } from '../../../../../types/globals'
import type { SongsAreaPaneKey } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import { useSongTagColumn } from './SongListRows/useSongTagColumn'
import { showTagPanel } from '@renderer/composables/playerTags'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useVirtualRows } from './SongListRows/useVirtualRows'
import { useSongRowEvents } from './SongListRows/useSongRowEvents'
import { useCoverThumbnails } from './SongListRows/useCoverThumbnails'
import { useRowAnalysisViewport } from './SongListRows/useRowAnalysisViewport'
import { useSongColumnReorderAnimation } from './SongListRows/useSongColumnReorderAnimation'
import { useKeyAnalysisProgress } from './composables/useKeyAnalysisProgress'
import { useCoverPreview } from './SongListRows/useCoverPreview'
import { useSongRowHoverInteractions } from './SongListRows/useSongRowHoverInteractions'
import { useSongRowIdentity } from './SongListRows/useSongRowIdentity'
import { useSongRowDisplay } from './SongListRows/useSongRowDisplay'
import { useSongRowRefs } from './SongListRows/useSongRowRefs'
import { useWaveformPreview } from './SongListRows/useWaveformPreview'
import CoverPreviewOverlay from './SongListRows/CoverPreviewOverlay.vue'
import CoverThumbnailImage from './SongListRows/CoverThumbnailImage.vue'
import CuratedArtistCellContent from './SongListRows/CuratedArtistCellContent.vue'
import GridReviewNotice from './SongListRows/GridReviewNotice.vue'
import { isAnalysisLocked, analysisFilePath } from '@renderer/utils/analysisLockState'
import ContextMenuIcon from '@renderer/components/ContextMenuIcon.vue'
import BeatGridQualityBadge from './SongListRows/BeatGridQualityBadge.vue'
import { hasBeatGridQualityBadge as hasBeatGridQualityBadgeForCell } from '@renderer/utils/beatGridQualityDisplay'
import PlaylistSearchText from './SongListRows/PlaylistSearchText.vue'
import RowAnalysisBar from './SongListRows/RowAnalysisBar.vue'
import WaveformPreviewCell from './SongListRows/WaveformPreviewCell.vue'
import { createTouchLongPressDrag } from '@renderer/utils/touchLongPressDrag'
import { createInternalMouseDrag } from '@renderer/utils/internalMouseDrag'
import { extractFileBaseName } from '@renderer/utils/floatingDragGhost'
import { resolveStickyHeaderHeight } from '@renderer/utils/dragAutoScroll'
import { getBottomDropPad } from './SongListRows/dropPadGeometry'
import { useRowGhostDrag } from './SongListRows/useRowGhostDrag'
import { getNeteaseDownloadStatus } from '@renderer/utils/neteaseDownloadStatus'
import { isQqPendingPath } from '@shared/qqMusic'
import { expandBlockMemberIds } from '@shared/setOrderBlocks'
import { useSongCartRowInsert } from './SongListRows/useSongCartRowInsert'
import QqMusicDownloadStatus from '../QqMusicDownloadStatus.vue'

const gridReviewNotice = vRef<InstanceType<typeof GridReviewNotice>>()
const props = defineProps({
  importMarks: { type: Object as PropType<ReadonlySet<string> | null>, default: null },
  coverProvider: { type: Object as PropType<SongCoverProvider>, default: undefined },
  searchQuery: {
    type: String,
    default: ''
  },
  songs: {
    type: Array as PropType<ISongInfo[]>,
    required: true
  },
  visibleColumns: {
    type: Array as PropType<ISongsAreaColumn[]>,
    required: true
  },
  selectedSongFilePaths: {
    type: Array as PropType<string[]>,
    required: true
  },
  playingSongFilePath: {
    type: String as PropType<string | undefined>,
    default: undefined
  },
  playingSongFilePaths: {
    type: Array as PropType<string[]>,
    default: () => []
  },
  flashRowKey: {
    type: String,
    default: ''
  },
  flashRowToken: {
    type: Number,
    default: 0
  },
  totalWidth: {
    type: Number,
    required: true
  },
  sourceLibraryName: {
    type: String,
    required: true
  },
  sourceSongListUUID: {
    type: String,
    required: true
  },
  sourcePaneKey: {
    type: String as PropType<SongsAreaPaneKey | ''>,
    default: ''
  },
  scrollHostElement: {
    type: Object as PropType<HTMLElement | null | undefined>,
    default: undefined
  },
  externalScrollTop: {
    type: Number as PropType<number | undefined>,
    default: undefined
  },
  externalViewportHeight: {
    type: Number as PropType<number | undefined>,
    default: undefined
  },
  songListRootDir: {
    type: String as PropType<string | undefined>,
    default: undefined
  },
  externalWaveformRootPath: {
    type: String as PropType<string | undefined>,
    default: undefined
  },
  readOnly: {
    type: Boolean,
    default: false
  },
  enableCoverThumbnails: {
    type: Boolean,
    default: true
  },
  analysisCompleteFilePaths: {
    type: Array as PropType<string[]>,
    default: () => []
  },
  allowSongDragWhenReadOnly: { type: Boolean, default: false },
  internalMouseDrag: { type: Boolean, default: false },
  allowContextMenuWhenReadOnly: { type: Boolean, default: false },
  allowDblclickWhenReadOnly: { type: Boolean, default: false },
  allowWaveformPreviewWhenReadOnly: { type: Boolean, default: false },
  reorderMode: {
    type: String as PropType<'none' | 'mixtape' | 'playlist'>,
    default: 'none'
  },
  enableOrderBlocks: {
    type: Boolean,
    default: false
  },
  harmonicReferenceKey: {
    type: String as PropType<string | undefined>,
    default: ''
  }
})

type MixtapeDragPayload = {
  sourceSongListUUID?: string
  itemIds?: string[]
}

const emit = defineEmits<{
  (e: 'song-click', event: MouseEvent, song: ISongInfo): void
  (e: 'song-contextmenu', event: MouseEvent, song: ISongInfo): void
  (e: 'song-dblclick', song: ISongInfo, event: MouseEvent): void
  (e: 'song-dragstart', event: DragEvent, song: ISongInfo): void
  (e: 'song-dragend', event: DragEvent): void
  (e: 'mixtape-reorder', payload: { sourceItemIds: string[]; targetIndex: number }): void
  (e: 'playlist-reorder', payload: { sourceItemIds: string[]; targetIndex: number }): void
  (e: 'rows-rendered', count: number): void
  (e: 'visible-songs', songs: ISongInfo[]): void
}>()

const songsRef = toRef(props, 'songs')
const scrollHostElementRef = toRef(props, 'scrollHostElement')
const externalScrollTopRef = toRef(props, 'externalScrollTop')
const externalViewportHeightRef = toRef(props, 'externalViewportHeight')
const songListRootDirRef = toRef(props, 'songListRootDir')
const externalWaveformRootPathRef = toRef(props, 'externalWaveformRootPath')
const reorderModeRef = toRef(props, 'reorderMode')
const sourceSongListUUIDRef = toRef(props, 'sourceSongListUUID')
const sourcePaneKeyRef = toRef(props, 'sourcePaneKey')
const sourceLibraryNameRef = toRef(props, 'sourceLibraryName')
const enableCoverThumbnailsRef = toRef(props, 'enableCoverThumbnails')
const visibleColumnsRef = toRef(props, 'visibleColumns')
const runtime = useRuntimeStore()
const requiresRuntimeAnalysis = computed(() => runtime.analysisRuntime.available === true)
const playingSongRowKeySet = computed(
  () =>
    new Set(
      [
        ...(Array.isArray(props.playingSongFilePaths) ? props.playingSongFilePaths : []),
        props.playingSongFilePath
      ]
        .map((item) => String(item || '').trim())
        .filter(Boolean)
    )
)
const isMixtapeList = computed(() => props.reorderMode === 'mixtape')
const isInternalReorderEnabled = computed(
  () => props.reorderMode === 'mixtape' || props.reorderMode === 'playlist'
)
const canStartSongDrag = computed(
  () => !props.readOnly || isInternalReorderEnabled.value || props.allowSongDragWhenReadOnly
)
const canPreviewWaveform = computed(() => !props.readOnly || props.allowWaveformPreviewWhenReadOnly)
const { isPlaylistReorder, isPioneerLibraryContext, getRowKey, getCellKey, getIndexCellValue } =
  useSongRowIdentity({
    songListRootDir: songListRootDirRef,
    reorderMode: reorderModeRef
  })
const { cellRefMap, coverCellRefMap, setCellRef, setCoverCellRef } = useSongRowRefs()

const hoveredCellKey = vRef<string | null>(null)
const onlyWhenOverflowComputed = computed(() => true)
const DEFAULT_ROW_HEIGHT = 30
const draggingItemIds = vRef<string[]>([])
const draggingSourceListUUID = vRef('')
const touchSongDrag = createTouchLongPressDrag()
const mouseSongDrag = createInternalMouseDrag()
const topPadVisible = vRef(false)
const bottomPadVisible = vRef(false)
const topPadStyle = vRef<Record<string, string>>({})
const bottomPadStyle = vRef<Record<string, string>>({})
const updatePadStyle = (
  current: typeof topPadStyle,
  top: number,
  left: number,
  width: number,
  height: number
) => {
  const nextTop = `${top}px`
  const nextLeft = `${left}px`
  const nextWidth = `${width}px`
  const nextHeight = `${height}px`
  const previous = current.value
  if (
    previous.top === nextTop &&
    previous.left === nextLeft &&
    previous.width === nextWidth &&
    previous.height === nextHeight
  ) {
    return
  }
  current.value = {
    top: nextTop,
    left: nextLeft,
    width: nextWidth,
    height: nextHeight
  }
}
const resolveDragHost = () =>
  (viewportElement.value || scrollHostElementRef.value || rowsRoot.value) as HTMLElement | null
const resolveDropContainer = () => {
  const rows = rowsRoot.value
  if (!rows) return null
  const shell = rows.closest('.songs-area-shell') as HTMLElement | null
  return shell || rows
}

const updateDropPadRects = () => {
  const rows = rowsRoot.value
  const container = resolveDropContainer()
  if (!rows || !container) {
    topPadVisible.value = false
    bottomPadVisible.value = false
    return
  }
  const cRect = container.getBoundingClientRect()
  const rRect = rows.getBoundingClientRect()
  const host = resolveDragHost()
  const stickyHeaderH = host ? resolveStickyHeaderHeight(host) : 0
  const visibleRowsTop = Math.max(rRect.top, cRect.top + stickyHeaderH)
  const topHeight = Math.max(0, Math.min(visibleRowsTop, cRect.bottom) - cRect.top)
  if (topHeight > 0) {
    topPadVisible.value = true
    updatePadStyle(topPadStyle, cRect.top, cRect.left, cRect.width, topHeight)
  } else {
    topPadVisible.value = false
  }
  const { top: bottomStart, height: bottomHeight } = getBottomDropPad(cRect, rRect)
  if (bottomHeight > 0) {
    bottomPadVisible.value = true
    updatePadStyle(bottomPadStyle, bottomStart, cRect.left, cRect.width, bottomHeight)
  } else {
    bottomPadVisible.value = false
  }
}

const {
  getCellValue,
  getCellTitle,
  isCuratedArtistHit,
  getCuratedArtistBadgeText,
  getCuratedArtistBadgeTitle,
  isHarmonicKeyMatch
} = useSongRowDisplay({
  runtime,
  sourceLibraryName: () => props.sourceLibraryName,
  harmonicReferenceKey: () => props.harmonicReferenceKey || ''
})
const hasCuratedArtistBadge = (song: ISongInfo, colKey: string) =>
  colKey === 'artist' && getCuratedArtistBadgeText(song, colKey).length > 0
// 徽标自带气泡：和 curated artist 徽标一个做法，抑制单元格自己的溢出气泡，避免两个气泡叠在一起。
const hasBeatGridQualityBadge = (song: ISongInfo, colKey: string) =>
  hasBeatGridQualityBadgeForCell(song, colKey)

const {
  rowsRoot,
  hostElement,
  viewportElement,
  visibleSongsWithIndex,
  offsetTopPx,
  totalHeight,
  rowHeight,
  effectiveScrollTop,
  effectiveViewportHeight,
  startIndex,
  endIndex,
  actualStartIndex,
  actualEndIndex,
  visibleCount,
  scrollLeft
} = useVirtualRows({
  songs: songsRef,
  scrollHostElement: scrollHostElementRef,
  externalScrollTop: externalScrollTopRef,
  externalViewportHeight: externalViewportHeightRef
})

const tagLabels = useSongTagColumn(
  computed(() =>
    props.visibleColumns.some((col) => col.key === 'myTags')
      ? visibleSongsWithIndex.value.map((row) => row.song.filePath)
      : []
  ),
  () => runtime.libraryTree.uuid
)
function editRowTags(event: MouseEvent, song: ISongInfo) {
  if (shouldSuppressPointerAction(event)) return
  if (event.ctrlKey || event.metaKey || event.shiftKey) {
    emit('song-click', event, song)
    return
  }
  if (
    props.selectedSongFilePaths.length !== 1 ||
    !props.selectedSongFilePaths.includes(getRowKey(song))
  )
    emit('song-click', event, song)
  runtime.focusArea = 'songsArea'
  showTagPanel(true)
}

useSongColumnReorderAnimation(rowsRoot, toRef(props, 'visibleColumns'))

const headerHeight = computed(() => {
  const header = rowsRoot.value?.previousElementSibling as HTMLElement | null
  const measuredHeight = Number(header?.offsetHeight || 0)
  return measuredHeight > 0 ? measuredHeight : DEFAULT_ROW_HEIGHT
})

const availableRowsViewportHeight = computed(() => {
  const viewportHeight = Number(effectiveViewportHeight.value || 0)
  return Math.max(0, viewportHeight - headerHeight.value)
})

// 让位只是视觉位移，不撑高内容区：撑高会改变滚动范围，松手后 scrollTop 会被浏览器钳回而跳动。
const contentHeight = computed(() => Math.max(totalHeight.value, availableRowsViewportHeight.value))

const shouldSuppressPointerAction = (event?: MouseEvent) => {
  if (runtime.songDragSuppressClickUntilMs <= Date.now()) return false
  event?.stopPropagation()
  event?.preventDefault()
  return true
}

const { onRowsClick, onRowsContextmenu, onRowsDblclick } = useSongRowEvents({
  songs: songsRef,
  emitSongClick: (e, song) => emit('song-click', e, song),
  emitSongContextmenu: (e, song) => emit('song-contextmenu', e, song),
  emitSongDblclick: (song, event) => emit('song-dblclick', song, event),
  shouldSuppressPointerAction
})

const defaultCovers = useCoverThumbnails({
  songs: songsRef,
  visibleSongsWithIndex,
  startIndex,
  endIndex,
  actualStartIndex,
  actualEndIndex,
  visibleCount,
  songListRootDir: songListRootDirRef,
  sessionIdentity: computed(() => `${props.sourcePaneKey}:${props.sourceSongListUUID}`),
  platform: computed(() => runtime.setting?.platform),
  enabled: enableCoverThumbnailsRef
})

const getCoverUrl = (path: string) =>
  props.coverProvider ? props.coverProvider.getCoverUrl(path) : defaultCovers.getCoverUrl(path)
const fetchCoverUrl = (path: string) =>
  props.coverProvider ? props.coverProvider.fetchCoverUrl(path) : defaultCovers.fetchCoverUrl(path)
const onImgError = (path: string) =>
  props.coverProvider ? props.coverProvider.onImgError(path) : defaultCovers.onImgError(path)
watch(
  () => ({
    provider: props.coverProvider,
    songs: visibleSongsWithIndex.value
      .filter((item) => item.idx >= actualStartIndex.value && item.idx < actualEndIndex.value)
      .map((item) => item.song),
    enabled: props.visibleColumns.some((col) => col.key === 'cover' && col.show)
  }),
  ({ provider, songs, enabled }) => {
    provider?.setVisibleSongs(enabled ? songs : [])
    emit('visible-songs', songs)
  },
  { immediate: true }
)

const { listViewportWidth } = useRowAnalysisViewport({
  rowsRoot,
  viewportElement,
  scrollHostElement: scrollHostElementRef
})

const { getAnalysisProgress, getAnalysisDynamicGrid, isSongNeedsAnalysis, hasAnyAnalysisProgress } =
  useKeyAnalysisProgress({
    visibleSongsWithIndex,
    requiresRuntimeAnalysis,
    isAnalysisCompleteOverride: (filePath) => {
      if (sourceLibraryNameRef.value === 'RecordingLibrary') return true
      const normalized = rendererFilePathKey(String(filePath || ''))
      return props.analysisCompleteFilePaths.some(
        (item) => rendererFilePathKey(String(item || '')) === normalized
      )
    }
  })
const showAnalysisProgressBar = computed(
  () => sourceLibraryNameRef.value !== 'RecordingLibrary' && hasAnyAnalysisProgress.value
)

const {
  coverPreviewState,
  coverPreviewSize,
  previewedCoverUrl,
  onCoverMouseEnter,
  onCoverMouseLeave,
  handleCoverPreviewMouseMove,
  handleCoverPreviewWheel,
  closeCoverPreview
} = useCoverPreview({
  songs: songsRef,
  rowsRoot,
  hostElement,
  viewportElement,
  coverCellRefMap,
  rowHeight,
  defaultRowHeight: DEFAULT_ROW_HEIGHT,
  getCoverUrl,
  fetchCoverUrl,
  effectiveScrollTop,
  scrollLeft
})

const {
  setWaveformCanvasRef,
  getWaveformClickPercent,
  requestWaveformPreview,
  requestWaveformPreviewAtSeconds,
  stopWaveformPreview,
  isWaveformPreviewActive,
  getWaveformPreviewPlayheadStyle,
  getWaveformPlaceholderText,
  getWaveformPlaceholderTitle
} = useWaveformPreview({
  visibleSongsWithIndex,
  visibleColumns: visibleColumnsRef,
  sourceLibraryName: sourceLibraryNameRef,
  sourceSongListUUID: sourceSongListUUIDRef,
  sourcePaneKey: sourcePaneKeyRef,
  songListRootDir: songListRootDirRef,
  externalWaveformRootPath: externalWaveformRootPathRef,
  actualVisibleStartIndex: actualStartIndex,
  actualVisibleEndIndex: actualEndIndex,
  getAnalysisProgress,
  isSongNeedsAnalysis
})

const handleWaveformClick = async (song: ISongInfo, event: MouseEvent) => {
  if (shouldSuppressPointerAction(event)) return
  if (!canPreviewWaveform.value) return
  if (event.button !== 0) return
  const filePath = song?.filePath
  if (!filePath) return
  if (song.fileMissing) return
  if (isPioneerLibraryContext.value) {
    const exists = await window.electron.ipcRenderer.invoke('check-path-exists', filePath)
    if (!exists) {
      song.fileMissing = true
      return
    }
  }
  const percent = getWaveformClickPercent(filePath, event.clientX)
  requestWaveformPreview(song, percent)
}

const handleWaveformStopClick = (event: MouseEvent) => {
  if (shouldSuppressPointerAction(event)) return
  if (!canPreviewWaveform.value) return
  event.stopPropagation()
  event.preventDefault()
  stopWaveformPreview()
}

const handleWaveformHotCueClick = (song: ISongInfo, sec: number) => {
  if (!canPreviewWaveform.value) return
  requestWaveformPreviewAtSeconds(song, sec)
}

const isSelfExternalSongDrag = () =>
  runtime.songDragMode === 'external' &&
  runtime.songDragActive &&
  runtime.draggingSongFilePaths.length > 0

const resolveDragPayload = (event: DragEvent) => {
  if (
    draggingItemIds.value.length > 0 &&
    draggingSourceListUUID.value === props.sourceSongListUUID
  ) {
    return {
      sourceSongListUUID: draggingSourceListUUID.value,
      itemIds: [...draggingItemIds.value]
    }
  }
  const raw = event.dataTransfer?.getData('application/x-mixtape-reorder')
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

const resolveDragItemIds = (event: DragEvent): string[] => {
  const parsed = resolveDragPayload(event) as MixtapeDragPayload | null
  if (!parsed || parsed.sourceSongListUUID !== props.sourceSongListUUID) return []
  const sourceItemIds = Array.isArray(parsed?.itemIds)
    ? parsed.itemIds.map((id) => String(id)).filter(Boolean)
    : []
  return sourceItemIds
}

const getEffectiveOrderBlockId = (song: ISongInfo | undefined) =>
  props.enableOrderBlocks ? song?.orderBlockId : undefined
const blockRows = () =>
  songsRef.value.map((song) => ({ id: getRowKey(song), blockId: getEffectiveOrderBlockId(song) }))
const isOrderBlockStart = (index: number) => {
  const blockId = getEffectiveOrderBlockId(songsRef.value[index])
  return !!blockId && getEffectiveOrderBlockId(songsRef.value[index - 1]) !== blockId
}
const isOrderBlockEnd = (index: number) => {
  const blockId = getEffectiveOrderBlockId(songsRef.value[index])
  return !!blockId && getEffectiveOrderBlockId(songsRef.value[index + 1]) !== blockId
}
const emitInternalReorder = (payload: { sourceItemIds: string[]; targetIndex: number }) => {
  if (isMixtapeList.value) {
    emit('mixtape-reorder', payload)
    return
  }
  if (isPlaylistReorder.value) {
    emit('playlist-reorder', payload)
  }
}

const {
  ghostTransitionActive,
  isGhostSlotRow,
  insertIndicatorStyle,
  startRowGhostDrag,
  setRowGhostEdgeHover,
  resolveReorderTargetIndex,
  resolveEdgeTargetIndex,
  commitRowGhostDrop,
  clearRowGhostDrag,
  hideNativeDragImage
} = useRowGhostDrag({
  rowsRoot,
  viewportElement,
  resolveScrollHost: resolveDragHost,
  rowHeight,
  scrollLeft,
  resolveRowKeys: () => songsRef.value.map((song) => getRowKey(song)),
  resolveBlockRows: () => blockRows(),
  countLabel: (count) => t('tracks.dragGhostCount', { count })
})

const { activeInsertIndicatorStyle, handleCartDragOver } = useSongCartRowInsert({
  rowsRoot,
  viewportElement,
  rowHeight,
  scrollLeft,
  songs: songsRef,
  sourceSongListUUID: computed(() => props.sourceSongListUUID),
  reorderEnabled: isInternalReorderEnabled,
  ghostIndicatorStyle: insertIndicatorStyle
})

const handleRowsDragOver = (event: DragEvent) => {
  if (handleCartDragOver(event)) return
  if (props.readOnly && !isInternalReorderEnabled.value) return
  if (isSelfExternalSongDrag()) {
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'none'
    }
    return
  }
  if (!isInternalReorderEnabled.value) return
  if (!resolveDragItemIds(event).length) return
  event.preventDefault()
  event.stopPropagation()
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = 'move'
  }
  updateDropPadRects()
}

const handleEdgeDragOver = (event: DragEvent, edge: 'top' | 'bottom') => {
  if (props.readOnly && !isInternalReorderEnabled.value) return
  if (!isInternalReorderEnabled.value) return
  if (!resolveDragItemIds(event).length) return
  updateDropPadRects()
  event.preventDefault()
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = 'move'
  }
  setRowGhostEdgeHover(edge)
}

const handleEdgeDrop = (event: DragEvent, edge: 'top' | 'bottom') => {
  if (props.readOnly && !isInternalReorderEnabled.value) return
  if (!isInternalReorderEnabled.value) return
  const sourceItemIds = resolveDragItemIds(event)
  if (!sourceItemIds.length) return
  const listLen = songsRef.value.length
  if (listLen === 0) {
    clearRowGhostDrag()
    return
  }
  const songs = blockRows()
  const itemIds = expandBlockMemberIds(songs, sourceItemIds)
  const targetIndex = resolveEdgeTargetIndex(edge, itemIds)
  commitRowGhostDrop(targetIndex)
  // 落回原位等于顺序没变，不写盘。
  if (targetIndex === null) return
  emitInternalReorder({ sourceItemIds: itemIds, targetIndex })
}

const handleTopPadDragOver = (event: DragEvent) => {
  handleEdgeDragOver(event, 'top')
}

const handleBottomPadDragOver = (event: DragEvent) => {
  handleEdgeDragOver(event, 'bottom')
}

const handleTopPadDrop = (event: DragEvent) => {
  updateDropPadRects()
  handleEdgeDrop(event, 'top')
}

const handleBottomPadDrop = (event: DragEvent) => {
  updateDropPadRects()
  handleEdgeDrop(event, 'bottom')
}

const handleRowsDrop = (event: DragEvent) => {
  if (props.readOnly && !isInternalReorderEnabled.value) return
  if (isSelfExternalSongDrag()) {
    event.preventDefault()
    event.stopPropagation()
    clearRowGhostDrag()
    return
  }
  if (!isInternalReorderEnabled.value) return
  const sourceItemIds = resolveDragItemIds(event)
  if (!sourceItemIds.length) return
  event.preventDefault()
  event.stopPropagation()
  const songs = blockRows()
  const itemIds = expandBlockMemberIds(songs, sourceItemIds)
  const targetIndex = resolveReorderTargetIndex(event.clientY, itemIds)
  commitRowGhostDrop(targetIndex)
  // 落在自己的空槽上或顺序不变时不写盘。
  if (targetIndex === null) return
  emitInternalReorder({ sourceItemIds: itemIds, targetIndex })
}

const handleRowDragEnd = (event: DragEvent) => {
  if (!canStartSongDrag.value) return
  draggingItemIds.value = []
  draggingSourceListUUID.value = ''
  clearRowGhostDrag()
  topPadVisible.value = false
  bottomPadVisible.value = false
  emit('song-dragend', event)
}

const buildSongGhostTechText = (song: ISongInfo) =>
  [getCellValue(song, 'bpm'), getCellValue(song, 'key')]
    .map((val) => String(val ?? '').trim())
    .filter((val) => val.length > 0 && val !== '-' && val !== '--')
    .join(' · ')

const handleRowDragStart = (event: DragEvent, item: { song: ISongInfo }) => {
  if (props.internalMouseDrag && event.isTrusted) {
    event.preventDefault()
    return
  }
  if (!canStartSongDrag.value) return
  const sourceRowElement = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  const rowKey = getRowKey(item.song)
  const selectedKeys = (props.selectedSongFilePaths || []).filter(Boolean)
  const shouldUseSelection = rowKey.length > 0 && selectedKeys.includes(rowKey)
  const fallbackId = rowKey.length > 0 ? [rowKey] : []
  const baseKeys = shouldUseSelection ? selectedKeys : fallbackId

  emit('song-dragstart', event, item.song)
  if (event.defaultPrevented) return

  if (isInternalReorderEnabled.value) {
    draggingItemIds.value = expandBlockMemberIds(blockRows(), baseKeys)
    draggingSourceListUUID.value = props.sourceSongListUUID
    if (event.dataTransfer && draggingItemIds.value.length > 0) {
      if (
        !event.dataTransfer.effectAllowed ||
        event.dataTransfer.effectAllowed === 'uninitialized'
      ) {
        event.dataTransfer.effectAllowed = 'move'
      }
      if (!event.dataTransfer.types.includes('application/x-mixtape-reorder')) {
        event.dataTransfer.setData(
          'application/x-mixtape-reorder',
          JSON.stringify({
            sourceSongListUUID: props.sourceSongListUUID,
            itemIds: [...draggingItemIds.value]
          })
        )
      }
    }
    updateDropPadRects()
  }

  const activeKeys = isInternalReorderEnabled.value ? draggingItemIds.value : baseKeys
  startRowGhostDrag(event, {
    itemIds: [...activeKeys],
    grabbedKey: rowKey,
    sourceRowElement,
    reorderEnabled: isInternalReorderEnabled.value,
    title: String(item.song.title || '').trim() || extractFileBaseName(item.song.filePath),
    artist: String(item.song.artist || '').trim(),
    techText: buildSongGhostTechText(item.song),
    count: Math.max(1, activeKeys.length)
  })
  if (event.isTrusted) hideNativeDragImage(event)
}

const handleRowTouchStart = (event: TouchEvent) => {
  if (!canStartSongDrag.value) return
  const sourceElement = event.currentTarget
  if (!(sourceElement instanceof HTMLElement)) return
  touchSongDrag.handleTouchStart(event, sourceElement)
}

const handleRowMouseDown = (event: MouseEvent) => {
  if (!props.internalMouseDrag || !canStartSongDrag.value) return
  if (event.currentTarget instanceof HTMLElement) mouseSongDrag.start(event, event.currentTarget)
}

const {
  onRowsMouseOver,
  onRowsMouseLeave,
  handleCoverDblclick,
  handleCoverPreviewDblclick,
  handleCoverPreviewContextmenu
} = useSongRowHoverInteractions({
  hoveredCellKey,
  songs: songsRef,
  coverPreviewState,
  closeCoverPreview,
  emitSongContextmenu: (event, song) => emit('song-contextmenu', event, song),
  emitSongDblclick: (song, event) => emit('song-dblclick', song, event),
  shouldSuppressPointerAction
})

onUnmounted(() => {
  mouseSongDrag.dispose()
  touchSongDrag.cancel()
  coverCellRefMap.clear()
})
const importBadgeColumn = computed(() =>
  props.visibleColumns.some((col) => col.key === 'title') ? 'title' : 'fileName'
)
</script>

<template>
  <div
    ref="rowsRoot"
    class="song-rows-root"
    :class="{ 'is-ghost-dragging': ghostTransitionActive }"
    @click="onRowsClick"
    @contextmenu.prevent="
      (!props.readOnly || props.allowContextMenuWhenReadOnly) && onRowsContextmenu($event)
    "
    @dblclick="(!props.readOnly || props.allowDblclickWhenReadOnly) && onRowsDblclick($event)"
    @mouseover="onRowsMouseOver"
    @mouseleave="onRowsMouseLeave"
    @dragover="handleRowsDragOver"
    @drop="handleRowsDrop"
  >
    <div :style="{ height: contentHeight + 'px', position: 'relative' }">
      <div
        v-if="activeInsertIndicatorStyle"
        class="song-reorder-drop-indicator"
        :style="activeInsertIndicatorStyle"
        aria-hidden="true"
      />
      <div :style="{ position: 'absolute', top: offsetTopPx + 'px', left: 0, right: 0 }">
        <div
          v-for="item in visibleSongsWithIndex"
          :key="getRowKey(item.song)"
          class="song-row-item unselectable"
          :class="{
            'is-ghost-slot': isGhostSlotRow(getRowKey(item.song)),
            'is-order-block': !!getEffectiveOrderBlockId(item.song),
            'is-order-block-start': isOrderBlockStart(item.idx),
            'is-order-block-end': isOrderBlockEnd(item.idx)
          }"
          :data-filepath="item.song.filePath"
          :data-rowkey="getRowKey(item.song)"
          :draggable="canStartSongDrag && !internalMouseDrag"
          @mousedown="handleRowMouseDown"
          @touchstart="handleRowTouchStart"
          @dragstart.stop="canStartSongDrag && handleRowDragStart($event, item)"
          @dragend.stop="canStartSongDrag && handleRowDragEnd($event)"
        >
          <bubbleBoxTrigger
            v-if="getEffectiveOrderBlockId(item.song)"
            tag="span"
            class="order-block-rail"
            :title="t('playlist.setAutoOrderBlockHint')"
          />
          <div
            class="song-row-content"
            :class="{
              lightBackground:
                item.idx % 2 === 1 && !selectedSongFilePaths.includes(getRowKey(item.song)),
              darkBackground:
                item.idx % 2 === 0 && !selectedSongFilePaths.includes(getRowKey(item.song)),
              selectedSong: selectedSongFilePaths.includes(getRowKey(item.song)),
              playingSong: playingSongRowKeySet.has(getRowKey(item.song)),
              globalSearchFlashA:
                flashRowKey === getRowKey(item.song) &&
                flashRowToken > 0 &&
                flashRowToken % 2 === 1,
              globalSearchFlashB:
                flashRowKey === getRowKey(item.song) &&
                flashRowToken > 0 &&
                flashRowToken % 2 === 0,
              fileMissing: item.song.fileMissing
            }"
            :style="{ 'min-width': `var(--songs-total-width, ${totalWidth}px)` }"
          >
            <div class="song-row-columns">
              <template v-for="col in visibleColumns" :key="col.key">
                <div
                  v-if="col.key === 'index'"
                  class="cell-title"
                  :style="{ width: `var(--songs-col-${col.key}, ${col.width}px)` }"
                >
                  <PlaylistSearchText
                    :value="getIndexCellValue(item.song, item.idx)"
                    :query="props.searchQuery"
                  />
                </div>
                <div
                  v-else-if="col.key === 'cover'"
                  class="cell-cover"
                  :style="{ width: `var(--songs-col-${col.key}, ${col.width}px)` }"
                >
                  <div
                    :ref="(el) => setCoverCellRef(item.song.filePath, el)"
                    class="cover-wrapper"
                    @mouseenter="onCoverMouseEnter(item.idx, $event)"
                    @mouseleave="onCoverMouseLeave(item.idx, $event)"
                    @dblclick.stop.prevent="
                      (!props.readOnly || props.allowDblclickWhenReadOnly) &&
                      handleCoverDblclick(item.song, $event)
                    "
                  >
                    <CoverThumbnailImage
                      :file-path="item.song.filePath"
                      :get-cover-url="getCoverUrl"
                      @error="onImgError(item.song.filePath)"
                    />
                  </div>
                </div>
                <div
                  v-else-if="col.key === 'myTags'"
                  class="cell-title"
                  :style="{ width: `var(--songs-col-myTags, ${col.width}px)` }"
                >
                  <bubbleBoxTrigger
                    tag="button"
                    type="button"
                    class="song-tag-cell"
                    :class="{ 'is-empty': tagLabels[item.song.filePath]?.length === 0 }"
                    :title="tagLabels[item.song.filePath]?.join(' · ') || t('myTags.tagTrack')"
                    :aria-label="
                      t('myTags.editTrack') + ' · ' + (item.song.title || item.song.fileName)
                    "
                    @mousedown.stop
                    @click.stop="editRowTags($event, item.song)"
                    @dblclick.stop
                  >
                    {{
                      tagLabels[item.song.filePath] === null
                        ? t('myTags.loadFailed')
                        : (tagLabels[item.song.filePath]?.join(' · ') ?? '…')
                    }}
                    <span v-if="tagLabels[item.song.filePath]?.length === 0">{{
                      t('myTags.addToTrack')
                    }}</span>
                  </bubbleBoxTrigger>
                </div>
                <WaveformPreviewCell
                  v-else-if="col.key === 'waveformPreview'"
                  :song="item.song"
                  :row-key="getRowKey(item.song)"
                  :width-px="col.width"
                  :can-preview-waveform="canPreviewWaveform"
                  :is-waveform-preview-active="isWaveformPreviewActive"
                  :handle-waveform-click="handleWaveformClick"
                  :handle-waveform-stop-click="handleWaveformStopClick"
                  :handle-hot-cue-click="handleWaveformHotCueClick"
                  :set-waveform-canvas-ref="setWaveformCanvasRef"
                  :get-waveform-placeholder-text="getWaveformPlaceholderText"
                  :get-waveform-placeholder-title="getWaveformPlaceholderTitle"
                  :get-waveform-preview-playhead-style="getWaveformPreviewPlayheadStyle"
                />
                <div
                  v-else-if="col.key === 'neteaseDownloadStatus'"
                  class="cell-title cell-netease-status"
                  :style="{ width: `var(--songs-col-${col.key}, ${col.width}px)` }"
                >
                  <slot name="cell-neteaseDownloadStatus" :song="item.song">
                    <span
                      v-if="getNeteaseDownloadStatus(item.song) === 'downloaded'"
                      class="netease-downloaded-badge"
                      >{{ t('netease.downloadedBadge') }}</span
                    >
                    <span
                      v-else-if="getNeteaseDownloadStatus(item.song) === 'pending'"
                      class="netease-pending-badge"
                      >{{ t('netease.setPendingBadge') }}</span
                    >
                    <span
                      v-else-if="getNeteaseDownloadStatus(item.song) === 'failed'"
                      class="netease-pending-badge netease-pending-badge--failed"
                      >{{ t('netease.setPendingFailedBadge') }}</span
                    >
                  </slot>
                </div>
                <div
                  v-else
                  :ref="(el) => setCellRef(getCellKey(item.song, col.key), el)"
                  class="cell-title"
                  :class="{
                    'cell-title--curated-artist-hit': isCuratedArtistHit(item.song, col.key),
                    'cell-title--harmonic-match': isHarmonicKeyMatch(item.song, col.key),
                    'cell-title--qq-pending':
                      col.key === 'title' && isQqPendingPath(item.song.filePath)
                  }"
                  :style="{ width: `var(--songs-col-${col.key}, ${col.width}px)` }"
                  :data-key="getCellKey(item.song, col.key)"
                >
                  <bubbleBoxTrigger
                    v-if="
                      col.key === importBadgeColumn && isAnalysisLocked(analysisFilePath(item.song))
                    "
                    tag="span"
                    class="analysis-lock-badge"
                    :title="t('tracks.analysisLocked')"
                    role="img"
                    :aria-label="t('tracks.analysisLocked')"
                  >
                    <ContextMenuIcon action="tracks.lockAnalysis" />
                  </bubbleBoxTrigger>
                  <slot :name="`cell-${col.key}`" :song="item.song">
                    <CuratedArtistCellContent
                      v-if="hasCuratedArtistBadge(item.song, col.key)"
                      :value="getCellValue(item.song, col.key)"
                      :search-query="props.searchQuery"
                      :badge-text="getCuratedArtistBadgeText(item.song, col.key)"
                      :badge-title="getCuratedArtistBadgeTitle(item.song, col.key)"
                      :only-when-overflow="onlyWhenOverflowComputed"
                    />
                    <PlaylistSearchText
                      v-else
                      :value="getCellValue(item.song, col.key)"
                      :query="props.searchQuery"
                    />
                    <QqMusicDownloadStatus
                      v-if="col.key === 'title' && isQqPendingPath(item.song.filePath)"
                      class="qq-set-download-state"
                      :status="
                        item.song.qqMusicDownloadIssue ||
                        (item.song.qqMusicDownloadActive ? 'pending' : 'queued')
                      "
                    />
                    <span
                      v-if="
                        col.key === importBadgeColumn &&
                        importMarks?.has(rendererFilePathKey(item.song.filePath))
                      "
                      class="import-member-badge"
                      >{{ t('playlist.batchMark') }}</span
                    >
                    <BeatGridQualityBadge
                      v-if="col.key === 'bpm'"
                      :song="item.song"
                      @confirmed="gridReviewNotice?.show($event)"
                    />
                    <bubbleBox
                      v-if="
                        hoveredCellKey === getCellKey(item.song, col.key) &&
                        !hasCuratedArtistBadge(item.song, col.key) &&
                        !hasBeatGridQualityBadge(item.song, col.key)
                      "
                      :dom="cellRefMap[getCellKey(item.song, col.key)] || undefined"
                      :title="getCellTitle(item.song, col.key)"
                      :only-when-overflow="onlyWhenOverflowComputed"
                    />
                  </slot>
                </div>
              </template>
            </div>
            <RowAnalysisBar
              v-if="showAnalysisProgressBar && !item.song.fileMissing"
              :progress="getAnalysisProgress(item.song.filePath)"
              :dynamic-grid="getAnalysisDynamicGrid(item.song.filePath)"
              :viewport-width="listViewportWidth"
              :scroll-left="scrollLeft"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
  <GridReviewNotice ref="gridReviewNotice" />
  <teleport to="body">
    <div
      v-if="isInternalReorderEnabled && draggingItemIds.length > 0 && topPadVisible"
      class="mixtape-drop-pad mixtape-drop-pad--top"
      :style="topPadStyle"
      @dragenter.stop.prevent="handleTopPadDragOver"
      @dragover.stop.prevent="handleTopPadDragOver"
      @drop.stop.prevent="handleTopPadDrop"
    ></div>
    <div
      v-if="isInternalReorderEnabled && draggingItemIds.length > 0 && bottomPadVisible"
      class="mixtape-drop-pad mixtape-drop-pad--bottom"
      :style="bottomPadStyle"
      @dragenter.stop.prevent="handleBottomPadDragOver"
      @dragover.stop.prevent="handleBottomPadDragOver"
      @drop.stop.prevent="handleBottomPadDrop"
    ></div>
    <CoverPreviewOverlay
      :active="coverPreviewState.active"
      :top="coverPreviewState.overlayTop"
      :left="coverPreviewState.overlayLeft"
      :width="coverPreviewState.overlayWidth"
      :size="coverPreviewSize"
      :image-url="previewedCoverUrl"
      @mousemove="handleCoverPreviewMouseMove"
      @mouseleave="() => closeCoverPreview()"
      @wheel="handleCoverPreviewWheel"
      @contextmenu="
        (!props.readOnly || props.allowContextMenuWhenReadOnly) &&
        handleCoverPreviewContextmenu($event)
      "
      @dblclick="
        (!props.readOnly || props.allowDblclickWhenReadOnly) && handleCoverPreviewDblclick($event)
      "
    />
  </teleport>
</template>

<style lang="scss" scoped src="./SongListRows.scss"></style>
