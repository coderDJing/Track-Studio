import type { RawWaveformData } from '@renderer/composables/mixtape/types'
import {
  resolveRawFftBandProfile as resolveSharedRawFftBandProfile,
  type RawFftBandProfile,
  type RawWaveformRgbColor
} from '@shared/rawWaveformColor'
import { resolveSaturatedWaveformColor } from '@shared/waveformDisplayColor'
import { mixWaveformBandColor, type WaveformBandPalette } from './waveformBandPalette'

export type { RawFftBandProfile, RawWaveformRgbColor }

export const resolveRawFftBandProfile = (
  rawData: RawWaveformData,
  startFrame: number,
  endFrame: number,
  peakFrame: number,
  colors: WaveformBandPalette,
  maxSamplesPerPixel?: number
): RawFftBandProfile | null => {
  const peakAmplitude = Math.max(
    Math.abs(rawData.minLeft[peakFrame] || 0),
    Math.abs(rawData.maxLeft[peakFrame] || 0),
    Math.abs(rawData.minRight[peakFrame] || 0),
    Math.abs(rawData.maxRight[peakFrame] || 0)
  )
  const colorIndex = rawData.compactColorIndex
  if (!colorIndex?.length) {
    const profile = resolveSharedRawFftBandProfile(
      rawData,
      startFrame,
      endFrame,
      maxSamplesPerPixel
    )
    if (!profile) return null
    const { bands } = profile
    return {
      bands,
      color: mixWaveformBandColor(colors, bands.low, bands.mid, bands.high, peakAmplitude)
    }
  }

  const rate = Math.max(1, Number(rawData.rate) || 1)
  const startSec = Math.max(0, Number(rawData.startSec) || 0)
  const globalStartFrame = Math.floor(startSec * rate)
  const divisor = Math.max(1, Math.floor(Number(rawData.compactColorRateDivisor) || 1))
  const colorStartFrame = Math.max(0, Math.floor(Number(rawData.compactColorStartFrame) || 0))
  const colorFrame = (frame: number) =>
    Math.max(
      0,
      Math.min(
        colorIndex.length - 1,
        Math.floor((globalStartFrame + frame) / divisor) - colorStartFrame
      )
    )
  const first = colorFrame(startFrame)
  const last = colorFrame(endFrame)
  const { compactColorLow: lows, compactColorMid: mids, compactColorHigh: highs } = rawData
  if (
    rawData.nativeWaveformKind === 'rekordbox-rgb' ||
    rawData.nativeWaveformKind === 'engine-dj' ||
    !lows ||
    !mids ||
    !highs
  ) {
    // 原生 RGB 只有成品颜色，保留其原有显示方式。
    let r = 0
    let g = 0
    let b = 0
    for (let index = first; index <= last; index += 1) {
      r = Math.max(r, rawData.compactColorRed?.[index] || 0)
      g = Math.max(g, rawData.compactColorGreen?.[index] || 0)
      b = Math.max(b, rawData.compactColorBlue?.[index] || 0)
    }
    if (!r && !g && !b) return null
    return {
      bands: { low: 0, mid: 0, high: 0 },
      color: resolveSaturatedWaveformColor({ r, g, b })
    }
  }

  // 高度整形仍使用整列各频段的最大值，配色只取峰值所在帧，避免混入其他瞬态。
  let low = 0
  let mid = 0
  let high = 0
  for (let index = first; index <= last; index += 1) {
    low = Math.max(low, lows[index] || 0)
    mid = Math.max(mid, mids[index] || 0)
    high = Math.max(high, highs[index] || 0)
  }
  const maxBand = Math.max(low, mid, high, 1)
  const selected = colorFrame(peakFrame)
  return {
    bands: { low: low / maxBand, mid: mid / maxBand, high: high / maxBand },
    color: mixWaveformBandColor(
      colors,
      lows[selected] ?? 0,
      mids[selected] ?? 0,
      highs[selected] ?? 0,
      peakAmplitude
    )
  }
}
