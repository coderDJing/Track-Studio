import { computed, ref, nextTick, watch } from 'vue'
import type { TransitionReviews } from './useTransitionReviews'
import { TIMELINE_SIDE_PADDING_PX } from './constants'
import { listPositionLocks } from '@shared/mixtapePositionLocks'
import {
  indexOrderEntrances,
  listTransitionRanges,
  transitionAtTime,
  type OrderEntrance,
  type TransitionDirectoryRow
} from './transitionDirectory'
import type { useMixtape } from '../useMixtape'
import type { useTransitionAudition } from './useTransitionAudition'
import type { useHarmonicTimelineOrder } from './useHarmonicTimelineOrder'
export function useMixtapeTransitionDirectory(
  mixtape: ReturnType<typeof useMixtape>,
  audition: ReturnType<typeof useTransitionAudition>,
  order: ReturnType<typeof useHarmonicTimelineOrder>,
  reviews: TransitionReviews
) {
  const directoryOpen = ref(false)
  const directoryRows = computed(() =>
    mixtape.playheadVisible.value ||
    directoryOpen.value ||
    order.visible.value ||
    reviews.marked.value.size
      ? listTransitionRanges(mixtape.laneTracks.value.flat(), mixtape.resolveTrackDurationSeconds)
      : []
  )
  const currentTransition = computed(() =>
    mixtape.playheadVisible.value && !audition.session.value
      ? transitionAtTime(directoryRows.value, mixtape.playheadSec.value)
      : null
  )
  const currentTransitionNames = computed(
    () =>
      currentTransition.value?.items
        .map(({ track }) => mixtape.resolveTrackTitle(track))
        .join(' → ') ?? ''
  )
  const entrances = computed(() =>
    order.visible.value
      ? indexOrderEntrances(
          directoryRows.value,
          order.beatAt,
          listPositionLocks(mixtape.tracks.value)
        )
      : new Map<string, OrderEntrance>()
  )
  function playOrderEntrance(id: string) {
    const entry = entrances.value.get(id)
    if (!entry || !order.visible.value || !order.canOpen.value) return
    order.preview.stop()
    audition.open(entry.range, entry.range.start, { source: 'songOrder' })
    if (audition.session.value) {
      order.parkForEntrance(id)
      audition.focusRange()
    }
  }
  function closePanels() {
    if (order.busy.value) return
    directoryOpen.value = false
    order.visible.value = false
  }
  watch(audition.session, (session) => {
    if (session) closePanels()
  })
  watch(mixtape.mixtapePlaylistId, () => {
    directoryOpen.value = false
  })
  function showDirectory() {
    if (order.busy.value) return
    mixtape.closeTrackContextMenu()
    audition.close()
    directoryOpen.value = true
    reviews.reload()
  }
  function playDirectoryRow(row: TransitionDirectoryRow) {
    const atPlayhead = directoryOpen.value && currentTransition.value === row
    const time = atPlayhead ? mixtape.playheadSec.value : row.start
    closePanels()
    void nextTick(() => {
      audition.open(row, time, { source: atPlayhead ? 'playhead' : 'timeline' })
      audition.focusRange()
    })
  }

  const markedRows = computed(() =>
    directoryRows.value.filter((row) => reviews.has(row.items.map((i) => i.track.id)))
  )
  const nextReview = computed(() => {
    const session = audition.session.value
    if (!session) return undefined
    const others = markedRows.value.filter(
      (row) => session.start < row.start || session.start >= row.end
    )
    return others.find((row) => row.start > session.start) ?? others[0]
  })
  const reviewMarkers = computed(() => {
    const scale = mixtape.resolveSampleTimelineScale(),
      slots = new Map<number, number[]>()
    return markedRows.value.map((row) => {
      const lane = Math.min(...row.items.map((item) => item.laneIndex))
      const left = TIMELINE_SIDE_PADDING_PX + (row.start + row.end) * 0.5 * scale
      const ends = slots.get(lane) ?? []
      const free = ends.findIndex((right) => right <= left - 10)
      const stack = free < 0 ? ends.length : free
      ends[stack] = left + 10
      slots.set(lane, ends)
      return { row, lane, left, stack }
    })
  })
  function playNextReview() {
    if (nextReview.value) playDirectoryRow(nextReview.value)
  }

  function openOrder(manual = false) {
    if (!order.canOpen.value) return
    if (!order.visible.value) reviews.reload()
    directoryOpen.value = false
    audition.close()
    if (order.resumeFromEntrance()) {
      if (!manual && order.mode.value === 'manual') order.mode.value = 'steady'
      return
    }
    if (order.visible.value && manual) return
    if (manual) order.mode.value = 'manual'
    else if (order.mode.value === 'manual') order.mode.value = 'steady'
    order.visible.value = true
  }
  return {
    currentTransition,
    currentTransitionNames,
    closePanels,
    directoryOpen,
    directoryRows,
    entrances,
    playOrderEntrance,
    showDirectory,
    playDirectoryRow,
    openOrder,
    reviewMarkers,
    nextReview,
    playNextReview
  }
}
