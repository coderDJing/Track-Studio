import { resolveSongEnergyBeatTimeline } from './songEnergyBeatGrid'
import type { SongEnergyFeatureSequence } from './songEnergyScoring'

type Timeline = NonNullable<ReturnType<typeof resolveSongEnergyBeatTimeline>>
type Attack = { sec: number; strength: number }
type Pulse = { bpm: number; firstSec: number }
type Fit = Pulse & { match: number }

const MATCH_RADIUS = 0.036
const MIN_MATCH = 0.34
const OCTAVE_MARGIN = 0.04

// 只允许调整等间距的完整网格。多段变速、断点和显式跳拍都按来源保留。
const isUniformGrid = (timeline: Timeline, period: number) => {
  const { beatTimes, beatLines } = timeline
  for (let i = 1; i < beatTimes.length; i++) {
    if (Math.abs(beatTimes[i] - beatTimes[i - 1] - period) > 0.000002) return false
    if (beatLines && beatLines[i].beatOrdinal !== beatLines[i - 1].beatOrdinal + 1) return false
  }
  return true
}

// 比较起音前后各 40 ms 的低音，宽带起音只增强已有的低频瞬态。
// 对持续低音和长尾做抑制，限制单次重击的投票权，分数与输入增益无关。
const collectAttacks = (features: SongEnergyFeatureSequence): Attack[] => {
  const envelope = features.kickEnvelope
  if (!envelope || !(envelope.frameMs > 0)) return []
  const low = envelope.lowCumulativePower
  const step = envelope.frameMs / 1000
  const span = Math.max(1, Math.round(0.04 / step))
  const peaks: Attack[] = []
  let previous = 0
  let current = 0
  for (let i = span; i + span < low.length; i++) {
    const before = Math.sqrt(Math.max(0, low[i] - low[i - span]))
    const after = Math.sqrt(Math.max(0, low[i + span] - low[i]))
    const next = Math.max(0, after - 1.35 * before)
    if (current > previous && current >= next) {
      const sec = (i - 1) * step
      const frame = Math.round(sec / features.frameIntervalSec)
      let flux = 0
      for (let f = frame - 2; f <= frame + 1; f++) {
        flux = Math.max(flux, Number(features.onsetFlux[f]) || 0)
      }
      const strength = current * (0.5 + Math.min(1, flux * 2.5))
      const last = peaks.at(-1)
      if (!last || sec - last.sec >= 0.09) peaks.push({ sec, strength })
      else if (strength > last.strength) peaks[peaks.length - 1] = { sec, strength }
    }
    previous = current
    current = next
  }
  if (peaks.length < 24) return []
  const ordered = peaks.map((p) => p.strength).sort((a, b) => b - a)
  // 以每秒一次的强起音作标尺。稀疏慢拍下限制增益，避免将衰减尾音放大到满权重。
  const peakAt = (rate: number) =>
    ordered[Math.min(ordered.length - 1, Math.floor(features.durationSec * rate))]
  const reference = Math.max(peakAt(1), peakAt(0.5) * 0.5)
  const wide = envelope.wideCumulativePower
  const widePower = wide[wide.length - 1] / (wide.length - 1)
  if (!(reference > 0.05 * Math.sqrt(widePower * span))) return []
  for (const peak of peaks) peak.strength = Math.min(1, peak.strength / reference)
  return peaks.filter((p) => p.strength >= 0.22)
}

const wrap = (sec: number, period: number) => sec - period * Math.round(sec / period)

// 倍速下随机瞬态落入拍点附近的机会也翻倍。扣除随机命中期望后，按拍点数
// 与总瞬态强度联合归一，略优先拍点命中精度，避免靠增加空拍来提升召回率。
const pulseMatch = (hits: number, mass: number, duration: number, period: number) => {
  const chance = (mass * 2 * MATCH_RADIUS) / period
  return (hits - chance) / (0.6 * (duration / period) + 0.4 * mass)
}

// 用直方图搜索相位，不重跑律动、底鼓或综合评分，避免用评分反推网格。
const findPulse = (attacks: Attack[], mass: number, duration: number, center: number): Fit => {
  const best: Fit = { bpm: center, firstSec: 0, match: 0 }
  // ±1 BPM 内搜索，按全曲累计漂移约 30 ms 取样，长录音限制计算量。
  const steps = Math.min(256, Math.ceil(duration / (center * 0.03)))
  const bins = new Float64Array(Math.ceil(60 / (center - 1) / 0.012))
  for (let i = -steps; i <= steps; i++) {
    const bpm = center + i / steps
    const period = 60 / bpm
    const n = Math.round(period / 0.012)
    bins.fill(0)
    for (const attack of attacks) {
      const index = Math.round((attack.sec / period) * n) % n
      bins[index] += attack.strength
    }
    for (let j = 0; j < n; j++) {
      let hits = bins[j]
      for (let d = 1; d <= 3; d++) {
        const weight = d === 1 ? 0.94 : d === 2 ? 0.8 : 0.35
        hits += weight * (bins[(j + n - d) % n] + bins[(j + d) % n])
      }
      const match = pulseMatch(hits, mass, duration, period)
      if (match > best.match) {
        best.bpm = bpm
        best.firstSec = (j * period) / n
        best.match = match
      }
    }
  }
  // 直方图只用于快速定位，候选之间的比较统一按原始时间戳复核。
  best.match = measureSupport(attacks, duration, best).match
  return best
}

const measureSupport = (attacks: Attack[], duration: number, fit: Pulse) => {
  const period = 60 / fit.bpm
  const matched = [0, 0, 0]
  let mass = 0
  for (const attack of attacks) {
    mass += attack.strength
    if (Math.abs(wrap(attack.sec - fit.firstSec, period)) > MATCH_RADIUS) continue
    const section = Math.min(2, Math.floor((3 * attack.sec) / duration))
    matched[section] += attack.strength
  }
  const beatCount = duration / period
  const match = pulseMatch(matched[0] + matched[1] + matched[2], mass, duration, period)
  const sections = matched.filter((hits) => hits >= (beatCount / 3) * 0.24).length
  return { match, sections }
}

/** 仅在本次能量分析内使用修正后的时间线，原始拍线、网格签名及播放网格保持不变。 */
export const refineSongEnergyTimeline = (
  features: SongEnergyFeatureSequence,
  timeline: Timeline
): { timeline: Timeline; confidencePenalty: number } => {
  const unchanged = { timeline, confidencePenalty: 0 }
  const bpm = timeline.effectiveBpm
  const duration = features.durationSec
  if (!bpm || bpm < 45 || bpm > 360 || duration < 30 || timeline.beatTimes.length < 24) {
    return unchanged
  }
  if (!isUniformGrid(timeline, 60 / bpm)) return unchanged
  const attacks = collectAttacks(features)
  if (attacks.length < 24) return unchanged

  const mass = attacks.reduce((sum, p) => sum + p.strength, 0)
  const native = findPulse(attacks, mass, duration, bpm)
  let best = native
  // 仅在原拍速偏慢或偏快、另一拍速的证据明显更强时作倍速/半速修正。
  const octaveBpm = bpm <= 90 ? bpm * 2 : bpm > 180 ? bpm / 2 : undefined
  if (octaveBpm) {
    const octave = findPulse(attacks, mass, duration, octaveBpm)
    if (octave.match >= native.match + OCTAVE_MARGIN) best = octave
  }
  if (best.match < MIN_MATCH) return unchanged

  const sourceSec = timeline.beatTimes[0]
  const octaveChanged = best !== native
  const center = octaveChanged && octaveBpm ? octaveBpm : bpm
  const drift = (Math.abs(best.bpm - center) * duration) / center
  const targetBpm = drift <= 0.035 ? center : best.bpm
  const period = 60 / targetBpm
  const offset = wrap(best.firstSec - sourceSec, period)
  const phaseChanged = Math.abs(offset) > 0.028
  if (!octaveChanged && !phaseChanged && targetBpm === bpm) return unchanged

  let firstSec = phaseChanged ? sourceSec + offset : sourceSec
  if (sourceSec < 60 / bpm) {
    firstSec -= Math.floor(firstSec / period) * period
    if (period - firstSec < 0.012) firstSec = 0
  }
  const fit = measureSupport(attacks, duration, { bpm: targetBpm, firstSec })
  const original = measureSupport(attacks, duration, { bpm, firstSec: sourceSec })
  if (fit.sections < 2 || fit.match < MIN_MATCH) return unchanged
  if (fit.match < original.match + (octaveChanged ? OCTAVE_MARGIN : 0.08)) return unchanged

  const revised = resolveSongEnergyBeatTimeline(
    { bpm: targetBpm, firstBeatMs: firstSec * 1000 },
    duration
  )
  if (!revised) return unchanged
  const confidencePenalty =
    (octaveChanged ? 3 : 0) + (targetBpm !== center ? 4 : 0) + (phaseChanged ? 2 : 0)
  return { timeline: revised, confidencePenalty }
}
