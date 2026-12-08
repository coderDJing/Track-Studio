import { computed, nextTick, onUnmounted, ref, shallowRef, watch, type Ref } from 'vue'
import type { NextTrackMatch } from './horizontalBrowseNextTrackRanking'

const ESTIMATED_ROW_HEIGHT = 88
const OVERSCAN_ROWS = 5

const indexAtOffset = (offsets: readonly number[], position: number) => {
  let lower = 0
  let upper = offsets.length - 1
  while (lower < upper) {
    const middle = Math.floor((lower + upper + 1) / 2)
    if (offsets[middle] > position) upper = middle - 1
    else lower = middle
  }
  return lower
}

export function useNextTrackVirtualRows(matches: Readonly<Ref<readonly NextTrackMatch[]>>) {
  const viewport = shallowRef<HTMLElement | null>(null)
  const list = shallowRef<HTMLOListElement | null>(null)
  const scrollTop = ref(0)
  const viewportHeight = ref(0)
  const viewportClientWidth = ref(0)
  const heights = shallowRef(new Map<string, number>())
  let viewportWidth = 0
  let scrollRevision = 0
  let observer: ResizeObserver | null = null
  let observedRows = new Set<HTMLElement>()

  const offsets = computed(() => {
    const positions = [0]
    let height = 0
    for (const match of matches.value) {
      height += heights.value.get(match.id) ?? ESTIMATED_ROW_HEIGHT
      positions.push(height)
    }
    return positions
  })

  const visible = computed(() => {
    const positions = offsets.value
    const actualStart = indexAtOffset(positions, scrollTop.value)
    const actualEnd = Math.min(
      matches.value.length,
      indexAtOffset(positions, scrollTop.value + (viewportHeight.value || 520)) + 1
    )
    const start = Math.max(0, actualStart - OVERSCAN_ROWS)
    const end = Math.min(matches.value.length, actualEnd + OVERSCAN_ROWS)
    return {
      top: positions[start],
      bottom: positions[positions.length - 1] - positions[end],
      actualStart,
      actualEnd,
      entries: matches.value.slice(start, end).map((match, offset) => ({
        match,
        index: start + offset
      }))
    }
  })

  const syncScroll = () => {
    scrollRevision++
    scrollTop.value = viewport.value?.scrollTop ?? 0
  }
  const resetScroll = () => {
    if (viewport.value) viewport.value.scrollTop = 0
    syncScroll()
  }

  const measure = (entries: ResizeObserverEntry[]) => {
    const root = viewport.value
    if (!root) return
    const previousOffsets = offsets.value
    const previousTop = root.scrollTop
    const firstVisible = indexAtOffset(previousOffsets, previousTop)
    const previousTotal = previousOffsets[previousOffsets.length - 1]
    const atBottom = previousTop > 0 && previousTotal - previousTop - root.clientHeight <= 2
    const widthChanged = root.clientWidth !== viewportWidth
    viewportWidth = root.clientWidth
    viewportClientWidth.value = root.clientWidth
    viewportHeight.value = root.clientHeight
    const updated = widthChanged ? new Map<string, number>() : new Map(heights.value)
    let changed = widthChanged
    for (const { target, borderBoxSize } of entries) {
      if (!(target instanceof HTMLElement) || !observedRows.has(target)) continue
      const id = target.dataset.matchId
      const height = borderBoxSize[0]?.blockSize ?? target.offsetHeight
      if (!id || height <= 0 || updated.get(id) === height) continue
      updated.set(id, height)
      changed = true
    }
    if (!changed) return

    heights.value = updated
    const updatedOffsets = offsets.value
    const adjustment = updatedOffsets[firstVisible] - previousOffsets[firstVisible]
    if (!atBottom && Math.abs(adjustment) < 0.5) return
    // Keep the same row onscreen as wrapped rows are measured. At the end, keep
    // the last row reachable with a single End keypress or scrollbar drag.
    const revision = scrollRevision
    void nextTick(() => {
      if (viewport.value !== root || revision !== scrollRevision) return
      root.scrollTop = atBottom ? root.scrollHeight : previousTop + adjustment
      syncScroll()
    })
  }

  const disconnect = () => {
    observer?.disconnect()
    observer = null
    observedRows.clear()
  }

  watch(
    viewport,
    (element) => {
      disconnect()
      heights.value = new Map()
      viewportWidth = element?.clientWidth ?? 0
      viewportClientWidth.value = viewportWidth
      viewportHeight.value = element?.clientHeight ?? 0
      syncScroll()
      if (!element) return
      observer = new ResizeObserver(measure)
      observer.observe(element)
    },
    { flush: 'post' }
  )

  watch(
    [viewport, list, visible],
    () => {
      if (!observer || !list.value) return
      const rows = new Set(list.value.querySelectorAll<HTMLElement>('li[data-match-id]'))
      for (const element of observedRows) {
        if (!rows.has(element)) observer.unobserve(element)
      }
      for (const element of rows) {
        if (!observedRows.has(element)) observer.observe(element, { box: 'border-box' })
      }
      observedRows = rows
    },
    { flush: 'post' }
  )

  onUnmounted(disconnect)
  return { viewport, list, visible, viewportClientWidth, syncScroll, resetScroll }
}
