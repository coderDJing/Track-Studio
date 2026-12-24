import { localPulse, type BeatCluster } from './dynamicBeatGridConsensus'
import type { DynamicBeatGridPolicy } from './dynamicBeatGridTypes'

const BAR = 4
// 实测拍保留率、预期拍覆盖率和第一拍覆盖率各自达标才允许重排。
const MIN_COVERAGE = 0.9
const MAX_PHASE_ERROR = 0.125

// 从实测的连续四小节独立估算周期。只用这些小段的中心给拍点编号，
// 避免把一次多拍或漏拍累加到后面所有的小节。这里不读取 Normal 的速度。
const measurePulse = (beats: readonly BeatCluster[], policy: DynamicBeatGridPolicy) => {
  const count = policy.minSegmentBeats
  if (beats.length < 6 * count || beats.length > policy.maxBeats) return null
  const spans = []
  for (let i = 0; i + count <= beats.length; i++) {
    const span = localPulse(beats, i, count, policy.minOverlapToleranceSec)
    if (span) spans.push(span)
  }
  if (spans.length * 2 < beats.length) return null
  const periods = spans.map((s) => s.periodSec).sort((a, b) => a - b)
  const seed = periods[Math.floor(periods.length / 2)]
  // 有持续的另一档速度（包括倍速、半速），不能按统一周期重新编号。
  if (spans.some((span) => Math.abs(span.periodSec / seed - 1) > 0.02)) return null
  const centers = spans.map((span) => span.timeSec)
  const first = centers[0]
  const last = centers[centers.length - 1]
  if (last - first < (beats[beats.length - 1].timeSec - beats[0].timeSec) * 0.75) return null
  const mid = centers[Math.floor(centers.length / 2)]
  // 以中间为参考点，最小二乘复核各小段之间的整数拍数。
  let x = 0
  let y = 0
  let xx = 0
  let xy = 0
  for (const time of centers) {
    const step = Math.round((time - mid) / seed)
    x += step
    y += time
    xx += step * step
    xy += step * time
  }
  const period = (xy - (x * y) / centers.length) / (xx - (x * x) / centers.length)
  if (!Number.isFinite(period) || period <= 0) return null
  const center = (y - x * period) / centers.length
  // 只要有一个稳定小段明确给出另一套拍点，就保留原始分歧。
  for (const time of centers) {
    const step = Math.round((time - mid) / seed)
    if (Math.abs(time - center - step * period) > MAX_PHASE_ERROR * period) return null
  }
  return { period, origin: center - (((count - 1) % 2) * period) / 2 }
}

const trackBars = (clusters: readonly BeatCluster[], ordinals: readonly number[]) => {
  const marked = new Set<number>()
  const observed = [0, 0, 0, 0]
  const possible = [0, 0, 0, 0]
  for (let i = 0; i < clusters.length; i++) {
    const ordinal = ordinals[i]
    possible[ordinal % BAR]++
    if (clusters[i].isDownbeat) {
      observed[ordinal % BAR]++
      marked.add(ordinal)
    }
  }
  const winner = Math.max(...observed)
  const phase = observed.indexOf(winner)
  if (winner < possible[phase] * MIN_COVERAGE) return null
  if (observed.some((v, i) => i !== phase && v * 2 >= winner)) return null
  // 按真实小节逐一复核。若另一拍在主相位缺席时独占了连续几个小节，
  // 不能把换拍当成局部冗余标记。绝不补造第一拍。
  for (const beat of marked) {
    const offset = (beat - phase + BAR) % BAR
    if (!offset) continue
    const left = beat - offset
    if (
      !marked.has(left) &&
      !marked.has(left + BAR) &&
      !marked.has(left + 2 * BAR) &&
      marked.has(beat + BAR) &&
      marked.has(beat + 2 * BAR)
    )
      return null
  }
  // 不让某一扇窗把密集连续的强音全部算作小节线。先检查完换拍，
  // 再去掉实际首拍之间重复的标记，或同一小节内多处平票的标记。
  const redundant = []
  for (let i = 0; i < clusters.length; i++) {
    const beat = ordinals[i]
    if (!marked.has(beat)) continue
    const offset = (beat - phase + BAR) % BAR
    if (!offset) continue
    const left = beat - offset
    const tied = clusters[i].downbeatVotes * 2 === clusters[i].support
    const crowded = [1, 2, 3].some((j) => j !== offset && marked.has(left + j))
    if ((marked.has(left) && marked.has(left + BAR)) || (tied && crowded)) redundant.push(beat)
  }
  for (const beat of redundant) marked.delete(beat)
  return { phase, marked, observedCount: marked.size, conflictCount: marked.size - winner }
}

// 大于一小节的空隙必须有双侧证据。每端在四小节内至少有一小节的实测拍，
// 并且听到了同一相位的小节第一拍。不能拿曲尾孤立的一个鼓点推算整段。
const hasBarSupport = (
  ordinals: readonly number[],
  index: number,
  direction: -1 | 1,
  downbeat: { phase: number; marked: ReadonlySet<number> }
) => {
  let count = 0
  let hasDownbeat = false
  for (let i = index; i >= 0 && i < ordinals.length; i += direction) {
    const beat = ordinals[i]
    if (Math.abs(beat - ordinals[index]) >= 4 * BAR) break
    count++
    if (beat % BAR === downbeat.phase && downbeat.marked.has(beat)) hasDownbeat = true
  }
  return count >= BAR && hasDownbeat
}

// 一段丢拍不能成为删除别处拍点的理由。在拍序完整的区域，多窗共同
// 确认的峰必须保留。只有支持较弱的峰才可占用原有的孤立噪声预算。
const hasUnexplainedPeaks = (
  beats: readonly BeatCluster[],
  indices: readonly number[],
  ordinals: readonly number[],
  policy: DynamicBeatGridPolicy
) => {
  let isolated = 0
  for (let i = 1; i < indices.length; i++) {
    const previous = indices[i - 1]
    const current = indices[i]
    if (current === previous + 1) continue
    const left = Math.max(0, i - policy.minSegmentBeats)
    const right = Math.min(indices.length - 1, i + policy.minSegmentBeats)
    if (ordinals[right] - ordinals[left] > right - left) continue
    const support = Math.max(beats[previous].support, beats[current].support)
    for (let j = previous + 1; j < current; j++) {
      if (beats[j].support >= support && beats[j].support > 1) return true
      isolated++
    }
  }
  return isolated > beats.length * policy.maxUnexplainedBeatRatio
}

// 短暂失去拍序后，只接受实测拍点与整拍的一对一匹配。保留原始时间，
// 未匹配的峰和缺拍分别计入多拍和推断缺拍，后面仍走同一套拟合与运行时审计。
export const trackConflictingBars = (
  beats: readonly BeatCluster[],
  policy: DynamicBeatGridPolicy
) => {
  const pulse = measurePulse(beats, policy)
  if (!pulse) return null
  const { origin, period } = pulse
  const tolerance = Math.min(period * MAX_PHASE_ERROR, policy.maxResidualMs / 1000)
  const clusters: BeatCluster[] = []
  const indices: number[] = []
  const ordinals: number[] = []
  const first = Math.round((beats[0].timeSec - origin) / period)
  let previous = -1
  let interrupted = false
  for (let i = 0; i < beats.length; i++) {
    const beat = beats[i]
    const step = Math.round((beat.timeSec - origin) / period)
    if (Math.abs(beat.timeSec - origin - step * period) > tolerance) {
      // 两端没有双侧证据。中间即使不足四小节，若连续两小节构成另一套
      // 稳定拍点，也必须保留给变速分析，不能当成漏拍。
      if (i === 0 || i === beats.length - 1) return null
      const length = 2 * BAR
      if (
        i - previous >= length &&
        localPulse(beats, i - length + 1, length, policy.p95ResidualMs / 1000)
      )
        return null
      continue
    }
    const ordinal = step - first
    if (ordinals.length) {
      const gap = ordinal - ordinals[ordinals.length - 1]
      if (gap < 1 || gap * period > policy.windowDurationSec) return null
      // 长段完全没有实测峰时无法证明节拍连续。
      if (gap > policy.maxInferredGapBeats && i === previous + 1) return null
      if (gap > BAR && i > previous + 1) interrupted = true
    }
    previous = i
    indices.push(i)
    ordinals.push(ordinal)
    clusters.push(beat)
  }
  if (clusters.length < beats.length * MIN_COVERAGE) return null
  const expected = ordinals[ordinals.length - 1] + 1
  if (clusters.length < expected * MIN_COVERAGE) return null
  // 原拍序完整时，不能仅凭一条理想直线消除多窗确认的额外拍或一串边缘峰。
  // 只有局部确实丢失连续拍点，才允许以两侧的小节线重新接续。
  if (clusters.length !== beats.length && !interrupted) return null
  if (hasUnexplainedPeaks(beats, indices, ordinals, policy)) return null
  const downbeat = trackBars(clusters, ordinals)
  if (!downbeat) return null
  for (let i = 1; i < ordinals.length; i++) {
    if (ordinals[i] - ordinals[i - 1] <= BAR) continue
    if (!hasBarSupport(ordinals, i - 1, -1, downbeat) || !hasBarSupport(ordinals, i, 1, downbeat))
      return null
  }
  return { clusters, ordinals, downbeat, missing: expected - clusters.length }
}
