import { computed, ref, watch } from 'vue'
import type { useMixtape } from '../useMixtape'
import type { TimelineTrackLayout } from './types'
import { resolveTrackOverlap } from './trackOverlap'
import { TIMELINE_SIDE_PADDING_PX } from './constants'

export function useMixtapeTrackMenuLocation(
  mixtape: ReturnType<typeof useMixtape>,
  durationOf: (item: TimelineTrackLayout) => number
) {
  const menuLocation = ref<{ trackId: string; time: number } | null>(null)
  const menuOverlap = computed(() => {
    const location = menuLocation.value
    return (
      location &&
      resolveTrackOverlap(
        mixtape.laneTracks.value.flat(),
        location.trackId,
        location.time,
        durationOf
      )
    )
  })
  const overlapPreview = computed(() => {
    const overlap = menuOverlap.value
    const item = overlap?.items.find((item) => item.track.id === menuLocation.value?.trackId)
    if (!overlap || !item) return null
    const scale = mixtape.resolveSampleTimelineScale()
    const left = TIMELINE_SIDE_PADDING_PX + Math.round(overlap.start * scale)
    const right = TIMELINE_SIDE_PADDING_PX + Math.round(overlap.end * scale)
    const start = overlap.start - item.startSec
    const end = overlap.end - item.startSec
    return {
      item,
      reviewIds: overlap.items.map((i) => i.track.id),
      range: { startSec: Number(start.toFixed(4)), endSec: Number(end.toFixed(4)) },
      lanes: new Set(overlap.items.map((entry) => entry.laneIndex)),
      style: { left: `${left}px`, width: `${Math.max(1, right - left)}px` }
    }
  })
  function openTrackMenu(item: TimelineTrackLayout, event: MouseEvent, countItems: () => number) {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    menuLocation.value = rect.width
      ? {
          trackId: item.track.id,
          time:
            item.startSec +
            (((event.clientX - rect.left) / rect.width) * item.width) /
              mixtape.resolveSampleTimelineScale()
        }
      : null
    mixtape.handleTrackContextMenu(item, event, countItems())
  }
  watch(
    mixtape.trackContextMenuVisible,
    (visible) => {
      if (!visible) menuLocation.value = null
    },
    { flush: 'sync' }
  )
  return { menuLocation, menuOverlap, overlapPreview, openTrackMenu }
}
