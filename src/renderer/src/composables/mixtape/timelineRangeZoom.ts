import { nextTick, watchPostEffect } from 'vue'
import { TIMELINE_SIDE_PADDING_PX } from './constants'
import type { useMixtape } from '../useMixtape'

export async function zoomToTimelineRange(
  mix: ReturnType<typeof useMixtape>,
  start: number,
  end: number,
  fraction: number
) {
  const viewport = mix.timelineScrollRef.value?.osInstance()?.elements().viewport
  if (!viewport || !(end > start)) return
  const width = viewport.clientWidth
  if (!width) return
  const scale = mix.resolveSampleTimelineScale()
  mix.setZoomValue((mix.renderZoomLevel.value * width * fraction) / ((end - start) * scale))
  mix.applyRenderZoomImmediate()
  mix.updateTimelineWidth(false)
  await nextTick()
  if (!viewport.isConnected) return
  viewport.scrollLeft =
    TIMELINE_SIDE_PADDING_PX + ((start + end) / 2) * mix.resolveSampleTimelineScale() - width / 2
  mix.timelineScrollLeft.value = viewport.scrollLeft
}

export function fitNewMashupOnOpen(mix: ReturnType<typeof useMixtape>) {
  if (new URLSearchParams(location.search).get('fitArrangement') !== '1') return
  const stop = watchPostEffect(() => {
    if (!mix.timelineViewportWidth.value || !mix.sampleClips.clips.value.length) return
    const end = mix.timelineDurationSec.value
    if (!(end > 0)) return
    stop()
    void zoomToTimelineRange(mix, 0, end, 0.94)
  })
}
