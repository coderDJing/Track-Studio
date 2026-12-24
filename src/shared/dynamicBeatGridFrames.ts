import {
  BEAT_THIS_FRAME_RATE as FPS,
  type DynamicBeatGridPolicy,
  type DynamicBeatWindowEvidence
} from './dynamicBeatGridTypes'
import type { DynamicFitPoint } from './dynamicBeatGridFit'
import { dbnBeatsFromLogits } from './dynamicBeatGridDbn'
import { localPulseFromLogits } from './dynamicBeatGridLocalPulse'

type Peak = { timeSec: number; beat: number; downbeat: number; confirmed: boolean }
type Tick = Peak & { step: number }
export type FramePhase = { startIndex: number; phase: number }
const BAR = 4
const STRONG_LOGIT = 2
const MIN_LEAD = 1
const MIN_PEAK_COVERAGE = 0.8
const MAX_OFFBEAT_STRENGTH_RATIO = 0.05
const phaseOf = (step: number) => ((step % BAR) + BAR) % BAR
const isMeasuredPeak = (peak: Peak) => peak.beat >= STRONG_LOGIT || peak.downbeat >= MIN_LEAD
const isCompetingPeak = (peak: Peak) => peak.confirmed || peak.beat >= 2 * STRONG_LOGIT

// 每窗独立起算，先把重叠的两条曲线按实际音频时间对齐。窗口边缘缺少上下文，
// 不让精扫多覆盖的同一秒在全曲统计中反复投票。
const mergeFrames = (windows: readonly DynamicBeatWindowEvidence[], duration: number) => {
  const size = Math.ceil(duration * FPS) + 1
  const beats = new Float64Array(size)
  const downbeats = new Float64Array(size)
  const weights = new Float64Array(size)
  const support = new Uint16Array(size)
  const sorted = [...windows].sort(
    (a, b) => a.startAudioSec - b.startAudioSec || a.analyzedDurationSec - b.analyzedDurationSec
  )
  for (const window of sorted) {
    const frames = window.frameLogits
    if (
      !frames ||
      frames.length % 2 ||
      Math.abs(frames.length / 2 - window.analyzedDurationSec * FPS) > 2
    )
      return null
    const count = frames.length / 2
    const start = window.startAudioSec * FPS
    for (let i = 0; i < count; i++) {
      const weight = Math.min(1, (i + 5) / (2 * FPS), (count - i + 4) / (2 * FPS))
      const beat = (frames[i * 2] - 128) / 8
      const down = (frames[i * 2 + 1] - 128) / 8
      const frame = start + i
      const index = Math.floor(frame)
      // 一扇窗对一个时间格最多投一票。允许一帧量化误差。
      const k = Math.round(frame)
      if (
        k < size &&
        Math.max(frames[i * 2], frames[(i - 1) * 2] ?? 0, frames[(i + 1) * 2] ?? 0) >=
          128 + 8 * STRONG_LOGIT
      )
        support[k]++
      for (let k = index; k <= index + 1 && k < size; k++) {
        const w = weight * (1 - Math.abs(k - frame))
        beats[k] += beat * w
        downbeats[k] += down * w
        weights[k] += w
      }
    }
  }
  for (let i = 0; i < size; i++) {
    beats[i] = weights[i] ? beats[i] / weights[i] : -16
    downbeats[i] = weights[i] ? downbeats[i] / weights[i] : -16
  }

  // 在估计拍速之前独立提取峰值。抛物线插值只用左右两帧，不吸附到候选网格。
  const peaks: Peak[] = []
  for (let i = 1; i < size - 1; i++) {
    const beat = beats[i]
    if (beat <= 0 || beats[i - 1] >= beat || beats[i + 1] > beat) continue
    let maximum = true
    for (let j = Math.max(0, i - 3); j <= Math.min(size - 1, i + 3); j++) {
      if (beats[j] > beat) maximum = false
    }
    if (!maximum) continue
    const shift = (beats[i + 1] - beats[i - 1]) / (2 * (2 * beat - beats[i - 1] - beats[i + 1]))
    peaks.push({
      timeSec: (i + shift) / FPS,
      beat,
      downbeat: Math.max(downbeats[i - 1], downbeats[i], downbeats[i + 1]),
      confirmed: support[i] >= 2
    })
  }
  return { beats, downbeats, peaks }
}

// 在允许范围内找强拍点最集中的周期。只负责确定整数拍序，BPM 和拍点时间
// 仍由后续拟合和逐拍复核决定。粗扫用等距子样本控制长曲开销。
const findPulse = (peaks: Peak[], duration: number, minBpm: number, maxBpm: number) => {
  const bins = Math.ceil(((maxBpm - minBpm) * duration) / 15)
  const width = (maxBpm - minBpm) / bins
  // 不固定抽取奇数拍或偶数拍，否则半速也可能得到满分。
  const coarse =
    peaks.length <= 512
      ? peaks
      : Array.from(
          { length: 512 },
          (_, i) => peaks[Math.floor(((i + ((i * 0.61803398875) % 1)) * peaks.length) / 512)]
        )
  const scan = (samples: Peak[], start: number, step: number, count: number) => {
    let best = { bpm: 0, score: 0, anchor: 0 }
    const total = samples.reduce((s, x) => s + x.beat, 0)
    for (let i = 0; i <= count; i++) {
      const bpm = start + i * step
      if (bpm < minBpm || bpm > maxBpm) continue
      const freq = (bpm * Math.PI) / 30
      let re = 0
      let im = 0
      for (const { timeSec, beat } of samples) {
        re += beat * Math.cos(timeSec * freq)
        im += beat * Math.sin(timeSec * freq)
      }
      const score = Math.hypot(re, im) / total
      if (score > best.score) best = { bpm, score, anchor: Math.atan2(im, re) / freq }
    }
    return best
  }
  const rough = scan(coarse, minBpm, width, bins)
  const best = scan(peaks, rough.bpm - width, width / 20, 40)
  if (best.score < 0.9) return null
  return { period: 60 / best.bpm, anchor: best.anchor }
}

// 比较同一组四拍的第一拍强度。只记录强度明确领先的实际峰，不把漏报的
// 第一拍补成观测值。相位变化必须持续至少六个小节，且能定位到相邻实测拍。
const collectBarVotes = (ticks: readonly Tick[]) => {
  const votes: { step: number; phase: number; strength: number }[] = []
  for (let i = 0; i < ticks.length;) {
    const bar = Math.floor(ticks[i].step / BAR)
    let winner = ticks[i]
    let second = -Infinity
    const start = i
    for (; i < ticks.length && Math.floor(ticks[i].step / BAR) === bar; i++) {
      if (i === start) continue
      if (ticks[i].downbeat > winner.downbeat) {
        second = winner.downbeat
        winner = ticks[i]
      } else second = Math.max(second, ticks[i].downbeat)
    }
    if (winner.downbeat > 0 && winner.downbeat - second >= MIN_LEAD)
      votes.push({
        step: winner.step,
        phase: phaseOf(winner.step),
        strength: winner.downbeat
      })
  }
  return votes
}

const trackPhases = (ticks: Tick[], policy: DynamicBeatGridPolicy, review = false) => {
  const votes = collectBarVotes(ticks)
  const phases: FramePhase[] = []
  const first = ticks[0].step
  const byStep = new Map(ticks.map((tick) => [tick.step, tick]))
  let previousEnd = 0
  for (let i = 0; i < votes.length;) {
    const initial = votes[i]
    let j = i + 1
    let strength = initial.strength
    while (
      j < votes.length &&
      votes[j].phase === initial.phase &&
      votes[j].step - votes[j - 1].step <= BAR * 2
    ) {
      strength += votes[j].strength
      j++
    }
    if (j - i >= 6 && strength / (j - i) >= STRONG_LOGIT) {
      const phase = phaseOf(initial.phase - first)
      if (!phases.length) phases.push({ startIndex: 0, phase })
      else if (phases[phases.length - 1].phase !== phase) {
        // 在两串明确的第一拍之间，选一个让歧义区各小节总支持度最高的交界。
        const previousPhase = phaseOf(phases[phases.length - 1].phase + first)
        let boundary = initial.step - initial.phase
        let gain = 0
        let best = 0
        for (let start = boundary - BAR; start >= previousEnd; start -= BAR) {
          gain += Math.max(0, byStep.get(start + initial.phase)?.downbeat ?? 0)
          gain -= Math.max(0, byStep.get(start + previousPhase)?.downbeat ?? 0)
          if (gain > best) {
            boundary = start
            best = gain
          }
        }
        // 复听网格允许过门中缺拍，但切换只能落在交界处或其后的首个实测拍。
        // 过门本身的拍数、速度和接缝仍由最终时间审计确认。
        const index = ticks.findIndex((t) => t.step >= boundary)
        if (index < policy.minSegmentBeats) return null
        if (!review && (ticks[index].step !== boundary || ticks[index - 1].step !== boundary - 1))
          return null
        phases.push({ startIndex: index, phase })
      }
      previousEnd = votes[j - 1].step - initial.phase + BAR
    }
    i = j
  }
  if (review) {
    // 连续强证据只负责提议分段，每一段还必须由该段全部有效票独立确认。
    if (phases.length < 2) return null
    let cursor = 0
    for (const [i, section] of phases.entries()) {
      const end = ticks[phases[i + 1]?.startIndex]?.step ?? Infinity
      const start = cursor
      while (cursor < votes.length && votes[cursor].step < end) cursor++
      const winner = strongestVotePhase(votes.slice(start, cursor), policy)
      if (winner !== phaseOf(section.phase + first)) return null
    }
  }
  return checkPhases(ticks, votes, phases, policy, review)
}

const checkPhases = (
  ticks: readonly Tick[],
  votes: ReturnType<typeof collectBarVotes>,
  phases: FramePhase[],
  policy: DynamicBeatGridPolicy,
  allowDisputed = false
) => {
  if (!phases.length || phases.length > policy.maxClips) return null
  const first = ticks[0].step
  const winners = new Map(votes.map((v) => [Math.floor(v.step / BAR), v.step]))
  const points: DynamicFitPoint[] = []
  let conflicts = 0
  let observed = 0
  let missingDownbeats = 0
  for (let i = 0; i < phases.length; i++) {
    const { startIndex, phase } = phases[i]
    const end = phases[i + 1]?.startIndex ?? ticks.length
    if (end - startIndex < policy.minSegmentBeats) return null
    let expected = 0
    let matched = 0
    let decisive = 0
    for (let j = startIndex; j < end; j++) {
      const tick = ticks[j]
      const ordinal = tick.step - first
      const winner = winners.get(Math.floor(tick.step / BAR))
      // 只有连续、明确领先的峰才能确定相位。已确定相位的段内，平票小节
      // 也必须在对应位置有真实的正强度峰才能计为匹配。
      const isDownbeat =
        winner === tick.step ||
        (winner === undefined && ordinal % BAR === phase && tick.downbeat > 0)
      if (isDownbeat) observed++
      if (ordinal % BAR === phase) {
        expected++
        if (winner === tick.step) decisive++
        if (isDownbeat) matched++
      } else if (isDownbeat) conflicts++
      points.push({ ordinal, timeSec: tick.timeSec, isDownbeat })
    }
    missingDownbeats += expected - matched
    if (
      !allowDisputed &&
      (!expected ||
        decisive * 2 <= expected ||
        matched < expected * (1 - policy.maxDownbeatConflictRatio))
    )
      return null
  }
  if (!allowDisputed && conflicts > observed * policy.maxDownbeatConflictRatio) return null
  return { points, phases, conflicts, observed, missingDownbeats }
}

// 每小节最多计一次明确领先的第一拍，不让密集鼓点获得额外票数。
// 按时间路径的全局拍序累计支持强度，前奏缺拍不会让相位平移。
const strongestVotePhase = (
  votes: ReturnType<typeof collectBarVotes>,
  policy: DynamicBeatGridPolicy
) => {
  const scores = new Float64Array(BAR)
  const counts = new Uint32Array(BAR)
  for (const vote of votes) {
    scores[vote.phase] += vote.strength
    counts[vote.phase]++
  }
  const best = Math.max(...scores)
  const winner = scores.indexOf(best)
  if (counts[winner] < policy.minDownbeatEvidenceCount || scores.lastIndexOf(best) !== winner)
    return null
  return winner
}

const strongestBarPhase = (ticks: Tick[], policy: DynamicBeatGridPolicy) => {
  const sections = trackPhases(ticks, policy, true)
  if (sections) return sections
  const votes = collectBarVotes(ticks)
  const winner = strongestVotePhase(votes, policy)
  if (winner === null) return null
  const phase = phaseOf(winner - ticks[0].step)
  return checkPhases(ticks, votes, [{ startIndex: 0, phase }], policy, true)
}

export const prepareDynamicFrames = (
  windows: readonly DynamicBeatWindowEvidence[],
  duration: number,
  policy: DynamicBeatGridPolicy,
  minBpm: number,
  maxBpm: number
) => {
  // 以本次分析选择的 BPM 范围为准，限制帧数组及频率搜索开销。
  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > policy.windowDurationSec * policy.maxWindows ||
    (duration * minBpm) / 60 > policy.maxBeats ||
    ((maxBpm - minBpm) * duration) / 15 > policy.maxBeats * 10
  )
    return null
  const frames = mergeFrames(windows, duration)
  if (
    !frames ||
    frames.peaks.length < 4 * policy.minSegmentBeats ||
    frames.peaks.length > policy.maxBeats
  )
    return null
  let decoded: ReturnType<typeof dbnBeatsFromLogits> | undefined
  let pulse: number[] | undefined
  return {
    ...frames,
    localPulse: () => (pulse ??= localPulseFromLogits(frames.beats, minBpm, maxBpm)),
    decode: () => (decoded ??= dbnBeatsFromLogits(frames.beats, frames.downbeats))
  }
}

// DBN 给出拍序和小节位置。PLP 只给出局部拍序，小节位置要从实测峰独立恢复。
export const trackDynamicDbnEvidence = (
  frames: NonNullable<ReturnType<typeof prepareDynamicFrames>>,
  policy: DynamicBeatGridPolicy,
  continuous = false
) => {
  const { beats, downbeats, beatsPerBar } = frames.decode()
  if (beatsPerBar !== BAR)
    return { status: 'unresolved' as const, reason: `dbn-meter:${beatsPerBar}` }
  if (beats.length > policy.maxBeats || downbeats.length < policy.minDownbeatEvidenceCount)
    return { status: 'unresolved' as const, reason: 'dbn-beat-count' }
  return matchTrackedPeaks(frames.peaks, policy, beats, beats.indexOf(downbeats[0]), continuous)
}

export const trackDynamicLocalPulse = (
  frames: NonNullable<ReturnType<typeof prepareDynamicFrames>>,
  policy: DynamicBeatGridPolicy
) => {
  const beats = frames.localPulse()
  if (beats.length < policy.minSegmentBeats || beats.length > policy.maxBeats)
    return { status: 'unresolved' as const, reason: 'plp-beat-count' }
  return matchTrackedPeaks(frames.peaks, policy, beats, null)
}

export const trackReviewPulse = (
  frames: NonNullable<ReturnType<typeof prepareDynamicFrames>>,
  policy: DynamicBeatGridPolicy,
  source: 'dbn' | 'plp',
  narrow = false
) => {
  const decoded = frames.decode()
  if (decoded.beatsPerBar !== BAR)
    return { status: 'unresolved' as const, reason: `dbn-meter:${decoded.beatsPerBar}` }
  const beats = source === 'dbn' ? decoded.beats : frames.localPulse()
  if (beats.length < policy.minSegmentBeats || beats.length > policy.maxBeats)
    return { status: 'unresolved' as const, reason: 'review-beat-count' }
  return matchTrackedPeaks(frames.peaks, policy, beats, null, true, narrow ? 'narrow' : 'review')
}

// 推算出的拍只占拍序。拟合、残差和第一拍复核都只使用邻近的真实观测。
const matchTrackedPeaks = (
  input: readonly Peak[],
  policy: DynamicBeatGridPolicy,
  beats: readonly number[],
  firstBar: number | null,
  continuous = false,
  review?: 'review' | 'narrow'
) => {
  const tracker = continuous ? 'continuous' : firstBar === null ? 'plp' : 'dbn'
  const reject = (reason: string) => ({
    status: 'unresolved' as const,
    reason: `${tracker}-${reason}`
  })
  const ticks: Tick[] = []
  const peaks = input.filter(isMeasuredPeak)
  // 连续路径只借用跟踪器的拍序。量化帧可与实测峰有偏移，最终时间必须
  // 单独通过原始峰的残差、局部竞争节奏和全曲拍序检查。
  const tolerance = continuous
    ? ((review === 'narrow' ? 1 : 2) * policy.maxResidualMs) / 1000
    : policy.downbeatMatchToleranceSec
  let step = 0
  let streak = 0
  let strength = 0
  let outside = 0
  for (const peak of peaks) {
    strength += peak.beat
    while (step < beats.length && beats[step] < peak.timeSec - tolerance) step++
    if (step === beats.length || beats[step] > peak.timeSec + tolerance) {
      outside += peak.beat
      if (isCompetingPeak(peak) && ++streak >= 2 * BAR) return reject('competing-pulse')
      continue
    }
    if (ticks.length && peak.timeSec - ticks[ticks.length - 1].timeSec > policy.windowDurationSec)
      return reject('peak-gap')
    ticks.push({ ...peak, step })
    step++
    streak = 0
  }
  if (outside > strength * MAX_OFFBEAT_STRENGTH_RATIO) return reject('competing-pulse')
  if (ticks.length < policy.minSegmentBeats || ticks.length < beats.length * MIN_PEAK_COVERAGE)
    return reject('peak-coverage')
  const first = ticks[0].step
  let bars =
    firstBar === null || continuous
      ? trackPhases(ticks, policy)
      : checkPhases(
          ticks,
          collectBarVotes(ticks),
          [{ startIndex: 0, phase: phaseOf(firstBar - first) }],
          policy
        )
  // 保留原有可靠的分段小节线。预先按运行时的分母计算错配，只有小节线
  // 本身有争议时，才按分段或全曲证据选最强位置。时间拟合仍使用原始峰值。
  const disputed =
    !bars ||
    bars.missingDownbeats + bars.conflicts >
      (bars.observed + bars.missingDownbeats) * policy.maxDownbeatMismatchRatio
  if (review && disputed) bars = strongestBarPhase(ticks, policy)
  if (!bars) return reject('downbeat-evidence')
  const missing = ticks[ticks.length - 1].step - first + 1 - ticks.length
  return {
    status: 'ok' as const,
    ...bars,
    disputed,
    firstStep: first,
    missing,
    rejected: peaks.length - ticks.length
  }
}

// 弱峰只能佐证已经由两端实测拍确定的等分间隔，不能新增锚点、改变小节
// 投票或计入实测命中。至少两个相邻的正峰同时对齐才视为局部脉冲。
export const hasUnsupportedBeatGap = (
  peaks: readonly Peak[],
  lines: readonly { sec: number }[],
  start: number,
  end: number,
  policy: DynamicBeatGridPolicy
) => {
  if (end - start <= policy.maxInferredGapBeats) return false
  if (end - start > policy.maxInferredGapBeats * 2) return true
  const tolerance = policy.downbeatMatchToleranceSec
  let cursor = 0
  let lastSupported = start
  let previous = -1
  for (let i = start + 1; i < end; i++) {
    const sec = lines[i].sec
    while (cursor < peaks.length && peaks[cursor].timeSec < sec - tolerance) cursor++
    if (
      cursor === peaks.length ||
      peaks[cursor].timeSec > sec + tolerance ||
      peaks[cursor].beat <= 0 ||
      isMeasuredPeak(peaks[cursor])
    )
      continue
    if (previous === i - 1) {
      if (previous - lastSupported > policy.maxInferredGapBeats) return true
      lastSupported = i
    }
    previous = i
    cursor++
  }
  return end - lastSupported > policy.maxInferredGapBeats
}

const agreesWithBothSides = (
  points: readonly DynamicFitPoint[],
  right: number,
  period: number,
  span: number,
  policy: DynamicBeatGridPolicy
) => {
  const stable = (from: number) => {
    const a = points[from]
    const b = points[from + BAR - 1]
    if (!a || !b || b.ordinal - a.ordinal > 2 * BAR) return false
    const observed = (b.timeSec - a.timeSec) / (b.ordinal - a.ordinal)
    for (let i = from + 1; i < from + BAR - 1; i++) {
      const expected = a.timeSec + (points[i].ordinal - a.ordinal) * observed
      if (Math.abs(points[i].timeSec - expected) * 1000 > policy.maxResidualMs) return false
    }
    return Math.abs(observed - period) * span < period / 4
  }
  return stable(right - BAR) && stable(right)
}

// DBN 可能为了保持小节相位而在短缺口中多补一拍。仅当两条路径匹配了
// 完全相同的实测峰，且每处拍数差异都由两端速度证实时，才改用局部拍序。
export const preservesPulseAcrossBarChange = (
  decoded: readonly DynamicFitPoint[],
  local: readonly DynamicFitPoint[],
  policy: DynamicBeatGridPolicy
) => {
  if (decoded.length !== local.length) return false
  let changed = false
  for (let i = 0; i < local.length; i++) {
    if (local[i].timeSec !== decoded[i].timeSec) return false
    if (!i) continue
    const span = local[i].ordinal - local[i - 1].ordinal
    const original = decoded[i].ordinal - decoded[i - 1].ordinal
    if (span === original) continue
    if (original - span !== 1 || span > policy.maxInferredGapBeats) return false
    const period = (local[i].timeSec - local[i - 1].timeSec) / span
    if (!agreesWithBothSides(local, i, period, span, policy)) return false
    changed = true
  }
  return changed
}

// 短过门的两端必须是实测拍。两侧各四个实测拍的速度若都能推到另一端
// （误差小于四分之一拍），或另一条路径给出相同拍数和相近位置，允许标记复听。
export const supportsReviewGap = (
  lines: readonly { sec: number }[],
  start: number,
  end: number,
  points: readonly DynamicFitPoint[],
  right: number,
  other: readonly number[],
  policy: DynamicBeatGridPolicy
) => {
  const span = end - start
  if (span > 2 * policy.maxInferredGapBeats) return false
  const period = (lines[end].sec - lines[start].sec) / span
  if (agreesWithBothSides(points, right, period, span, policy)) return true

  const tolerance = policy.maxResidualMs / 1000
  const index = other.findIndex((t) => t >= lines[start].sec - tolerance)
  if (index < 0 || index + span >= other.length) return false
  let matched = 0
  for (let i = 0; i <= span; i++) {
    if (Math.abs(other[index + i] - lines[start + i].sec) <= tolerance) matched++
    else if (i === 0 || i === span) return false
  }
  return matched - 2 >= (span - 1) * 0.75
}

// 借鉴 beatgrid 分段搜索的 16 秒窗和 4 秒步长。把未选中的强峰也纳入局部复核，
// 避免整曲误差很小，却把一段持续变速或错拍当成零星噪声。
export const hasLocalPulseConflict = (
  peaks: readonly Peak[],
  lines: readonly { sec: number }[],
  policy: DynamicBeatGridPolicy,
  review: 'strict' | 'review' | 'complete' = 'strict'
) => {
  const measured = peaks.filter(isMeasuredPeak)
  const tolerance = policy.maxResidualMs / 1000
  // 普通复听允许零星偏拍，完整拍序允许一小节的分歧。全曲仍按原强度上限复核。
  if (review !== 'strict') {
    let line = 0
    let streak = 0
    let strength = 0
    let outside = 0
    for (const peak of measured) {
      strength += peak.beat
      while (line < lines.length && lines[line].sec < peak.timeSec - tolerance) line++
      if (line < lines.length && lines[line].sec <= peak.timeSec + tolerance) {
        line++
        streak = 0
      } else {
        outside += peak.beat
        if (++streak >= (review === 'complete' ? 2 * BAR : BAR)) return true
      }
    }
    if (outside > strength * MAX_OFFBEAT_STRENGTH_RATIO) return true
  }
  const limit = review !== 'strict' ? 1 - MIN_PEAK_COVERAGE : MAX_OFFBEAT_STRENGTH_RATIO
  let first = 0
  let firstLine = 0
  for (let start = 0; first < measured.length; start += 4) {
    while (first < measured.length && measured[first].timeSec < start) first++
    while (firstLine < lines.length && lines[firstLine].sec < start - tolerance) firstLine++
    let line = firstLine
    let i = first
    let strength = 0
    let outside = 0
    for (; i < measured.length && measured[i].timeSec < start + 16; i++) {
      const peak = measured[i]
      strength += peak.beat
      while (line < lines.length && lines[line].sec < peak.timeSec - tolerance) line++
      if (line < lines.length && lines[line].sec <= peak.timeSec + tolerance) line++
      else outside += peak.beat
    }
    if (i - first >= policy.minSegmentBeats && outside > strength * limit) return true
  }
  return false
}

export const trackDynamicFrameEvidence = (
  windows: readonly DynamicBeatWindowEvidence[],
  duration: number,
  policy: DynamicBeatGridPolicy,
  minBpm: number,
  maxBpm: number
) => {
  const frames = prepareDynamicFrames(windows, duration, policy, minBpm, maxBpm)
  if (!frames) return null
  const { peaks } = frames
  const pulse = findPulse(peaks, duration, minBpm, maxBpm)
  if (!pulse) return null
  const { anchor, period } = pulse
  const ticks: Tick[] = []
  let rejected = 0
  let strength = 0
  let outside = 0
  let streak = 0
  for (const peak of peaks) {
    const step = Math.round((peak.timeSec - anchor) / period)
    if (!isMeasuredPeak(peak)) continue
    strength += peak.beat
    if (Math.abs(peak.timeSec - anchor - step * period) > policy.maxResidualMs / 1000) {
      rejected++
      outside += peak.beat
      // 多窗共同确认的另一串强峰不能当作漏拍跨过。
      if (isCompetingPeak(peak) && ++streak >= 2 * BAR) return null
      continue
    }
    streak = 0
    if (ticks.length) {
      const gap = step - ticks[ticks.length - 1].step
      if (gap === 0 && peak.timeSec - ticks[ticks.length - 1].timeSec <= 4 / FPS) {
        if (peak.beat > ticks[ticks.length - 1].beat) ticks[ticks.length - 1] = { ...peak, step }
        continue
      }
      if (gap <= 0 || gap * period > policy.windowDurationSec) return null
    }
    ticks.push({ ...peak, step })
  }
  if (ticks.length < 4 * policy.minSegmentBeats || outside > strength * MAX_OFFBEAT_STRENGTH_RATIO)
    return null
  const total = ticks[ticks.length - 1].step - ticks[0].step + 1
  if (ticks.length < total * MIN_PEAK_COVERAGE || total > policy.maxBeats) return null
  const bars = trackPhases(ticks, policy)
  if (!bars) return null
  return { ...bars, missing: total - ticks.length, rejected }
}
