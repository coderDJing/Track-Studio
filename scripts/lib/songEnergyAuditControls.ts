import {
  SONG_ENERGY_ANALYSIS_SAMPLE_RATE as sampleRate,
  collectActivePatchStarts,
  normalizeEnergyInputLevel,
  normalizeSongEnergyBeatGrid
} from '../../src/main/workers/songEnergyModel'
import {
  extractSongEnergyFeatureSequence,
  getSongEnergyMelFrameCount
} from '../../src/main/workers/songEnergyMel'
import {
  scoreSongEnergyFeatures,
  type SongEnergyFeatureSequence
} from '../../src/shared/songEnergyScoring'
import type { SongEnergyBeatTimeline } from '../../src/shared/songEnergyBeatGrid'
import { buildDriveComparison } from './songEnergyComparison'

type Grid = { bpm: number; firstBeatMs: number }
export type LevelCandidate = (raw: Float32Array) => Float32Array
type Observation = {
  energy: number
  drive: number
  groove: number
  floor: number
  confidence: number
  kick: number
}

export type EnergyControls = {
  durationSec: number
  startSec: number
  observations: Record<string, Observation>
  previous: Record<string, Observation>
}

const gain = 10 ** (-12 / 20)
const clipBeats = 128
const phraseBeats = 16

const normalize = (raw: Float32Array) =>
  normalizeEnergyInputLevel(raw, [0.22, 2.5], sampleRate).samples

const prepareFeatures = (rawSamples: Float32Array, samples = normalize(rawSamples)) => {
  const frameCount = getSongEnergyMelFrameCount(samples.length, sampleRate)
  const activePatchStarts = collectActivePatchStarts(samples, frameCount, sampleRate)
  if (!activePatchStarts.length) return null
  return extractSongEnergyFeatureSequence({
    normalizedSamples: samples,
    rawSamples,
    sampleRate,
    activePatchStarts
  })
}

const observe = (
  features: SongEnergyFeatureSequence,
  grid: Grid,
  version: 18 | 19
): Observation | null => {
  let kick: number | undefined
  const result = scoreSongEnergyFeatures(features, grid, {
    version,
    onKickDriveEvidence: (evidence) => {
      kick = evidence.score
    }
  })
  if (!result || kick === undefined) return null
  const {
    drivingScore: drive,
    grooveScore: groove,
    dancefloorScore: floor,
    confidence
  } = result.analysis
  if (drive === undefined || groove === undefined || floor === undefined) return null
  const observation = { energy: result.energyScore, drive, groove, floor, confidence, kick }
  return Object.values(observation).every(Number.isFinite) ? observation : null
}

function prepareComparison(raw: Float32Array, candidate?: LevelCandidate) {
  const production = prepareFeatures(raw)
  if (!production) return null
  const changed = candidate ? prepareFeatures(raw, candidate(raw)) : production
  if (!changed) return null
  return (grid: Grid) => {
    // Default audit compares v18 to v19. For normalization experiments leave
    // scoring fixed at v19 and vary just the level of the analysis input.
    const before = observe(production, grid, candidate ? 19 : 18)
    const after = observe(changed, grid, 19)
    return before && after ? { before, after } : null
  }
}

export function compareEnergyLevels(raw: Float32Array, grid: Grid, candidate: LevelCandidate) {
  return prepareComparison(raw, candidate)?.(grid) ?? null
}

// Filtering in both directions keeps transients aligned with the original beat grid.
const lowPass = (pcm: Float32Array, hz: number) => {
  const alpha = 1 - Math.exp((-2 * Math.PI * hz) / sampleRate)
  const band = new Float32Array(pcm.length)
  let level = pcm[0]
  for (let i = 0; i < pcm.length; i += 1) {
    level += alpha * (pcm[i] - level)
    band[i] = level
  }
  for (let i = pcm.length - 1; i >= 0; i -= 1) {
    level += alpha * (band[i] - level)
    band[i] = level
  }
  return band
}

/** Reduce the 150 Hz low-pass component by 12 dB, leaving the source untouched. */
export function attenuateBass(pcm: Float32Array): Float32Array {
  const cut = lowPass(pcm, 150)
  for (let i = 0; i < pcm.length; i += 1) {
    cut[i] = pcm[i] + (gain - 1) * cut[i]
  }
  return cut
}

// Apply the same linear EQ after the original gain. Raw kick evidence still
// comes from the filtered, unnormalized PCM, exactly as in the paired run.
export function bassAtOriginalGain(
  pcm: Float32Array,
  lowCut: Float32Array,
  grid: SongEnergyBeatTimeline
) {
  const sequence = prepareFeatures(lowCut, attenuateBass(normalize(pcm)))
  if (!sequence) return null
  return scoreSongEnergyFeatures(sequence, grid, { version: 19 })?.energyScore ?? null
}

// A proxy for on-beat low-frequency attacks, not an isolated kick stem. The same
// gain as lowCut ramps in from -12 ms and releases from +80 ms to +120 ms.
const cutBeatAttacks = (pcm: Float32Array, lowCut: Float32Array, grid: Grid) => {
  const cut = pcm.slice()
  const samplesPerBeat = (60 * sampleRate) / grid.bpm
  for (let beat = 0; beat < clipBeats; beat += 1) {
    const at = (grid.firstBeatMs * sampleRate) / 1000 + beat * samplesPerBeat
    const start = Math.max(0, Math.ceil(at - 0.012 * sampleRate))
    const end = Math.min(pcm.length, Math.ceil(at + 0.12 * sampleRate))
    for (let i = start; i < end; i += 1) {
      const t = (i - at) / sampleRate
      const weight = Math.min(1, 1 + t / 0.012, (0.12 - t) / 0.04)
      cut[i] = pcm[i] + (lowCut[i] - pcm[i]) * weight
    }
  }
  return cut
}

// Both speed ratios are exact multiples of 1/20. Precompute the 20 fractional
// delays of a Blackman-windowed sinc, limiting the passband before downsampling.
// This changes pitch as well as tempo, so it cannot isolate a pure BPM effect.
const changeSpeed = (pcm: Float32Array, step: 19 | 21) => {
  const phases = 20
  const radius = 16
  const cutoff = 0.46 / Math.max(1, step / phases)
  const bank = Array.from({ length: phases }, (_, phase) => {
    const taps = new Float64Array(radius * 2)
    let sum = 0
    for (let j = 0; j < taps.length; j += 1) {
      const x = Math.PI * (j + 1 - radius - phase / phases)
      const window = 0.42 + 0.5 * Math.cos(x / radius) + 0.08 * Math.cos((2 * x) / radius)
      taps[j] = window * (x === 0 ? 2 * cutoff : Math.sin(2 * cutoff * x) / x)
      sum += taps[j]
    }
    return taps.map((tap) => tap / sum)
  })
  const out = new Float32Array(Math.round((pcm.length * phases) / step))
  for (let i = 0; i < out.length; i += 1) {
    const pos = i * step
    const taps = bank[pos % phases]
    const first = Math.floor(pos / phases) + 1 - radius
    const end = Math.min(taps.length, pcm.length - first)
    let value = 0
    for (let j = Math.max(0, -first); j < end; j += 1) value += taps[j] * pcm[first + j]
    out[i] = value
  }
  return out
}

/** Compare a complete central 128-beat excerpt. Incomplete sets are excluded as a unit. */
export async function runEnergyControls(
  pcm: Float32Array,
  grid: Grid,
  candidate?: LevelCandidate
): Promise<EnergyControls | null> {
  const fixed = normalizeSongEnergyBeatGrid(grid.bpm, grid.firstBeatMs)
  if (!fixed || fixed.bpm <= 1) return null
  const { bpm } = fixed
  const samplesPerBeat = (60 * sampleRate) / bpm
  const spare = pcm.length - Math.round(clipBeats * samplesPerBeat)
  if (spare < 0) return null

  const excerptStartPhrase = Math.round(spare / (2 * phraseBeats * samplesPerBeat))
  const clip = buildDriveComparison(pcm, {
    bpm,
    firstBeatMs: fixed.firstBeatMs % (60000 / bpm),
    excerptStartPhrase
  })
  const { excerpt } = clip
  for (let i = 0; i < excerpt.length; i += 1) {
    if (!Number.isFinite(excerpt[i])) return null
  }
  // Rounding the clip start to a sample can place the anchor < 1 sample before
  // zero. Keep this beat instead of allowing normalization to skip a whole beat.
  const firstBeatMs = Math.max(0, clip.grid.firstBeatMs)
  const anchor = { bpm, firstBeatMs }
  const observations: EnergyControls['observations'] = {}
  const previous: EnergyControls['previous'] = {}
  const compare = (
    key: string,
    sequence: NonNullable<ReturnType<typeof prepareComparison>>,
    timeline: Grid
  ) => {
    const pair = sequence(timeline)
    if (!pair) return false
    observations[key] = pair.after
    previous[key] = pair.before
    return true
  }
  const features = prepareComparison(excerpt, candidate)
  if (!features) return null
  for (const [key, tempo] of Object.entries({
    baseline: bpm,
    minusOneBpm: bpm - 1,
    plusOneBpm: bpm + 1,
    halfTempo: bpm / 2,
    doubleTempo: bpm * 2
  })) {
    if (!compare(key, features, { bpm: tempo, firstBeatMs })) return null
  }

  const record = (key: string, samples: Float32Array, timeline = anchor) => {
    const changed = prepareComparison(samples, candidate)
    return changed && compare(key, changed, timeline)
  }
  if (
    !record(
      'minus12Db',
      excerpt.map((value) => value * gain)
    )
  )
    return null
  if (!record('dip6Db', clip.attenuated)) return null
  const lowCut = attenuateBass(excerpt)
  if (!record('kickCut', cutBeatAttacks(excerpt, lowCut, anchor))) return null
  if (!record('lowCut', lowCut)) return null
  const trebleCut = lowPass(excerpt, 4500)
  for (let i = 0; i < excerpt.length; i += 1) {
    trebleCut[i] += gain * (excerpt[i] - trebleCut[i])
  }
  if (!record('highCut', trebleCut)) return null

  // Preserve both phase and 16-beat boundaries, including fractional sample offsets.
  const phraseSamples = phraseBeats * samplesPerBeat
  const pad = Math.ceil(phraseSamples)
  const padded = new Float32Array(pad + excerpt.length)
  padded.set(excerpt, pad)
  const shifted = { bpm, firstBeatMs: firstBeatMs + ((pad - phraseSamples) * 1000) / sampleRate }
  if (!record('padding', padded, shifted)) return null
  for (const step of [19, 21] as const) {
    const key = step === 19 ? 'speedMinus5Pct' : 'speedPlus5Pct'
    const ratio = step / 20
    const adjustedGrid = { bpm: bpm * ratio, firstBeatMs: firstBeatMs / ratio }
    if (!record(key, changeSpeed(excerpt, step), adjustedGrid)) return null
  }
  return {
    durationSec: excerpt.length / sampleRate,
    startSec: (excerpt.byteOffset - pcm.byteOffset) / Float32Array.BYTES_PER_ELEMENT / sampleRate,
    observations,
    previous
  }
}
