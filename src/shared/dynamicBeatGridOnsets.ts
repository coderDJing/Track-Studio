import type { DynamicBeatGridPolicy, DynamicBeatWindowEvidence } from './dynamicBeatGridTypes'
import type { DynamicFitPoint } from './dynamicBeatGridFit'

export const ONSET_RATE = 200

// 每 5 ms 统计全频、相邻采样差分和低频的能量增量。与前 15 ms 的最大值
// 比较，避免把持续发声当成一串新起音。不会保留 PCM。
export const measureStereoOnsets = (audio: Float32Array, rate: number) => {
  const result = new Float32Array(Math.floor((audio.length * ONSET_RATE) / (2 * rate)))
  const history = new Float64Array(9)
  const alpha = 1 - Math.exp((-2 * Math.PI * 180) / rate)
  let last = 0
  let bass = 0
  const rise = (i: number, channel: number, energy: number) => {
    const x = Math.sqrt(energy)
    const delta = x - Math.max(history[channel], history[channel + 3], history[channel + 6])
    history[channel + 3 * (i % 3)] = x
    return Math.max(0, delta)
  }
  let frame = 0
  for (let i = 0; i < result.length; i++) {
    const end = Math.floor(((i + 1) * rate) / ONSET_RATE)
    let full = 0
    let high = 0
    let low = 0
    for (; frame < end; frame++) {
      const sample = (audio[frame * 2] + audio[frame * 2 + 1]) * 0.5
      bass += alpha * (sample - bass)
      full += sample * sample
      low += bass * bass
      high += (sample - last) ** 2
      last = sample
    }
    if (i >= 3) result[i] = rise(i, 0, full) + rise(i, 1, high) + rise(i, 2, low)
    else {
      history[3 * i] = Math.sqrt(full)
      history[3 * i + 1] = Math.sqrt(high)
      history[3 * i + 2] = Math.sqrt(low)
    }
  }
  return result
}

export const mergeOnsetStrength = (
  windows: readonly DynamicBeatWindowEvidence[],
  duration: number
) => {
  if (!windows.some((w) => w.onsetStrength?.length)) return undefined
  const values = new Float32Array(Math.ceil(duration * ONSET_RATE))
  for (const w of windows) {
    if (!w.onsetStrength) continue
    const offset = Math.round(w.startAudioSec * ONSET_RATE)
    for (let i = 0; i < w.onsetStrength.length && i + offset < values.length; i++)
      values[i + offset] = Math.max(values[i + offset], w.onsetStrength[i])
  }
  return values
}

// 必须有连续邻域的共同支持才修正系统性偏差。修正值受现有时间
// 容差限制，原始模型强峰仍用于独立的逐拍复核。
export const onsetAnchorTimes = (
  points: readonly DynamicFitPoint[],
  strength: Float32Array | undefined,
  policy: DynamicBeatGridPolicy
) => {
  const times = points.map((p) => p.timeSec)
  if (!strength) return times
  const radius = Math.round((policy.maxResidualMs * 2 * ONSET_RATE) / 1000)
  const profiles = times.map((time) => {
    const center = Math.round(time * ONSET_RATE)
    const energy = new Float32Array(2 * radius + 1)
    let max = 0
    for (let i = 0; i < energy.length; i++) {
      const frame = center - radius + i
      for (let d = -2; d <= 2; d++) energy[i] = Math.max(energy[i], strength[frame + d] ?? 0)
      max = Math.max(max, energy[i])
    }
    if (max > 0) for (let i = 0; i < energy.length; i++) energy[i] /= max
    return energy
  })
  const limit = (policy.p95ResidualMs - 1) / 1000
  return times.map((time, i) => {
    const votes = new Float32Array(2 * radius + 1)
    let count = 0
    for (let j = Math.max(0, i - 12); j <= Math.min(i + 12, points.length - 1); j++) {
      if (Math.abs(points[j].ordinal - points[i].ordinal) > 12) continue
      for (let k = 0; k < votes.length; k++) votes[k] += profiles[j][k]
      count++
    }
    let best = radius
    for (let k = 0; k < votes.length; k++) if (votes[k] > votes[best]) best = k
    if (
      Math.abs(best - radius) / ONSET_RATE < policy.downbeatMatchToleranceSec ||
      votes[best] < Math.max(8, count * 0.6) ||
      votes[best] - votes[radius] < count * 0.2
    )
      return time
    return time + Math.sign(best - radius) * limit
  })
}
