import {
  buildSongGrooveBeats,
  measureSongGroovePattern,
  SONG_GROOVE_WINDOW_BEATS,
  type RhythmBeat
} from './songEnergyGroove'
import type { prepareConditionalKickPattern } from './songEnergyKickPattern'
import {
  FRAME_HOP_SIZE,
  MEL_BAND_COUNT,
  SONG_ENERGY_MODEL_SAMPLE_RATE,
  type buildSongEnergyMelFrames
} from './songEnergyMel'

type Mel = ReturnType<typeof buildSongEnergyMelFrames>

// Per-channel energy normalization on the existing Slaney mel frames.
// https://librosa.org/doc/0.11.0/generated/librosa.pcen.html
export function buildGroovePcenSpectrum({ frames, frameCount }: Mel) {
  if (
    frames.length !== frameCount * MEL_BAND_COUNT ||
    frames.some((value) => !Number.isFinite(value) || value < 0)
  )
    throw new Error('Invalid log-mel power')
  const pcen = new Float32Array(frames.length)
  const smooth = new Float64Array(MEL_BAND_COUNT).fill(1)
  const timeFrames = (0.4 * SONG_ENERGY_MODEL_SAMPLE_RATE) / FRAME_HOP_SIZE
  const b = 2 / (Math.sqrt(1 + 4 * timeFrames ** 2) + 1)
  for (let i = 0; i < frames.length; i++) {
    // Invert the worker's log10(1 + 10000 * melPower) before PCEN magnitude normalization.
    const power = Math.expm1(frames[i] * Math.LN10)
    const magnitude = (Math.sqrt(power) * 2 ** 31) / 100
    const bin = i % MEL_BAND_COUNT
    smooth[bin] += b * (magnitude - smooth[bin])
    pcen[i] = Math.sqrt(2 + magnitude / (smooth[bin] + 1e-6) ** 0.98) - Math.SQRT2
  }
  return { frames: pcen, frameCount }
}

export function scoreWeakKickGroove(
  pattern: NonNullable<ReturnType<typeof prepareConditionalKickPattern>>,
  mel: ReturnType<typeof buildSongEnergyMelFrames>,
  alignedTimes: readonly number[],
  cells: readonly RhythmBeat[],
  includePcen = true
) {
  const baseline = pattern.relaxed
  if (pattern.offbeatWeight < 0.5) return baseline
  const windows = new Map<number, { indices: number[]; sum: number }>()
  baseline.beats.forEach(({ timeSeconds, score }, i) => {
    const gridIndex = pattern.indices.get(timeSeconds)!
    const start = gridIndex - (gridIndex % SONG_GROOVE_WINDOW_BEATS)
    const window = windows.get(start) ?? { indices: [], sum: 0 }
    window.indices.push(i)
    window.sum += score
    windows.set(start, window)
  })
  const combined = baseline.beats.slice()
  let normalized: RhythmBeat[] | undefined
  for (const [start, window] of windows) {
    if (window.indices.length !== SONG_GROOVE_WINDOW_BEATS) continue
    const headroom = 1 - window.sum / (SONG_GROOVE_WINDOW_BEATS * 50)
    if (headroom <= 0) continue
    const end = start + SONG_GROOVE_WINDOW_BEATS
    const repetition = measureSongGroovePattern(cells.slice(start, end))!.regularity
    let combinedRepetition = repetition
    if (includePcen) {
      normalized ??= Array.from(
        buildSongGrooveBeats(buildGroovePcenSpectrum(mel), alignedTimes).values()
      )
      const pcen = measureSongGroovePattern(normalized.slice(start, end))!.regularity
      combinedRepetition = (repetition + pcen) / 2
    }
    for (const i of window.indices) {
      const { timeSeconds, score } = baseline.beats[i]
      const budget = 12 * headroom * (1 - score / 100)
      combined[i] = { timeSeconds, score: score + budget * combinedRepetition }
    }
  }
  return {
    beats: combined,
    score: combined.reduce((sum, beat) => sum + beat.score, 0) / combined.length
  }
}
