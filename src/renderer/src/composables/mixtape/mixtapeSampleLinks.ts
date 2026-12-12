import { computed } from 'vue'
import { refreshQuantizedSample } from './studioSampleQuantize'
import {
  STUDIO_INPUT_LANE,
  roundSampleSec,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import { sampleTimelineEnd } from './timelineSampleClips'
import type { MixtapeTrack, TimelineTrackLayout, TimelineLayoutSnapshot } from './types'

export const sampleAnchorId = (clip: MixtapeSampleClip) => clip.followTrackId ?? clip.trackId

type Layout = Pick<TimelineTrackLayout, 'startSec' | 'track' | 'laneIndex'>
export function sampleLinkTarget(
  clip: MixtapeSampleClip,
  layout: Layout[],
  durationOf: (track: MixtapeTrack) => number,
  onlyTransition = false
) {
  if (!onlyTransition && clip.followOffsetSec !== undefined)
    return layout.find((item) => item.track.id === sampleAnchorId(clip))
  const active = layout.filter(
    (item) =>
      item.startSec <= clip.startSec && item.startSec + durationOf(item.track) > clip.startSec
  )
  const overlap = new Set(active.map((item) => item.laneIndex)).size >= 2
  if (!overlap && onlyTransition) return
  if (!overlap && clip.trackId) return layout.find((item) => item.track.id === clip.trackId)
  return active.sort(
    (a, b) =>
      b.startSec - a.startSec || b.track.mixOrder - a.track.mixOrder || b.laneIndex - a.laneIndex
  )[0]
}
export function linkIncomingSample(
  clip: MixtapeSampleClip,
  layout: Layout[],
  durationOf: (track: MixtapeTrack) => number
) {
  if (clip.laneIndex === STUDIO_INPUT_LANE) return clip
  const target = sampleLinkTarget(clip, layout, durationOf, true)
  if (!target) return clip
  const next = { ...clip, followOffsetSec: roundSampleSec(clip.startSec - target.startSec) }
  if (target.track.id === clip.trackId) delete next.followTrackId
  else next.followTrackId = target.track.id
  return next
}

export function sampleSourceStarts(layout: TimelineTrackLayout[]) {
  return new Map(layout.map((item) => [item.track.id, item.startSec]))
}

export function positionLinkedSamples(
  clips: MixtapeSampleClip[],
  starts: ReadonlyMap<string, number>
) {
  if (!clips.some((clip) => clip.followOffsetSec !== undefined)) return clips
  return clips.map((clip) => {
    const source = starts.get(sampleAnchorId(clip))
    if (clip.followOffsetSec === undefined || source === undefined) return clip
    const startSec = roundSampleSec(Math.max(0, source + clip.followOffsetSec))
    return startSec === clip.startSec ? clip : refreshQuantizedSample({ ...clip, startSec })
  })
}

export function placeSampleAt(clip: MixtapeSampleClip, time: number, sourceStart: number) {
  const startSec = roundSampleSec(Math.max(0, time))
  return clip.followOffsetSec === undefined
    ? { ...clip, startSec }
    : { ...clip, startSec, followOffsetSec: roundSampleSec(startSec - sourceStart) }
}

export function toggleSampleLink(
  clip: MixtapeSampleClip,
  sourceStart: number,
  anchor = clip.trackId
): MixtapeSampleClip {
  if (clip.followOffsetSec === undefined)
    return {
      ...clip,
      ...(anchor !== clip.trackId ? { followTrackId: anchor } : {}),
      followOffsetSec: roundSampleSec(clip.startSec - sourceStart)
    }
  const detached = { ...clip }
  delete detached.followTrackId
  delete detached.followOffsetSec
  return detached
}

export function createSampleArrangement(options: {
  clips: () => MixtapeSampleClip[]
  layout: (withSamples: boolean) => TimelineLayoutSnapshot
  lanes: () => number[]
  durationOf: (track: MixtapeTrack) => number
}) {
  const trackLayout = computed(() => options.layout(false))
  const sourceStarts = computed<ReadonlyMap<string, number>>((previous) => {
    const layout = trackLayout.value.layout
    if (
      previous?.size === layout.length &&
      layout.every((item) => previous.get(item.track.id) === item.startSec)
    )
      return previous
    return sampleSourceStarts(layout)
  })
  const arrangedSamples = computed(() => {
    const clips = options.clips()
    return clips.length ? positionLinkedSamples(clips, sourceStarts.value) : clips
  })
  const sampleEnd = computed(() =>
    arrangedSamples.value.length
      ? sampleTimelineEnd(
          arrangedSamples.value,
          trackLayout.value.layout.map((item) => item.track),
          options.durationOf
        )
      : 0
  )
  const timelineLayout = computed(() => options.layout(true))
  const laneTracks = computed(() =>
    options
      .lanes()
      .map((index) => timelineLayout.value.layout.filter((item) => item.laneIndex === index))
  )
  return { arrangedSamples, sampleEnd, timelineLayout, laneTracks }
}
