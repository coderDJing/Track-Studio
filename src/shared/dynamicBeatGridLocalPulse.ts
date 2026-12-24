import { BEAT_THIS_FRAME_RATE as FPS } from './dynamicBeatGridTypes'

// Predominant Local Pulse (Grosche & Müller, 2011). 用 Beat This 的 beat 概率作为
// 输入，与 librosa.beat.plp 的默认窗宽一致。仅计算选定 BPM 范围内的频率。
// 每个窗保留主频、相位，叠加后提取脉冲，供实测峰确定拍序。
const SIZE = 384
const HALF = SIZE / 2
const ANGLE = (2 * Math.PI) / SIZE
const hann = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos(i * ANGLE))
const cos = Float64Array.from({ length: HALF + 1 }, (_, k) => Math.cos(k * ANGLE))
const sin = Float64Array.from({ length: HALF + 1 }, (_, k) => Math.sin(k * ANGLE))

export const localPulseFromLogits = (
  logits: Float64Array,
  minBpm: number,
  maxBpm: number
): number[] => {
  const binBpm = (60 * FPS) / SIZE
  const low = Math.max(1, Math.ceil(minBpm / binBpm))
  const high = Math.min(HALF - 1, Math.floor(maxBpm / binBpm))
  const n = logits.length
  if (!(low <= high) || n < SIZE || !logits.some((x) => x > 0)) return []
  const activation = logits.map((x) => 1 / (1 + Math.exp(-x)))
  const re = new Float64Array(high + 2)
  const im = new Float64Array(high + 2)
  const pulse = new Float64Array(n)
  const weights = new Float64Array(n)

  // 首窗居中在第零帧。矩形窗的相邻频点线性组合等价于时域乘 Hann。
  for (let k = low - 1; k <= high + 1; k++) {
    for (let j = 0; j < HALF; j++) {
      const angle = (j + HALF) * ANGLE * k
      re[k] += activation[j] * Math.cos(angle)
      im[k] -= activation[j] * Math.sin(angle)
    }
  }
  for (let center = 0; center < n; center++) {
    let bestPower = 0
    let bin = 0
    let real = 0
    let imaginary = 0
    for (let k = low; k <= high; k++) {
      const a = 2 * re[k] - re[k - 1] - re[k + 1]
      const b = 2 * im[k] - im[k - 1] - im[k + 1]
      const power = a * a + b * b
      if (power > bestPower) {
        bestPower = power
        bin = k
        real = a
        imaginary = b
      }
    }
    // 只保留相位。跳过数值噪声，避免把无声段放大成拍线。
    if (bestPower > 1e-10) {
      const magnitude = Math.sqrt(bestPower)
      let a = real / magnitude
      let b = imaginary / magnitude
      const c = cos[bin]
      const s = sin[bin]
      for (let j = 0; j < SIZE; j++) {
        const frame = center + j - HALF
        if (frame >= 0 && frame < n) {
          pulse[frame] += a * hann[j]
          weights[frame] += hann[j] * hann[j]
        }
        const next = a * c - b * s
        b = a * s + b * c
        a = next
      }
    }
    // 滑动 DFT，每步只更新出窗和入窗的两帧，不分配全曲时频矩阵。
    const change = (activation[center + HALF] ?? 0) - (activation[center - HALF] ?? 0)
    for (let k = low - 1; k <= high + 1; k++) {
      const a = re[k] + change
      re[k] = a * cos[k] - im[k] * sin[k]
      im[k] = a * sin[k] + im[k] * cos[k]
    }
  }
  for (let i = 0; i < n; i++) pulse[i] = weights[i] ? pulse[i] / weights[i] : 0
  const times: number[] = []
  for (let i = 1; i < n - 1; i++) {
    if (pulse[i] > 0 && pulse[i] > pulse[i - 1] && pulse[i] >= pulse[i + 1]) times.push(i / FPS)
  }
  return times
}
