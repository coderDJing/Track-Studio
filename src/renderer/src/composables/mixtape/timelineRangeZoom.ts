import { nextTick, watchPostEffect } from 'vue'
import { RENDER_ZOOM_STEP, TIMELINE_END_EXTENSION_PX, TIMELINE_SIDE_PADDING_PX } from './constants'
import type { useMixtape } from '../useMixtape'

export async function zoomToTimelineRange(
  mix: ReturnType<typeof useMixtape>,
  start: number,
  end: number,
  fraction?: number
) {
  const viewport = mix.timelineScrollRef.value?.osInstance()?.elements().viewport
  if (!viewport || !(end > start)) return
  const width = viewport.clientWidth
  if (!width) return
  if (fraction !== undefined) {
    const scale = mix.resolveSampleTimelineScale()
    mix.setZoomValue((mix.renderZoomLevel.value * width * fraction) / ((end - start) * scale))
    mix.applyRenderZoomImmediate()
    mix.updateTimelineWidth(false)
  }
  await nextTick()
  if (!viewport.isConnected) return
  viewport.scrollLeft =
    TIMELINE_SIDE_PADDING_PX + ((start + end) / 2) * mix.resolveSampleTimelineScale() - width / 2
  mix.timelineScrollLeft.value = viewport.scrollLeft
}

export function fitTimelineProject(mix: ReturnType<typeof useMixtape>) {
  const width = mix.timelineViewportWidth.value
  const end = mix.timelineDurationSec.value
  if (!width || !(end > 0)) return
  const usableWidth = width - 2 * TIMELINE_SIDE_PADDING_PX - TIMELINE_END_EXTENSION_PX - 1
  const roundingRoom =
    (end * mix.resolveSampleTimelineScale() * RENDER_ZOOM_STEP) / (2 * mix.renderZoomLevel.value)
  mix.suspendFollowPlayhead()
  return zoomToTimelineRange(mix, 0, end, Math.max(1, usableWidth - roundingRoom) / width)
}

export function fitArrangementOnOpen(mix: ReturnType<typeof useMixtape>, studio: boolean) {
  if (new URLSearchParams(location.search).get('fitArrangement') !== '1') return
  const stop = watchPostEffect(() => {
    const hasArrangement = studio
      ? mix.tracks.value.length > 0
      : mix.sampleClips.clips.value.length > 0
    if (!mix.timelineViewportWidth.value || !hasArrangement) return
    const end = mix.timelineDurationSec.value
    if (!(end > 0)) return
    stop()
    void zoomToTimelineRange(mix, 0, end, 0.94)
  })
}
