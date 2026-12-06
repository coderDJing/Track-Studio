import { computed, nextTick } from 'vue'
import type { useMixtape } from '../useMixtape'
import { TIMELINE_SIDE_PADDING_PX } from './constants'
import {
  listTransitionRanges,
  transitionAtTime,
  type TransitionDirectoryRow
} from './transitionDirectory'
import type { useTransitionAudition } from './useTransitionAudition'
import type { TransitionReviews } from './useTransitionReviews'

export function useMixtapeTransitionDirectory(
  mixtape: ReturnType<typeof useMixtape>,
  audition: ReturnType<typeof useTransitionAudition>,
  reviews: TransitionReviews
) {
  const rows = computed(() =>
    mixtape.playheadVisible.value || reviews.marked.value.size
      ? listTransitionRanges(mixtape.laneTracks.value.flat(), mixtape.resolveTrackDurationSeconds)
      : []
  )
  const currentTransition = computed(() =>
    mixtape.playheadVisible.value && !audition.session.value
      ? transitionAtTime(rows.value, mixtape.playheadSec.value)
      : null
  )
  const markedRows = computed(() =>
    rows.value.filter((row) => reviews.has(row.items.map(({ track }) => track.id)))
  )
  const reviewMarkers = computed(() => {
    const scale = mixtape.resolveSampleTimelineScale()
    const slots = new Map<number, number[]>()
    return markedRows.value.map((row) => {
      const lane = Math.min(...row.items.map((item) => item.laneIndex))
      const left = TIMELINE_SIDE_PADDING_PX + (row.start + row.end) * 0.5 * scale
      const ends = slots.get(lane) ?? []
      const free = ends.findIndex((right) => right <= left - 10)
      const stack = free < 0 ? ends.length : free
      ends[stack] = left
      slots.set(lane, ends)
      return { row, lane, left, stack }
    })
  })
  function playDirectoryRow(row: TransitionDirectoryRow) {
    void nextTick(() => {
      audition.open(row, row.start)
      audition.focusRange()
    })
  }
  return { currentTransition, playDirectoryRow, reviewMarkers }
}
