import { SONG_ENERGY_ANALYSIS_SAMPLE_RATE as rate } from '../../src/main/workers/songEnergyModel'
import { buildKickPowerEnvelope } from '../../src/main/workers/songEnergyKickDrive'

// Gain references for the offline v20 experiment. The three development
// demos had 7–10% of broadband power in this particular measurement filter.
// The filter never changes the spectrum of the signal passed to the scorer.
export const levelExperiments = {
  limit: { referenceShare: 0.1, maxBoostDb: 0, maxReductionDb: 6 },
  balanced: { referenceShare: 0.08, maxBoostDb: 4, maxReductionDb: 6 },
  guarded: { referenceShare: 0.08, maxBoostDb: 2, maxReductionDb: 6 }
} as const
export type LevelExperiment = keyof typeof levelExperiments
const slow = 1 - Math.exp((-2 * Math.PI * 350) / rate)
const fast = 1 - Math.exp((-2 * Math.PI * 4000) / rate)

// A small midrange share alone can indicate a sustained sub or very bright
// percussion. Allow extra gain only when the bass has local peaks throughout
// active audio. This measures modulation, not tempo or alignment to a grid.
function bassModulation(raw: Float32Array, gate: number) {
  const {
    lowCumulativePower: low,
    wideCumulativePower: wide,
    frameMs
  } = buildKickPowerEnvelope(raw, rate)
  const bin = Math.round(64 / frameMs)
  const span = 8 * bin
  let active = 0
  let evidence = 0
  for (let end = span; end < wide.length; end += span / 2) {
    const start = end - span
    const full = wide[end] - wide[start]
    if (full <= 0 || full / span < gate) continue
    active++
    const bass = low[end] - low[start]
    if (bass <= 0) continue
    let peak = 0
    for (let i = start; i < end; i += bin) peak = Math.max(peak, low[i + bin] - low[i])
    const crestDb = 10 * Math.log10((8 * peak) / bass)
    evidence += Math.min(1, bass / (0.12 * full)) * Math.min(1, Math.max(0, (crestDb - 1.5) / 4.5))
  }
  return active ? evidence / active : 0
}

export function measureCandidateLevel(raw: Float32Array, mode: LevelExperiment = 'limit') {
  const { referenceShare, maxBoostDb, maxReductionDb } = levelExperiments[mode]
  const hop = rate / 10
  const wide = new Float64Array(Math.floor(raw.length / hop))
  const mid = new Float64Array(wide.length)
  let low1 = 0
  let low2 = 0
  let high1 = 0
  let high2 = 0
  let peak = 0
  let power = 0
  let reference = 0
  let index = 0
  let boundary = hop
  for (let i = 0; i < raw.length; i++) {
    const x = raw[i]
    if (!Number.isFinite(x)) throw new Error('无效的音频采样')
    peak = Math.max(peak, Math.abs(x))
    // Two high-pass stages followed by two low-pass stages.
    low1 += slow * (x - low1)
    const residual = x - low1
    low2 += slow * (residual - low2)
    high1 += fast * (residual - low2 - high1)
    high2 += fast * (high1 - high2)
    power += x * x
    reference += high2 * high2
    if (i + 1 === boundary) {
      wide[index] = power / hop
      mid[index++] = reference / hop
      power = 0
      reference = 0
      boundary += hop
    }
  }

  // The same 400 ms windows and broadband gate as v19, with one set of
  // accepted windows for both measurements. Tail samples still affect peak.
  const block = (values: Float64Array, i: number) =>
    (values[i] + values[i + 1] + values[i + 2] + values[i + 3]) / 4
  let active = 0
  let total = 0
  for (let i = 0; i + 3 < wide.length; i++) {
    const value = block(wide, i)
    if (value > 1e-10) {
      total += value
      active++
    }
  }
  if (!active) return { peak, share: 0, reductionDb: 0, gain: peak > 0.98 ? 0.98 / peak : 1 }
  const gate = (total * 0.1) / active
  let accepted = 0
  let wideSum = 0
  let midSum = 0
  for (let i = 0; i + 3 < wide.length; i++) {
    const value = block(wide, i)
    if (value <= 1e-10 || value < gate) continue
    wideSum += value
    midSum += block(mid, i)
    accepted++
  }
  const share = midSum / wideSum
  const boost =
    mode === 'guarded' && share < referenceShare
      ? maxBoostDb * bassModulation(raw, gate)
      : maxBoostDb
  const reductionDb = Math.min(
    maxReductionDb,
    Math.max(boost === 0 ? 0 : -boost, 10 * Math.log10(share / referenceShare))
  )
  const broadband = 10 ** (-18 / 20) / Math.sqrt(wideSum / accepted)
  const guarded = mode === 'guarded'
  // The v19 floor applies to broadband leveling. Applying it again after the
  // midrange trim clips only the louder copy of an otherwise identical pair.
  // Keep the absolute ceiling and peak protection on the final gain.
  const requested = guarded
    ? Math.max(0.22, broadband) * 10 ** (-reductionDb / 20)
    : Math.max(0.22, 10 ** ((-18 - reductionDb) / 20) / Math.sqrt(wideSum / accepted))
  const safe = Math.min(0.98 / peak, 2.5, requested)
  const gain = !guarded && Math.abs(safe - 1) < 0.01 && peak <= 0.98 ? 1 : safe
  return { peak, share, reductionDb, gain }
}

export function normalizeCandidateLevel(raw: Float32Array, mode: LevelExperiment = 'limit') {
  const { gain } = measureCandidateLevel(raw, mode)
  if (gain === 1) return raw
  const samples = new Float32Array(raw.length)
  for (let i = 0; i < raw.length; i++) samples[i] = raw[i] * gain
  return samples
}
