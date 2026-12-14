import { drawFrkbColumn, frkbLayers } from './frkbWaveformLayers'
import { drawFrkbOverview } from './rekordboxWaveformRenderer'
import { WAVEFORM_GLOBAL_OVERVIEW_RATE } from '@shared/waveformSurfaceCache'
import type { CompactVisualWaveformData } from '@shared/compactVisualWaveform'
import { drawNativeOverviewRaster } from './nativeWaveformRasterRenderer'
import { resolveWaveformTimelineTickThemeVariant } from './waveformTimelineTicks'
import {
  mixWaveformBandColor,
  resolveWaveformBandPalette,
  type WaveformBandPalette
} from './waveformBandPalette'
import { resolveSaturatedWaveformColor } from '@shared/waveformDisplayColor'
import {
  RAW_ENERGY_PRESENCE_FLOOR_AMP,
  resolveRawEnergyShapeParamsByDuration,
  shapeRawEnergyAmpValue
} from '@renderer/components/beatGridRawWaveformEnvelope'
import {
  resolveRekordboxRgbHeightAmp,
  type WaveformRgbColor
} from '@renderer/components/beatGridRawWaveformShape'

type CompactVisualWaveformCanvasContext =
  CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

type CompactVisualWaveformRenderable = CompactVisualWaveformData

type CompactVisualWaveformLayout = 'full' | 'top-half' | 'bottom-half'

type CompactVisualWaveformColumn = {
  ampTop: number
  ampBottom: number
  color: WaveformRgbColor
  core: number
}

type DrawCompactVisualWaveformOptions = {
  width: number
  height: number
  data: CompactVisualWaveformRenderable | null
  rangeStartSec: number
  rangeDurationSec: number
  timeBasisOffsetMs?: number
  waveformLayout?: CompactVisualWaveformLayout
  showDetailHighlights?: boolean
  showCenterLine?: boolean
  themeVariant?: 'light' | 'dark'
  waveformGain?: number
}

const HALF_WAVEFORM_AMPLITUDE_RATIO = 0.8
const amplitudeScale = (height: number, layout: CompactVisualWaveformLayout) =>
  layout === 'full'
    ? Math.max(1, Math.round(height / 2) - 2)
    : Math.max(1, Math.floor((height - 2) * HALF_WAVEFORM_AMPLITUDE_RATIO))
const COMPACT_FALLBACK_COLOR: WaveformRgbColor = { r: 235, g: 242, b: 248 }
const DETAIL_HIGHLIGHT_DARK = '255, 255, 255'
const DETAIL_HIGHLIGHT_LIGHT = '15, 23, 42'
const CENTER_LINE_DARK = 'rgba(210, 236, 255, 0.28)'
const CENTER_LINE_LIGHT = 'rgba(43, 102, 217, 0.18)'

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const clamp01 = (value: number) => clamp(Number.isFinite(value) ? value : 0, 0, 1)

const resolveWaveformGain = (value?: number) => {
  if (typeof value === 'undefined') return 1
  const numeric = Number(value)
  return Number.isFinite(numeric) ? clamp(numeric, 0, 16) : 1
}

const resolveDetailFrames = (data: CompactVisualWaveformRenderable) =>
  Math.max(0, Math.min(data.detailPeakTop?.length || 0, data.detailPeakBottom?.length || 0))

const resolveDataStartSec = (_data: CompactVisualWaveformRenderable, timeBasisOffsetMs?: number) =>
  Math.max(0, Number(timeBasisOffsetMs) || 0) / 1000

const readByte = (values: Uint8Array | undefined, index: number, fallback = 0) => {
  if (!values?.length) return fallback
  return values[clamp(Math.floor(index), 0, values.length - 1)] ?? fallback
}

const resolveDetailFrameEnergy = (
  data: CompactVisualWaveformRenderable,
  localFrame: number,
  globalFrame: number
) => {
  const top = clamp01((data.detailPeakTop[localFrame] || 0) / 255)
  const bottom = clamp01((data.detailPeakBottom[localFrame] || 0) / 255)
  const bodyRateDivisor = Math.max(1, Math.floor(Number(data.bodyRateDivisor) || 1))
  const body = readByte(
    data.detailBody,
    Math.floor(globalFrame / bodyRateDivisor),
    Math.round(Math.max(top, bottom) * 255)
  )
  return data.nativeColorSource ? clamp01(Math.max(body / 255, (top + bottom) * 0.32)) : body / 255
}

const resolveCompactColorProfile = (
  data: CompactVisualWaveformRenderable,
  peakFrame: number,
  selectedAmplitude: number,
  palette: WaveformBandPalette
) => {
  const divisor = Math.max(1, Math.floor(Number(data.colorRateDivisor) || 1))
  const colorFrames = Math.min(
    data.colorIndex?.length || 0,
    (data.nativeColorSource ? data.colorRed : data.colorLow)?.length || 0,
    (data.nativeColorSource ? data.colorGreen : data.colorMid)?.length || 0,
    (data.nativeColorSource ? data.colorBlue : data.colorHigh)?.length || 0
  )
  if (!colorFrames) return null

  const selectedIndex = clamp(Math.floor(peakFrame / divisor), 0, colorFrames - 1)
  const low = data.colorLow?.[selectedIndex] || 0
  const mid = data.colorMid?.[selectedIndex] || 0
  const high = data.colorHigh?.[selectedIndex] || 0
  const maxBand = Math.max(low, mid, high)
  let color: WaveformRgbColor
  if (data.nativeColorSource) {
    const r = data.colorRed[selectedIndex]
    const g = data.colorGreen[selectedIndex]
    const b = data.colorBlue[selectedIndex]
    color = r || g || b ? resolveSaturatedWaveformColor({ r, g, b }) : COMPACT_FALLBACK_COLOR
  } else {
    color = mixWaveformBandColor(palette, low, mid, high, selectedAmplitude)
  }

  return {
    frequencyRatios:
      maxBand > 0
        ? {
            low: clamp01(low / maxBand),
            mid: clamp01(mid / maxBand),
            high: clamp01(high / maxBand)
          }
        : undefined,
    color
  }
}

const resolveCompactVisualColumn = (
  data: CompactVisualWaveformRenderable,
  localStartFrame: number,
  localEndFrame: number,
  waveformGain: number,
  palette: WaveformBandPalette
): CompactVisualWaveformColumn | null => {
  const detailFrames = resolveDetailFrames(data)
  if (!detailFrames) return null
  const safeStart = clamp(localStartFrame, 0, detailFrames - 1)
  const safeEnd = clamp(localEndFrame, safeStart, detailFrames - 1)
  let peakFrame = safeStart
  let peak = 0
  let energySum = 0
  let energyPeak = 0
  for (let frame = safeStart; frame <= safeEnd; frame += 1) {
    const sample = Math.max(data.detailPeakTop[frame], data.detailPeakBottom[frame])
    if (sample >= peak) {
      peak = sample
      peakFrame = frame
    }
    const energy = clamp01(resolveDetailFrameEnergy(data, frame, frame) * waveformGain)
    energySum += energy
    energyPeak = Math.max(energyPeak, energy)
  }
  if (!peak || waveformGain <= 0) return null
  const count = safeEnd - safeStart + 1
  const colorProfile = resolveCompactColorProfile(data, peakFrame, peak / 255, palette)
  const mean = clamp01(energySum / count)
  if (data.nativeColorSource) {
    const shape = resolveRawEnergyShapeParamsByDuration(data.duration)
    const base = mean * (1 - shape.peakBlendWeight) + energyPeak * shape.peakBlendWeight
    const amp = shapeRawEnergyAmpValue(base, shape.outputGamma, RAW_ENERGY_PRESENCE_FLOOR_AMP)
    const scaled = colorProfile?.frequencyRatios
      ? resolveRekordboxRgbHeightAmp(amp, colorProfile.frequencyRatios)
      : amp
    return {
      ampTop: scaled,
      ampBottom: scaled,
      core: scaled,
      color: colorProfile?.color ?? COMPACT_FALLBACK_COLOR
    }
  }
  const { amplitude, core } = frkbLayers((peak / 255) * waveformGain, mean)
  return {
    ampTop: amplitude,
    ampBottom: amplitude,
    core,
    color: colorProfile?.color ?? COMPACT_FALLBACK_COLOR
  }
}

const resolveColumnRect = (
  height: number,
  centerY: number,
  ampScale: number,
  waveformLayout: CompactVisualWaveformLayout,
  ampTop: number,
  ampBottom: number
) => {
  const topHeight = Math.max(1, Math.round(ampTop * ampScale))
  const bottomHeight = Math.max(1, Math.round(ampBottom * ampScale))
  const singleHeight = Math.max(topHeight, bottomHeight)
  if (waveformLayout === 'top-half') {
    return {
      y: Math.max(0, height - singleHeight),
      h: singleHeight
    }
  }
  if (waveformLayout === 'bottom-half') {
    return {
      y: 0,
      h: singleHeight
    }
  }
  return {
    y: centerY - topHeight,
    h: topHeight + bottomHeight
  }
}

export const drawCompactVisualWaveform = (
  ctx: CompactVisualWaveformCanvasContext,
  options: DrawCompactVisualWaveformOptions
) => {
  const { data } = options
  let width = Math.max(1, Math.floor(options.width))
  let height = Math.max(1, Math.floor(options.height))
  const rangeDurationSec = Math.max(0.0001, Number(options.rangeDurationSec) || 0)
  if (!data || width <= 0 || height <= 0 || rangeDurationSec <= 0) return false
  if (data.nativeBitmap) {
    return drawNativeOverviewRaster(ctx, data.nativeBitmap, {
      width,
      height,
      durationSec: data.duration,
      rangeStartSec: options.rangeStartSec,
      rangeDurationSec,
      waveformLayout: options.waveformLayout,
      themeVariant: options.themeVariant
    })
  }
  const detailFrames = resolveDetailFrames(data)
  const duration = Math.max(0, Number(data.duration) || 0)
  const rawDetailRate = Number(data.detailRate)
  const detailRate =
    Number.isFinite(rawDetailRate) && rawDetailRate > 0
      ? rawDetailRate
      : detailFrames / Math.max(0.0001, duration)
  if (!detailFrames || !duration) return false

  const dataStartSec = resolveDataStartSec(data, options.timeBasisOffsetMs)
  const dataEndSec = dataStartSec + detailFrames / detailRate
  const rangeStartSec = Number(options.rangeStartSec) || 0
  const waveformLayout = options.waveformLayout || 'full'
  const waveformGain = resolveWaveformGain(options.waveformGain)
  const theme = options.themeVariant ?? resolveWaveformTimelineTickThemeVariant()
  const palette = resolveWaveformBandPalette(theme)
  const showDetailHighlights = options.showDetailHighlights === true

  const resolveColumn = (x: number, count: number) => {
    const startTime = rangeStartSec + (x / count) * rangeDurationSec
    const endTime = rangeStartSec + ((x + 1) / count) * rangeDurationSec
    if (endTime <= dataStartSec || startTime >= dataEndSec) {
      return null
    }
    const localStartSec = clamp(startTime - dataStartSec, 0, dataEndSec - dataStartSec)
    const localEndSec = clamp(endTime - dataStartSec, localStartSec, dataEndSec - dataStartSec)
    if (localEndSec <= localStartSec) {
      return null
    }
    const localStartFrame = clamp(
      Math.floor(localStartSec * detailRate + 1e-8),
      0,
      detailFrames - 1
    )
    const localEndFrame = clamp(
      Math.floor(localEndSec * detailRate + 1e-8) - 1,
      localStartFrame,
      detailFrames - 1
    )
    return resolveCompactVisualColumn(data, localStartFrame, localEndFrame, waveformGain, palette)
  }

  // 整曲或每个 CSS 像素覆盖至少一帧概览时平滑相邻列。放大编辑时保留物理像素级瞬态。
  if (
    width > 1 &&
    (rangeDurationSec >= duration || rangeDurationSec * WAVEFORM_GLOBAL_OVERVIEW_RATE >= width) &&
    !data.nativeColorSource &&
    !showDetailHighlights &&
    !options.showCenterLine
  ) {
    const scale = amplitudeScale(height, waveformLayout)
    return drawFrkbOverview(ctx, width, height, waveformLayout, theme, (x, count) => {
      const column = resolveColumn(x, count)
      if (!column) return null
      return { size: Math.max(1, Math.round(scale * column.ampTop)), color: column.color }
    })
  }

  const ratio = ctx.getTransform?.().a ?? 1
  if (ratio !== 1) {
    width = Math.floor(options.width * ratio)
    height = Math.floor(options.height * ratio)
    ctx.save()
    ctx.scale(1 / ratio, 1 / ratio)
  }
  const centerY = Math.round(height / 2)
  const ampScale = amplitudeScale(height, waveformLayout)
  const highlightBase = theme === 'light' ? DETAIL_HIGHLIGHT_LIGHT : DETAIL_HIGHLIGHT_DARK
  const centerLine = theme === 'light' ? CENTER_LINE_LIGHT : CENTER_LINE_DARK
  ctx.imageSmoothingEnabled = false
  let hasDrawn = false
  for (let x = 0; x < width; x += 1) {
    const column = resolveColumn(x, width)
    if (!column) {
      continue
    }
    const rect = resolveColumnRect(
      height,
      centerY,
      ampScale,
      waveformLayout,
      column.ampTop,
      column.ampBottom
    )
    drawFrkbColumn(ctx, x, rect, column.color, waveformLayout, column.core / column.ampTop)
    if (showDetailHighlights) {
      const topHighlight = Math.max(0, rect.y)
      const bottomHighlight = Math.min(height - 1, rect.y + rect.h - 1)
      ctx.fillStyle = `rgba(${highlightBase}, ${
        0.14 + Math.max(column.ampTop, column.ampBottom) * 0.3
      })`
      if (waveformLayout === 'top-half') {
        ctx.fillRect(x, topHighlight, 1, 1)
      } else if (waveformLayout === 'bottom-half') {
        ctx.fillRect(x, bottomHighlight, 1, 1)
      } else {
        ctx.fillRect(x, topHighlight, 1, 1)
        ctx.fillRect(x, bottomHighlight, 1, 1)
      }
    }
    hasDrawn = true
  }

  if (hasDrawn && options.showCenterLine === true && waveformLayout === 'full') {
    ctx.fillStyle = centerLine
    ctx.fillRect(0, centerY, width, 1)
  }
  if (ratio !== 1) ctx.restore()
  return hasDrawn
}
