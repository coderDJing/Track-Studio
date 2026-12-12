import { pitchMode, trackPitchMessage } from '@shared/mixtapeTrackPitch'
import {
  createSongBeatGridMapV2FromFixedGrid,
  createSongBeatGridRuntimeV2
} from '@shared/songBeatGridMapV2'
import type { TransportPlaybackSequence } from './timelineTransportPlaybackSequence'
import type { SerializedTrackTempoSnapshot } from './types'

type PitchSource = Parameters<typeof trackPitchMessage>[0] & {
  tempoSnapshot?: Pick<
    SerializedTrackTempoSnapshot,
    | 'sourceBeatGridMap'
    | 'gridSourceBpm'
    | 'firstBeatSourceSec'
    | 'sourceDurationSec'
    | 'downbeatBeatOffset'
  >
  windowOrigin?: number
  playbackSequence?: Pick<TransportPlaybackSequence, 'segments'>
}

// Both the worker and the live source address the concatenated plan buffer for
// loops/cuts. A single clip still seeks directly in the source (or stem window).
export function transportPitchMessage(entry: PitchSource) {
  const pitch = trackPitchMessage(entry)
  const grid = entry.tempoSnapshot
  if (pitchMode(entry) !== 'slice' || !grid) return pitch
  const map =
    grid.sourceBeatGridMap ??
    createSongBeatGridMapV2FromFixedGrid({
      bpm: grid.gridSourceBpm,
      firstBeatMs: grid.firstBeatSourceSec * 1000,
      downbeatBeatOffset: grid.downbeatBeatOffset
    })
  const runtime = createSongBeatGridRuntimeV2(map, grid.sourceDurationSec)
  if (!runtime) throw new Error('MIXTAPE_SLICE_GRID_MISSING')
  const segments = entry.playbackSequence?.segments
  const bounds: number[] = [0]
  function add(sec: number) {
    if (sec > bounds[bounds.length - 1] + 0.00005) bounds.push(sec)
  }
  if (segments && segments.length > 1) {
    for (const segment of segments) {
      add(segment.planStartSec)
      for (const line of runtime.lines) {
        if (line.sec >= segment.sourceEndSec) break
        if (line.sec > segment.sourceStartSec)
          add(segment.planStartSec + line.sec - segment.sourceStartSec)
      }
    }
  } else {
    for (const line of runtime.lines) add(line.sec - (entry.windowOrigin ?? 0))
  }
  return { ...pitch, slices: bounds }
}
