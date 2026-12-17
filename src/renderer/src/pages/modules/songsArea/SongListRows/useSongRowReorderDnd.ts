import { computed, onUnmounted, ref, type ComputedRef, type Ref } from 'vue'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import { resolveStickyHeaderHeight } from '@renderer/utils/dragAutoScroll'
import { extractFileBaseName } from '@renderer/utils/floatingDragGhost'
import { createInternalMouseDrag } from '@renderer/utils/internalMouseDrag'
import { createTouchLongPressDrag } from '@renderer/utils/touchLongPressDrag'
import { expandBlockMemberIds } from '@shared/setOrderBlocks'
import type { ISongInfo } from '../../../../../../types/globals'
import { getBottomDropPad } from './dropPadGeometry'
import { useRowGhostDrag } from './useRowGhostDrag'
import { useSongCartRowInsert } from './useSongCartRowInsert'

type MixtapeDragPayload = {
  sourceSongListUUID?: string
  itemIds?: string[]
}

interface UseSongRowReorderDndParams {
  runtime: ReturnType<typeof useRuntimeStore>
  songsRef: Ref<ISongInfo[]>
  rowsRoot: Ref<HTMLElement | null>
  viewportElement: Ref<HTMLElement | null>
  scrollHostElementRef: Ref<HTMLElement | null | undefined>
  rowHeight: Ref<number>
  scrollLeft: Ref<number>
  sourceSongListUUID: ComputedRef<string>
  readOnly: ComputedRef<boolean>
  internalMouseDrag: ComputedRef<boolean>
  enableOrderBlocks: ComputedRef<boolean>
  isMixtapeList: ComputedRef<boolean>
  isPlaylistReorder: ComputedRef<boolean>
  isInternalReorderEnabled: ComputedRef<boolean>
  canStartSongDrag: ComputedRef<boolean>
  selectedSongFilePaths: ComputedRef<string[]>
  getRowKey: (song: ISongInfo) => string
  getCellValue: (song: ISongInfo, colKey: string) => string | number
  onSongDragStart: (event: DragEvent, song: ISongInfo) => void
  onSongDragEnd: (event: DragEvent) => void
  onMixtapeReorder: (payload: { sourceItemIds: string[]; targetIndex: number }) => void
  onPlaylistReorder: (payload: { sourceItemIds: string[]; targetIndex: number }) => void
}

export function useSongRowReorderDnd(params: UseSongRowReorderDndParams) {
  const {
    runtime,
    songsRef,
    rowsRoot,
    viewportElement,
    scrollHostElementRef,
    rowHeight,
    scrollLeft,
    sourceSongListUUID,
    readOnly,
    internalMouseDrag,
    enableOrderBlocks,
    isMixtapeList,
    isPlaylistReorder,
    isInternalReorderEnabled,
    canStartSongDrag,
    selectedSongFilePaths,
    getRowKey,
    getCellValue
  } = params

  const draggingItemIds = ref<string[]>([])
  const draggingSourceListUUID = ref('')
  const topPadVisible = ref(false)
  const bottomPadVisible = ref(false)
  const topPadStyle = ref<Record<string, string>>({})
  const bottomPadStyle = ref<Record<string, string>>({})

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

  const getEffectiveOrderBlockId = (song: ISongInfo | undefined) =>
    enableOrderBlocks.value ? song?.orderBlockId : undefined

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
      params.onMixtapeReorder(payload)
      return
    }
    if (isPlaylistReorder.value) {
      params.onPlaylistReorder(payload)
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
    sourceSongListUUID: computed(() => sourceSongListUUID.value),
    reorderEnabled: isInternalReorderEnabled,
    ghostIndicatorStyle: insertIndicatorStyle
  })

  const isSelfExternalSongDrag = () =>
    runtime.songDragMode === 'external' &&
    runtime.songDragActive &&
    runtime.draggingSongFilePaths.length > 0

  const resolveDragPayload = (event: DragEvent) => {
    if (
      draggingItemIds.value.length > 0 &&
      draggingSourceListUUID.value === sourceSongListUUID.value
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
    if (!parsed || parsed.sourceSongListUUID !== sourceSongListUUID.value) return []
    return Array.isArray(parsed?.itemIds)
      ? parsed.itemIds.map((id) => String(id)).filter(Boolean)
      : []
  }

  const handleRowsDragOver = (event: DragEvent) => {
    if (handleCartDragOver(event)) return
    if (readOnly.value && !isInternalReorderEnabled.value) return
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
    if (readOnly.value && !isInternalReorderEnabled.value) return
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
    if (readOnly.value && !isInternalReorderEnabled.value) return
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
    if (readOnly.value && !isInternalReorderEnabled.value) return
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
    params.onSongDragEnd(event)
  }

  const buildSongGhostTechText = (song: ISongInfo) =>
    [getCellValue(song, 'bpm'), getCellValue(song, 'key')]
      .map((val) => String(val ?? '').trim())
      .filter((val) => val.length > 0 && val !== '-' && val !== '--')
      .join(' · ')

  const handleRowDragStart = (event: DragEvent, item: { song: ISongInfo }) => {
    if (internalMouseDrag.value && event.isTrusted) {
      event.preventDefault()
      return
    }
    if (!canStartSongDrag.value) return
    const sourceRowElement = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    const rowKey = getRowKey(item.song)
    const selectedKeys = (selectedSongFilePaths.value || []).filter(Boolean)
    const shouldUseSelection = rowKey.length > 0 && selectedKeys.includes(rowKey)
    const fallbackId = rowKey.length > 0 ? [rowKey] : []
    const baseKeys = shouldUseSelection ? selectedKeys : fallbackId

    params.onSongDragStart(event, item.song)
    if (event.defaultPrevented) return

    if (isInternalReorderEnabled.value) {
      draggingItemIds.value = expandBlockMemberIds(blockRows(), baseKeys)
      draggingSourceListUUID.value = sourceSongListUUID.value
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
              sourceSongListUUID: sourceSongListUUID.value,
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

  const touchSongDrag = createTouchLongPressDrag()
  const mouseSongDrag = createInternalMouseDrag({
    onDetachedEnd: (event) => {
      if (canStartSongDrag.value) handleRowDragEnd(event)
    }
  })

  const handleRowTouchStart = (event: TouchEvent) => {
    if (!canStartSongDrag.value) return
    const sourceElement = event.currentTarget
    if (!(sourceElement instanceof HTMLElement)) return
    touchSongDrag.handleTouchStart(event, sourceElement)
  }

  const handleRowMouseDown = (event: MouseEvent) => {
    if (!internalMouseDrag.value || !canStartSongDrag.value) return
    if (event.currentTarget instanceof HTMLElement) {
      mouseSongDrag.start(event, event.currentTarget, rowsRoot.value)
    }
  }

  onUnmounted(() => {
    mouseSongDrag.dispose()
    touchSongDrag.cancel()
  })

  return {
    draggingItemIds,
    topPadVisible,
    bottomPadVisible,
    topPadStyle,
    bottomPadStyle,
    ghostTransitionActive,
    isGhostSlotRow,
    activeInsertIndicatorStyle,
    getEffectiveOrderBlockId,
    isOrderBlockStart,
    isOrderBlockEnd,
    handleRowsDragOver,
    handleRowsDrop,
    handleTopPadDragOver,
    handleBottomPadDragOver,
    handleTopPadDrop,
    handleBottomPadDrop,
    handleRowDragStart,
    handleRowDragEnd,
    handleRowTouchStart,
    handleRowMouseDown
  }
}
