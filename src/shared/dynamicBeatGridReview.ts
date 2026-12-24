import type { DynamicBeatGridPolicy } from './dynamicBeatGridTypes'
import { ONSET_RATE } from './dynamicBeatGridOnsets'

export type CompletePulse = {
  beats: readonly number[]
  firstStep: number
  onsets: Float32Array
}

// 最终复听网格允许额外四小节尾奏。扩展部分受秒数和全曲比例双重限制，
// 不改变前奏预算，也不改变已经通过的网格。
export const reviewTailLimit = (
  policy: DynamicBeatGridPolicy,
  durationSec: number,
  bpm: number
) => {
  const usual = policy.maxHeadTailExtrapolatedBeats
  const seconds = Math.min(policy.windowDurationSec, durationSec * 0.2)
  return Math.max(usual, Math.min(usual + 16, Math.floor((seconds * bpm) / 60)))
}

// 长缺口必须有连续的逐拍跟踪结果。分开检查跟踪器和最终网格，
// 两者都要对齐弱拍峰或独立 PCM 起音。推断拍仍不计入实测命中。
export const supportsTrackedGap = (params: {
  pulse: CompletePulse
  peaks: readonly { timeSec: number }[]
  lines: readonly { sec: number }[]
  start: number
  end: number
  ordinal: number
  minBpm: number
  policy: DynamicBeatGridPolicy
}) => {
  const { pulse, peaks, lines, start, end, ordinal, minBpm, policy } = params
  const { beats, firstStep, onsets } = pulse
  const first = firstStep + ordinal
  const span = end - start
  if (
    span <= 1 ||
    first < 0 ||
    first + span >= beats.length ||
    lines[end].sec - lines[start].sec > policy.windowDurationSec
  )
    return false
  const tolerance = policy.maxResidualMs / 1000
  const radius = Math.round(tolerance * ONSET_RATE)
  const supported = (sec: number) => {
    const center = Math.round(sec * ONSET_RATE)
    let near = 0
    let local = 0
    let total = 0
    for (let i = -4 * radius; i <= 4 * radius; i++) {
      const energy = onsets[center + i] ?? 0
      total += energy
      local = Math.max(local, energy)
      if (Math.abs(i) <= radius) near = Math.max(near, energy)
    }
    return (
      (near > (2 * total) / (8 * radius + 1) && near >= 0.95 * local) ||
      peaks.some((p) => Math.abs(p.timeSec - sec) <= tolerance)
    )
  }
  let trackedHits = 0
  let gridHits = 0
  for (let i = 1; i <= span; i++) {
    const time = beats[first + i]
    const step = time - beats[first + i - 1]
    if (!Number.isFinite(step) || step <= 0 || step > (2 * 60) / minBpm) return false
    if (i === span) break
    if (supported(time)) trackedHits++
    if (supported(lines[start + i].sec)) gridHits++
  }
  // 平均每小节至少一拍有证据，且不可跨越长时间的实际静音。
  if (Math.min(trackedHits, gridHits) * 4 < span - 1) return false
  let silent = 0
  const endFrame = Math.round(lines[end].sec * ONSET_RATE)
  for (let i = Math.round(lines[start].sec * ONSET_RATE); i < endFrame; i++) {
    if (onsets[i] > 0) silent = 0
    else if (++silent >= 4 * ONSET_RATE) return false
  }
  return true
}
