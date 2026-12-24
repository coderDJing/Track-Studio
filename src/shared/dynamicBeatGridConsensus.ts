import type { DynamicBeatGridPolicy } from './dynamicBeatGridTypes'

export type BeatCluster = {
  timeSec: number
  isDownbeat: boolean
  downbeatVotes: number
  support: number
  sourceWindowIds: string[]
  edgeConflict: boolean
}

// 只用局部连续的实测拍点确认拍速。两端各取一个七拍小段的中心点，
// 避免用接缝处本身的短间隔去推断接缝内有几拍。
const RADIUS = 3
// Beat This! 每帧 20 ms，起点小于半帧的差异可能只是量化。
const HALF_FRAME_SEC = 0.01
const MAX_PHASE_ERROR_BEATS = 0.2
const MIN_BAR_COVERAGE = 0.7
const MIN_PHASE_LEAD = 1.5
type Pulse = { index: number; timeSec: number; periodSec: number }

export const localPulse = (
  beats: readonly BeatCluster[],
  start: number,
  count: number,
  toleranceSec: number
): Pulse | null => {
  const index = start + (count - 1) / 2
  let sum = 0
  let slope = 0
  let weight = 0
  for (let i = start; i < start + count; i++) {
    const time = beats[i].timeSec
    sum += time
    slope += (i - index) * time
    weight += (i - index) ** 2
  }
  const timeSec = sum / count
  const periodSec = slope / weight
  if (periodSec <= 0) return null
  for (let i = start; i < start + count; i++) {
    const residual = beats[i].timeSec - (timeSec + periodSec * (i - index))
    if (Math.abs(residual) > toleranceSec) return null
  }
  return { index, timeSec, periodSec }
}

// 相邻稳定小段之间只做一对一配对，不生成新拍点，也不将时间吸附到预测线上。
// 两端拍速、跨度或拍数不一致时保留原始证据，交由后续变速分段和审计处理。
const reconcileSpan = (
  clusters: readonly BeatCluster[],
  left: Pulse,
  right: Pulse,
  policy: DynamicBeatGridPolicy
): BeatCluster[] | null => {
  const span = right.timeSec - left.timeSec
  const steps = Math.round((2 * span) / (left.periodSec + right.periodSec))
  if (steps < 2 || steps > policy.minSegmentBeats || right.index - left.index > steps * 2) {
    return null
  }
  const period = span / steps
  const phaseTolerance = period * MAX_PHASE_ERROR_BEATS
  const tolerance = Math.min(phaseTolerance, policy.maxResidualMs / 1000)
  if (
    Math.abs(left.periodSec * steps - span) > phaseTolerance ||
    Math.abs(right.periodSec * steps - span) > phaseTolerance
  ) {
    return null
  }
  const slots = new Map<number, BeatCluster>()
  const rejected: BeatCluster[] = []
  for (let i = left.index + 1; i < right.index; i++) {
    const cluster = clusters[i]
    const time = cluster.timeSec
    const slot = Math.round((time - left.timeSec) / period)
    const predicted = left.timeSec + period * slot
    if (slot < 1 || slot >= steps || Math.abs(time - predicted) > tolerance) {
      rejected.push(cluster)
      continue
    }
    if (slots.has(slot)) return null
    slots.set(slot, cluster)
  }
  // 多个窗口都听到的额外拍、整段缺失和反复出现的半拍均不能当作窗口噪声。
  if (!rejected.length || slots.size < steps - 2 || rejected.some((beat) => beat.support > 1)) {
    return null
  }
  return [...slots.values()]
}

// 首尾没有双侧证据，只在紧邻的完整小段独立确定节奏后处理最多半小节。
// 多窗确认的拍点不能裁掉。真正的缺拍若落在整数拍上，仍由拍序推断处理。
const edgeOutliers = (
  beats: readonly BeatCluster[],
  policy: DynamicBeatGridPolicy,
  durationAudioSec: number,
  head: boolean
): number => {
  const count = policy.minSegmentBeats
  const limit = 2
  if (beats.length < count + 2 * limit) return 0
  const start = head ? limit : beats.length - limit - count
  const pulse = localPulse(beats, start, count, policy.minOverlapToleranceSec)
  if (!pulse) return 0
  const tolerance = policy.maxResidualMs / 1000
  for (let i = 0; i < limit; i++) {
    const peak = beats[head ? i : beats.length - 1 - i]
    if (peak.support !== 1) return i
    const time = peak.timeSec
    const step = Math.round((time - pulse.timeSec) / pulse.periodSec + pulse.index)
    const expected = pulse.timeSec + (step - pulse.index) * pulse.periodSec
    // 边界帧会截断峰值。只在连续拍点也预测它落在音频范围之外时排除。
    if (head && time === 0 && expected <= -HALF_FRAME_SEC) continue
    if (
      !head &&
      durationAudioSec - time < HALF_FRAME_SEC * 2 &&
      expected >= durationAudioSec + HALF_FRAME_SEC
    )
      continue
    if (Math.abs(expected - time) <= tolerance) return i
  }
  return limit
}

export const reconcileDynamicBeatClusters = (
  raw: BeatCluster[],
  policy: DynamicBeatGridPolicy,
  durationAudioSec: number
): BeatCluster[] => {
  if (raw.length > policy.maxBeats) return raw
  const clusters = raw.filter((beat) => !beat.edgeConflict)
  const result: BeatCluster[] = []
  let cursor = 0
  let previous: Pulse | null = null
  for (let index = RADIUS; index + RADIUS < clusters.length; index++) {
    const current = localPulse(
      clusters,
      index - RADIUS,
      2 * RADIUS + 1,
      policy.minOverlapToleranceSec
    )
    if (!current) continue
    if (previous && index > previous.index + 1) {
      const matched = reconcileSpan(clusters, previous, current, policy)
      if (matched) {
        result.push(...clusters.slice(cursor, previous.index + 1), ...matched)
        cursor = index
      }
    }
    previous = current
  }
  const head = edgeOutliers(clusters, policy, durationAudioSec, true)
  const tail = edgeOutliers(clusters, policy, durationAudioSec, false)
  const merged = cursor ? result.concat(clusters.slice(cursor)) : clusters
  // 所有剔除共用一份预算，避免多次局部修正掩盖整首节奏不可靠的问题。
  const removed = raw.length - merged.length + head + tail
  if (!removed || removed / raw.length > policy.maxUnexplainedBeatRatio) return raw
  return merged.slice(head, merged.length - tail)
}

// 局部把第一拍和第三拍都标为强拍时，只接受由两侧真实第一拍夹住的冗余标记。
// 必须先有唯一、覆盖充分的四拍相位。两个相位势均力敌或发生相位切换时不能猜。
export const resolveDynamicDownbeats = (
  clusters: readonly BeatCluster[],
  ordinals: readonly number[],
  policy: DynamicBeatGridPolicy
) => {
  const marked = new Set<number>()
  const counts = [0, 0, 0, 0]
  for (let i = 0; i < clusters.length; i++) {
    if (!clusters[i].isDownbeat) continue
    marked.add(ordinals[i])
    counts[ordinals[i] % 4]++
  }
  const phase = counts.indexOf(Math.max(...counts))
  const winner = counts[phase]
  const runnerUp = Math.max(...counts.filter((_, index) => index !== phase))
  const barCount = Math.ceil((ordinals[ordinals.length - 1] + 1) / 4)
  if (
    winner >= policy.minSegmentBeats / 4 &&
    winner >= barCount * MIN_BAR_COVERAGE &&
    winner > runnerUp * MIN_PHASE_LEAD
  ) {
    for (let i = 0; i < clusters.length; i++) {
      const cluster = clusters[i]
      if (!cluster.isDownbeat) continue
      const offset = (ordinals[i] - phase + 4) % 4
      if (!offset) continue
      // 第三拍常被同时检出。其它位置只消除窗口表决平票的孤立标记。
      if (offset !== 2 && cluster.downbeatVotes * 2 > cluster.support) continue
      const start = ordinals[i] - offset
      if (marked.has(start) && marked.has(start + 4)) marked.delete(ordinals[i])
    }
  }
  return { phase, marked, observedCount: marked.size, conflictCount: marked.size - winner }
}
