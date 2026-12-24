import type { DynamicBeatGridPolicy } from './dynamicBeatGridTypes'
import type { DynamicFitPoint, DynamicSegmentFit } from './dynamicBeatGridFit'
import type { FramePhase } from './dynamicBeatGridFrames'
import { onsetAnchorTimes } from './dynamicBeatGridOnsets'

// 每段用两端的实测拍序决定周期，右端同时也是下一段的锚点。
// 时间投影只约束候选锚点，最终残差仍与未经移动的原始观测比较。
const projectAnchors = (
  points: readonly DynamicFitPoint[],
  targets: readonly number[],
  shortest: number,
  longest: number,
  tolerance: number
) => {
  const lo = new Float64Array(points.length)
  const hi = new Float64Array(points.length)
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    lo[i] = p.timeSec - tolerance
    hi[i] = p.timeSec + tolerance
    if (!i) continue
    const beats = p.ordinal - points[i - 1].ordinal
    if (beats <= 0 || p.timeSec <= points[i - 1].timeSec) return null
    lo[i] = Math.max(lo[i], lo[i - 1] + shortest * beats)
    hi[i] = Math.min(hi[i], hi[i - 1] + longest * beats)
    if (lo[i] > hi[i] + 1e-9) return null
  }
  const anchors = new Float64Array(points.length)
  for (let i = points.length - 1; i >= 0; i--) {
    if (i + 1 < points.length) {
      const beats = points[i + 1].ordinal - points[i].ordinal
      lo[i] = Math.max(lo[i], anchors[i + 1] - longest * beats)
      hi[i] = Math.min(hi[i], anchors[i + 1] - shortest * beats)
    }
    anchors[i] = Math.max(lo[i], Math.min(hi[i], targets[i]))
  }
  return anchors
}

// 从每个可达锚点向右维护所有中间拍允许的周期交集，交集为空即可停止。
// 同时累计锚点残差平方和，每加一段付出四拍达到残差预算的代价，避免
// 一帧抖动产生密集短段，也避免长段掩盖持续的起音偏差。每个新段必须
// 从实测拍起步，缺拍留在左段按拍序插值，不能在缺口中跳相位。
const findKnots = (
  points: readonly DynamicFitPoint[],
  anchors: Float64Array,
  phases: readonly FramePhase[],
  policy: DynamicBeatGridPolicy
) => {
  const n = points.length
  const count = new Int32Array(n).fill(policy.maxClips + 1)
  const costs = new Float64Array(n).fill(Infinity)
  costs[0] = 0
  const parent = new Int32Array(n).fill(-1)
  const changes = new Set(phases.slice(1).map((p) => p.startIndex))
  const limit = policy.p95ResidualMs / 1000 - 0.00001
  count[0] = 0
  for (let left = 0; left < n - 1; left++) {
    if (count[left] >= policy.maxClips) continue
    let low = 0
    let high = Infinity
    let xx = 0
    let xy = 0
    let yy = 0
    for (let right = left + 1; right < n; right++) {
      const span = points[right].ordinal - points[left].ordinal
      const seconds = anchors[right] - anchors[left]
      const period = seconds / span
      xx += span * span
      xy += span * seconds
      yy += seconds * seconds
      const squaredError = Math.max(0, yy - 2 * period * xy + period * period * xx)
      const cost = costs[left] + squaredError + 4 * limit * limit
      if (period >= low && period <= high && cost < costs[right]) {
        count[right] = count[left] + 1
        costs[right] = cost
        parent[right] = left
      }
      if (changes.has(right)) break
      const elapsed = points[right].timeSec - anchors[left]
      low = Math.max(low, (elapsed - limit) / span)
      high = Math.min(high, (elapsed + limit) / span)
      if (low > high) break
    }
  }
  if (parent[n - 1] < 0) return null
  const knots = []
  for (let i = n - 1; i >= 0; i = parent[i]) knots.push(i)
  return knots.reverse()
}

export const fitContinuousPulse = (
  points: readonly DynamicFitPoint[],
  phases: readonly FramePhase[],
  policy: DynamicBeatGridPolicy,
  minBpm: number,
  maxBpm: number,
  durationAudioSec: number,
  onsets?: Float32Array
) => {
  const reject = (reason: string) => ({ status: 'unresolved' as const, reason })
  if (points.length < policy.minSegmentBeats || phases[0]?.startIndex !== 0)
    return reject('continuous-no-anchors')
  const targets = onsetAnchorTimes(points, onsets, policy)
  const anchors = projectAnchors(
    points,
    targets,
    60 / maxBpm,
    60 / minBpm,
    policy.maxResidualMs / 1000 - 0.00001
  )
  if (!anchors) return reject('continuous-tempo-range')
  const knots = findKnots(points, anchors, phases, policy)
  if (!knots) return reject('continuous-no-supported-path')
  const fits: DynamicSegmentFit[] = []
  const downbeatPhases: number[] = []
  let phaseIndex = 0
  // 最后一个纠偏间隔不能决定整段无鼓尾奏的速度。用末拍作锚点，
  // 按最近八个拍间隔的中位拍长向后延伸，尾部拍数仍受运行时预算限制。
  const lastIndex = points.length - 1
  const lastSpan = points[lastIndex].ordinal - points[knots[knots.length - 2]].ordinal
  let tailPeriod = 0
  if (lastSpan < 4) {
    const intervals: number[] = []
    for (let i = lastIndex; i > 0 && intervals.length < 8; i--) {
      const span = points[i].ordinal - points[i - 1].ordinal
      const period = (anchors[i] - anchors[i - 1]) / span
      for (let j = 0; j < span && intervals.length < 8; j++) intervals.push(period)
    }
    const median = intervals.sort((a, b) => a - b)[Math.floor(intervals.length / 2)]
    if (durationAudioSec - anchors[lastIndex] > median * 2) {
      if (knots.length > policy.maxClips) return reject('continuous-tail-clip-limit')
      tailPeriod = median
      knots.push(lastIndex)
    }
  }
  for (let k = 1; k < knots.length; k++) {
    const left = knots[k - 1]
    const right = knots[k]
    const anchorOrdinal = points[left].ordinal
    const periodSec =
      left === right
        ? tailPeriod
        : (anchors[right] - anchors[left]) / (points[right].ordinal - anchorOrdinal)
    const end = k === knots.length - 1 ? right + 1 : right
    const last = points[end - 1]
    const gridTime = (p: DynamicFitPoint) => anchors[left] + (p.ordinal - anchorOrdinal) * periodSec
    const residuals = points.slice(left, end).map((p) => 1000 * Math.abs(p.timeSec - gridTime(p)))
    const sorted = [...residuals].sort((a, b) => a - b)
    const rank = (p: number) => sorted[Math.ceil(sorted.length * p) - 1]
    while (phaseIndex + 1 < phases.length && phases[phaseIndex + 1].startIndex <= left) phaseIndex++
    downbeatPhases.push(phases[phaseIndex].phase)
    fits.push({
      startIndex: left,
      endIndexExclusive: end,
      beatCount: end - left,
      bpm: 60 / periodSec,
      periodSec,
      anchorTimeSec: anchors[left],
      anchorOrdinal,
      firstBeatTimeSec: points[left].timeSec,
      lastBeatTimeSec: last.timeSec,
      lastGridTimeSec: k === knots.length - 1 ? anchors[right] : anchors[right] - periodSec,
      residualP50Ms: rank(0.5),
      residualP95Ms: rank(0.95),
      residualMaxMs: rank(1),
      residualSamplesMs: residuals,
      rmsMs: Math.sqrt(residuals.reduce((s, x) => s + x * x, 0) / residuals.length),
      excludedCount: 0,
      excludedRatio: 0,
      tailErrorMs: residuals[residuals.length - 1],
      boundaryErrorMs: residuals[0]
    })
  }
  return { status: 'ok' as const, fits, downbeatPhases }
}
