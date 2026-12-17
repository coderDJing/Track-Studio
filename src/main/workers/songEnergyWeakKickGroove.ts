import {
  buildGroovePcenSpectrum as buildSharedGroovePcenSpectrum,
  scoreWeakKickGrooveFromPattern,
  type RhythmBeat
} from '../../shared/songEnergyRhythm'
import type { prepareConditionalKickPattern } from './songEnergyKickPattern'
import { FRAME_HOP_SIZE, MEL_BAND_COUNT, SONG_ENERGY_MODEL_SAMPLE_RATE } from './songEnergyMel'

type Mel = {
  frames: ArrayLike<number>
  frameCount: number
}
const WORKER_FRAME_SECONDS = FRAME_HOP_SIZE / SONG_ENERGY_MODEL_SAMPLE_RATE

export function buildGroovePcenSpectrum({ frames, frameCount }: Mel) {
  const result = buildSharedGroovePcenSpectrum({
    frames,
    frameCount,
    melBandCount: MEL_BAND_COUNT,
    frameIntervalSec: WORKER_FRAME_SECONDS
  })
  return { frames: result.frames, frameCount: result.frameCount }
}

export function scoreWeakKickGroove(
  pattern: NonNullable<ReturnType<typeof prepareConditionalKickPattern>>,
  mel: Mel,
  alignedTimes: readonly number[],
  cells: readonly RhythmBeat[],
  includePcen = true
) {
  return scoreWeakKickGrooveFromPattern(
    pattern,
    {
      frames: mel.frames,
      frameCount: mel.frameCount,
      melBandCount: MEL_BAND_COUNT,
      frameIntervalSec: WORKER_FRAME_SECONDS
    },
    alignedTimes,
    cells,
    includePcen
  )
}
