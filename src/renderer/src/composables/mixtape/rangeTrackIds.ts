import type { useMixtape } from '../useMixtape'
import type { TransitionRange } from './transitionPresets'
import { echoTailEnd } from '@shared/mixtapeEchoOut'
import { resolveTrackEchoTiming } from './timelineBeatNavigation'
import { sampleAudibleLength, sampleSourceDuration } from './timelineSampleClips'

export function rangeTrackIds(mix: ReturnType<typeof useMixtape>, range: TransitionRange) {
  const intersects = (start: number, duration: number) =>
    duration > 0 && start < range.end && start + duration > range.start
  const layout = mix.laneTracks.value.flat()
  const durations = new Map(
    layout.map((item) => [item.track.id, mix.resolveTrackDurationSeconds(item.track)])
  )
  const tracks = new Map(layout.map(({ track }) => [track.id, track]))
  return [
    ...layout
      .filter((item) =>
        intersects(
          item.startSec,
          Math.max(
            durations.get(item.track.id)!,
            echoTailEnd(
              resolveTrackEchoTiming(
                item.track,
                item.startSec,
                mix.resolveTrackSourceDurationSeconds
              ),
              durations.get(item.track.id)!
            )
          )
        )
      )
      .map((item) => item.track.id),
    ...mix.sampleClips.clips.value
      .filter((clip) => {
        const track = tracks.get(clip.trackId)
        return intersects(
          clip.startSec,
          sampleAudibleLength(
            clip,
            track && (track.mixOutSec || track.studioCuts?.length || clip.sourceCuts?.length)
              ? sampleSourceDuration(track, mix.resolveTrackDurationSeconds, clip)
              : (durations.get(clip.trackId) ?? 0),
            track?.bpm
          )
        )
      })
      .map((clip) => `sample:${clip.id}`)
  ]
}
