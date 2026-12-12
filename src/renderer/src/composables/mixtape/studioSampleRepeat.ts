import {
  roundSampleSec,
  type MixtapeSampleClip,
  type ArrangementChanges
} from '@shared/mixtapeSampleClips'
import { placeSampleAt } from './mixtapeSampleLinks'

export const MAX_SAMPLE_COPIES = 128
export function sampleRepeatChange(
  clip: MixtapeSampleClip,
  lane: number,
  length: number,
  sourceStart: number | undefined,
  count: number
): ArrangementChanges {
  const result: ArrangementChanges = { positions: [], samples: [] }
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > MAX_SAMPLE_COPIES ||
    !Number.isFinite(length) ||
    length <= 0 ||
    (clip.followOffsetSec !== undefined && sourceStart === undefined)
  )
    return result
  for (let i = 1; i <= count; i++) {
    const id = crypto.randomUUID()
    const start = roundSampleSec(clip.startSec + length * i)
    const after = { ...placeSampleAt(clip, start, sourceStart ?? 0), laneIndex: lane, id }
    result.samples.push({ id, before: null, after })
  }
  return result
}
