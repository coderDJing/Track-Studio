import type { WaveformRgbColor } from './beatGridRawWaveformShape'

// 基于 FRKB AI DJ Machine 的 magenta-ice-v2，各频段按占比从柔和色过渡到主色。
export const DARK_WAVEFORM_BANDS = {
  low: { r: 219, g: 133, b: 172 },
  lowDominant: { r: 215, g: 63, b: 110 },
  mid: { r: 239, g: 234, b: 226 },
  midDominant: { r: 95, g: 231, b: 155 },
  high: { r: 155, g: 206, b: 235 },
  highDominant: { r: 91, g: 164, b: 251 },
  neutral: 232
}

// 日间灰底需要更深的色阶，弱信号也要保留足够的对比度。
export const LIGHT_WAVEFORM_BANDS = {
  low: { r: 181, g: 102, b: 145 },
  lowDominant: { r: 197, g: 48, b: 100 },
  mid: { r: 176, g: 154, b: 129 },
  midDominant: { r: 19, g: 135, b: 80 },
  high: { r: 96, g: 151, b: 192 },
  highDominant: { r: 41, g: 121, b: 217 },
  neutral: 140
}

export type WaveformBandPalette = typeof DARK_WAVEFORM_BANDS

export const resolveWaveformBandPalette = (theme: 'light' | 'dark') =>
  theme === 'light' ? LIGHT_WAVEFORM_BANDS : DARK_WAVEFORM_BANDS

const MID_WEIGHT = 0.28
const BAND_POWER = 1.85

// 混色占比从 33% 到 95% 平滑过渡，避免主频交替时跳色。
const dominantWeight = (share: number) => {
  const t = Math.max(0, Math.min(1, (share - 0.33) / 0.62))
  return share * t * t * (3 - 2 * t)
}

export const mixWaveformBandColor = (
  colors: WaveformBandPalette,
  low: number,
  mid: number,
  high: number,
  peakAmplitude: number
): WaveformRgbColor => {
  const floor = Math.min(low, mid, high)
  const peak = Math.max(low, mid, high)
  if (peak === 0) return colors.mid

  // 去掉三个频段共有的能量，让主频的颜色更突出。三者相等时保留原比例。
  const base = peak - floor > 1e-6 ? floor : 0
  const scale = peak - base
  const l = ((low - base) / scale) ** BAND_POWER
  const m = ((mid - base) / scale) ** BAND_POWER * MID_WEIGHT
  const h = ((high - base) / scale) ** BAND_POWER
  const weight = l + m + h

  // 频段缓存只保留相对比例，用显示增益生效前的峰值（0～1）独立控制饱和度。
  const saturation = 0.55 + 0.45 * Math.min(1, Math.max(0, peakAmplitude))
  const neutral = (1 - saturation) * colors.neutral
  const bass = dominantWeight(l / weight) * saturation
  const mint = dominantWeight(m / weight) * saturation
  const treble = dominantWeight(h / weight) * saturation
  const softLow = (l / weight) * saturation - bass
  const softMid = (m / weight) * saturation - mint
  const softHigh = (h / weight) * saturation - treble
  const channel = (key: keyof WaveformRgbColor) =>
    Math.round(
      neutral +
        softLow * colors.low[key] +
        bass * colors.lowDominant[key] +
        softMid * colors.mid[key] +
        mint * colors.midDominant[key] +
        softHigh * colors.high[key] +
        treble * colors.highDominant[key]
    )
  return { r: channel('r'), g: channel('g'), b: channel('b') }
}
