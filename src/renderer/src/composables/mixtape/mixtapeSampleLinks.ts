import { computed } from 'vue'
import { roundSampleSec, type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { sampleTimelineEnd } from './timelineSampleClips'
import type { MixtapeTrack, TimelineTrackLayout, TimelineLayoutSnapshot } from './types'

export function sampleSourceStarts(layout: TimelineTrackLayout[]) {
  return new Map(layout.map((item) => [item.track.id, item.startSec]))
}

export function positionLinkedSamples(
  clips: MixtapeSampleClip[],
  starts: ReadonlyMap<string, number>
) {
  if (!clips.some((clip) => clip.followOffsetSec !== undefined)) return clips
  return clips.map((clip) => {
    const source = starts.get(clip.trackId)
    if (clip.followOffsetSec === undefined || source === undefined) return clip
    const startSec = roundSampleSec(Math.max(0, source + clip.followOffsetSec))
    return startSec === clip.startSec ? clip : { ...clip, startSec }
  })
}

export function placeSampleAt(clip: MixtapeSampleClip, time: number, sourceStart: number) {
  const startSec = roundSampleSec(Math.max(0, time))
  return clip.followOffsetSec === undefined
    ? { ...clip, startSec }
    : { ...clip, startSec, followOffsetSec: roundSampleSec(startSec - sourceStart) }
}

export function toggleSampleLink(clip: MixtapeSampleClip, sourceStart: number): MixtapeSampleClip {
  if (clip.followOffsetSec === undefined)
    return { ...clip, followOffsetSec: roundSampleSec(clip.startSec - sourceStart) }
  const detached = { ...clip }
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
