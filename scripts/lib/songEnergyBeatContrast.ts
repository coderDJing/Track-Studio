import { buildKickPowerEnvelope } from '../../src/main/workers/songEnergyKickDrive'
import { SONG_ENERGY_ANALYSIS_SAMPLE_RATE } from '../../src/main/workers/songEnergyMel'

type BeatContrast = {
  onBeatDb: number
  pulseDb: number
  alignedFraction: number
  beats: number
}

const median = (values: number[]) => {
  values.sort((a, b) => a - b)
  const middle = Math.floor(values.length / 2)
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
}

/**
 * Diagnostic for fixed-grid, 32 kHz mono audio. Reuse the raw 35–150 Hz
 * envelope, without gain normalization, grid refinement or model scores.
 * A negative contrast can indicate syncopation or a misplaced grid.
 */
export function measureBeatContrast(
  pcm: Float32Array,
  grid: { bpm: number; firstBeatMs: number }
): BeatContrast | null {
  const { bpm, firstBeatMs } = grid
  if (!Number.isFinite(bpm) || bpm < 20 || bpm > 300 || !Number.isFinite(firstBeatMs)) return null
  for (let i = 0; i < pcm.length; i++) {
    if (!Number.isFinite(pcm[i])) return null
  }
  const {
    frameMs,
    lowCumulativePower: low,
    wideCumulativePower: wide
  } = buildKickPowerEnvelope(pcm, SONG_ENERGY_ANALYSIS_SAMPLE_RATE)
  const period = 60000 / bpm / frameMs
  const anchor = (firstBeatMs / frameMs) % period
  // Use equal windows starting 24 ms early. At high tempos shorten the
  // 120 ms window so even rounded half-beat positions cannot overlap.
  const lead = Math.round(24 / frameMs)
  const length = Math.min(Math.round(120 / frameMs), Math.floor(period / 2))
  const cycles = []
  for (let beat = 0; ; beat++) {
    const at = anchor + beat * period
    const start = Math.round(at) - lead
    if (start < 0) continue
    const end = Math.round(anchor + (beat + 1) * period) - lead
    if (end >= wide.length) break
    // Do not count a silent beat whose lead-in only contains the tail of
    // the preceding beat. Start this test at the first whole on-beat frame.
    const first = Math.ceil(at)
    if (wide[end] - wide[first] <= (end - first) * 1e-10) continue
    const energy = wide[end] - wide[start]
    const half = Math.round(at + 0.5 * period) - lead
    cycles.push({
      power: energy / (end - start),
      energy,
      frames: end - start,
      on: (low[start + length] - low[start]) / length,
      off: (low[half + length] - low[half]) / length
    })
  }
  if (cycles.length < 8) return null
  // Remove near-silence relative to the 90th percentile of non-silent
  // broadband beats. Retain active beats even when they contain no bass.
  const ordered = cycles.map((c) => c.power).sort((a, b) => a - b)
  const threshold = ordered[Math.floor((ordered.length - 1) * 0.9)] * 1e-3
  const active = cycles.filter((c) => c.power >= threshold)
  if (active.length < 8) return null
  const reference =
    active.reduce((sum, c) => sum + c.energy, 0) / active.reduce((sum, c) => sum + c.frames, 0)
  // The relative floor keeps ratios finite even for an empty half-beat.
  const db = (power: number) => 10 * Math.log10(Math.max(1e-5, power / reference))
  const levels = active.map((c) => db(c.on))
  const contrasts = active.map((c, i) => levels[i] - db(c.off))
  const aligned = contrasts.filter((contrast, i) => contrast >= 3 && levels[i] >= -20)
  return {
    onBeatDb: median(levels),
    pulseDb: median(contrasts),
    alignedFraction: aligned.length / active.length,
    beats: active.length
  }
}
