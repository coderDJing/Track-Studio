import type { IPioneerPreviewWaveformData } from 'src/types/globals'
import type { MixxxWaveformData } from '@renderer/pages/modules/songPlayer/webAudioPlayer'
import type { WaveformListPreviewData } from '@shared/waveformSurfaceCache'
import type { SeratoWaveformOverviewData } from '@shared/seratoWaveformOverview'
import { drawListPreview, drawStoredOverview } from '@renderer/components/rekordboxWaveformRenderer'
import {
  mixWaveformBandColor,
  resolveWaveformBandPalette
} from '@renderer/components/waveformBandPalette'
import { drawCompactVisualWaveform } from '@renderer/components/compactVisualWaveformRenderer'
import { drawSeratoOverview } from '@renderer/components/seratoOverviewRenderer'
import {
  drawWaveformTimelineTicks,
  type WaveformTimelineTickThemeVariant
} from '@renderer/components/waveformTimelineTicks'

type SongListWaveformCanvasContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

type MixxxColumnMetrics = {
  amplitudeLeft: number
  amplitudeRight: number
  color: { r: number; g: number; b: number }
  progressColor: { r: number; g: number; b: number }
}

export type SongListWaveformRgbMetricsCacheEntry = {
  source: MixxxWaveformData
  themeVariant: WaveformTimelineTickThemeVariant
  columnCount: number
  metrics: MixxxColumnMetrics[]
}

const MIXXX_MAX_RGB_ENERGY = Math.sqrt(255 * 255 * 3)
const MIXXX_PROGRESS_GAIN = 0.6 / 0.95

const toColorChannel = (value: number) => Math.max(0, Math.min(255, Math.round(value)))
const clamp01 = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0)

export const drawSongListTimelineTicks = (
  ctx: SongListWaveformCanvasContext,
  width: number,
  height: number,
  options: {
    durationSec: number
    playedPercent: number
    themeVariant: WaveformTimelineTickThemeVariant
  }
) => {
  drawWaveformTimelineTicks(ctx, width, height, options.durationSec, options.themeVariant, {
    playedPercent: options.playedPercent
  })
}

const computeSongListMixxxColumnMetrics = (
  filePath: string,
  columnCount: number,
  waveformData: MixxxWaveformData | null,
  rgbMetricsCache: Map<string, SongListWaveformRgbMetricsCacheEntry>,
  themeVariant: WaveformTimelineTickThemeVariant
): MixxxColumnMetrics[] => {
  if (!waveformData || columnCount <= 0) return []
  const cached = rgbMetricsCache.get(filePath)
  if (
    cached &&
    cached.source === waveformData &&
    cached.columnCount === columnCount &&
    cached.themeVariant === themeVariant
  ) {
    return cached.metrics
  }
  const palette = resolveWaveformBandPalette(themeVariant)
  const low = waveformData.bands.low
  const mid = waveformData.bands.mid
  const high = waveformData.bands.high
  const frameCount = Math.min(
    low.left.length,
    low.right.length,
    mid.left.length,
    mid.right.length,
    high.left.length,
    high.right.length
  )
  if (frameCount === 0) return []
  const columns: MixxxColumnMetrics[] = new Array(columnCount)
  const dataSize = frameCount * 2
  const gain = dataSize / Math.max(1, columnCount)
  const lastVisualFrame = frameCount - 1
  for (let x = 0; x < columnCount; x++) {
    const xSampleWidth = gain * x
    const xVisualSampleIndex = xSampleWidth
    const maxSamplingRange = gain / 2
    let visualFrameStart = Math.floor(xVisualSampleIndex / 2 - maxSamplingRange + 0.5)
    let visualFrameStop = Math.floor(xVisualSampleIndex / 2 + maxSamplingRange + 0.5)
    if (visualFrameStart < 0) visualFrameStart = 0
    if (visualFrameStop > lastVisualFrame) visualFrameStop = lastVisualFrame
    if (visualFrameStop < visualFrameStart) {
      visualFrameStop = visualFrameStart
    }
    let maxLow = 0
    let maxMid = 0
    let maxHigh = 0
    let maxBandPeak = 0
    let maxAllLeft = 0
    let maxAllRight = 0
    for (let i = visualFrameStart; i <= visualFrameStop; i++) {
      const lowLeft = low.left[i]
      const lowRight = low.right[i]
      const midLeft = mid.left[i]
      const midRight = mid.right[i]
      const highLeft = high.left[i]
      const highRight = high.right[i]
      const lowLeftAmp = low.peakLeft ? low.peakLeft[i] : lowLeft
      const lowRightAmp = low.peakRight ? low.peakRight[i] : lowRight
      const midLeftAmp = mid.peakLeft ? mid.peakLeft[i] : midLeft
      const midRightAmp = mid.peakRight ? mid.peakRight[i] : midRight
      const highLeftAmp = high.peakLeft ? high.peakLeft[i] : highLeft
      const highRightAmp = high.peakRight ? high.peakRight[i] : highRight
      if (lowLeft > maxLow) maxLow = lowLeft
      if (lowRight > maxLow) maxLow = lowRight
      if (midLeft > maxMid) maxMid = midLeft
      if (midRight > maxMid) maxMid = midRight
      if (highLeft > maxHigh) maxHigh = highLeft
      if (highRight > maxHigh) maxHigh = highRight
      maxBandPeak = Math.max(
        maxBandPeak,
        lowLeftAmp,
        lowRightAmp,
        midLeftAmp,
        midRightAmp,
        highLeftAmp,
        highRightAmp
      )
      const allLeft = lowLeftAmp * lowLeftAmp + midLeftAmp * midLeftAmp + highLeftAmp * highLeftAmp
      const allRight =
        lowRightAmp * lowRightAmp + midRightAmp * midRightAmp + highRightAmp * highRightAmp
      if (allLeft > maxAllLeft) maxAllLeft = allLeft
      if (allRight > maxAllRight) maxAllRight = allRight
    }
    const color =
      maxLow || maxMid || maxHigh
        ? mixWaveformBandColor(palette, maxLow, maxMid, maxHigh, maxBandPeak / 255)
        : { r: 0, g: 0, b: 0 }
    const progressColor = {
      r: toColorChannel(color.r * MIXXX_PROGRESS_GAIN),
      g: toColorChannel(color.g * MIXXX_PROGRESS_GAIN),
      b: toColorChannel(color.b * MIXXX_PROGRESS_GAIN)
    }
    const amplitudeLeft = Math.min(1, Math.sqrt(maxAllLeft) / MIXXX_MAX_RGB_ENERGY)
    const amplitudeRight = Math.min(1, Math.sqrt(maxAllRight) / MIXXX_MAX_RGB_ENERGY)
    columns[x] = {
      amplitudeLeft,
      amplitudeRight,
      color,
      progressColor
    }
  }
  rgbMetricsCache.set(filePath, {
    source: waveformData,
    columnCount,
    themeVariant,
    metrics: columns
  })
  return columns
}

export const drawSongListPioneerPreviewWaveform = (
  ctx: SongListWaveformCanvasContext,
  width: number,
  height: number,
  waveformData: IPioneerPreviewWaveformData,
  playedPercent: number,
  progressColor: string,
  themeVariant: 'dark' | 'light' = 'dark'
) => {
  const verticalPadding = Math.min(4, Math.max(0, Math.floor((height - 1) / 2)))
  drawStoredOverview(ctx, width, height, waveformData, themeVariant, verticalPadding)
  const clampedPlayed = clamp01(playedPercent)
  if (clampedPlayed <= 0) return
  ctx.save()
  ctx.globalCompositeOperation = 'source-atop'
  ctx.globalAlpha = 0.32
  ctx.fillStyle = progressColor
  ctx.fillRect(0, 0, width * clampedPlayed, height)
  ctx.restore()
}

export const drawSongListSeratoOverview = (
  ctx: SongListWaveformCanvasContext,
  width: number,
  height: number,
  waveformData: SeratoWaveformOverviewData,
  playedPercent: number,
  progressColor: string,
  options: { isHalf?: boolean; themeVariant?: 'light' | 'dark' } = {}
) => {
  if (!drawSeratoOverview(ctx, width, height, waveformData, options)) return

  const clampedPlayed = clamp01(playedPercent)
  if (clampedPlayed <= 0) return
  ctx.save()
  ctx.globalCompositeOperation = 'source-atop'
  ctx.globalAlpha = 0.3
  ctx.fillStyle = progressColor
  ctx.fillRect(0, 0, width * clampedPlayed, height)
  ctx.restore()
}

const drawSongListRgbWaveform = (
  ctx: SongListWaveformCanvasContext,
  width: number,
  height: number,
  filePath: string,
  waveformData: MixxxWaveformData,
  isHalf: boolean,
  playedPercent: number,
  rgbMetricsCache: Map<string, SongListWaveformRgbMetricsCacheEntry>,
  themeVariant: WaveformTimelineTickThemeVariant
) => {
  const columns = computeSongListMixxxColumnMetrics(
    filePath,
    Math.max(1, Math.floor(width)),
    waveformData,
    rgbMetricsCache,
    themeVariant
  )
  if (!columns.length) return
  const centerY = height / 2
  const maxAmplitude = isHalf ? height : centerY
  const playedColumns = Math.min(
    columns.length,
    Math.max(0, Math.floor(columns.length * playedPercent))
  )
  for (let x = 0; x < columns.length; x++) {
    const column = columns[x]
    const { r, g, b } = x < playedColumns ? column.progressColor : column.color
    if (!r && !g && !b) continue
    const amplitudeTop = Math.max(1, column.amplitudeLeft * maxAmplitude)
    const amplitudeBottom = Math.max(1, column.amplitudeRight * maxAmplitude)
    const rectHeight = isHalf
      ? Math.max(amplitudeTop, amplitudeBottom)
      : amplitudeTop + amplitudeBottom
    const yTop = isHalf ? height - rectHeight : centerY - amplitudeTop
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`
    ctx.fillRect(x, yTop, 1, rectHeight)
  }
}

export const drawSongListCompactVisualWaveform = (
  ctx: SongListWaveformCanvasContext,
  width: number,
  height: number,
  waveformData: WaveformListPreviewData,
  options: {
    isHalf: boolean
    progressColor: string
    playedPercent: number
    listPreview?: boolean
    themeVariant?: 'light' | 'dark'
  }
) => {
  if (options.listPreview && !waveformData.nativeBitmap && !waveformData.nativeColorSource) {
    drawListPreview(
      ctx,
      width,
      height,
      waveformData,
      options.isHalf,
      options.themeVariant ?? 'dark'
    )
  } else {
    drawCompactVisualWaveform(ctx, {
      width: Math.max(1, Math.floor(width)),
      height: Math.max(1, Math.floor(height)),
      data: waveformData,
      rangeStartSec: 0,
      rangeDurationSec: Math.max(0.0001, Number(waveformData.duration) || 0),
      waveformGain: waveformData.displayGain,
      showDetailHighlights: false,
      showCenterLine: false,
      waveformLayout: options.isHalf ? 'top-half' : 'full',
      themeVariant: options.themeVariant
    })
  }
  const clampedPlayed = clamp01(options.playedPercent)
  if (clampedPlayed > 0 && clampedPlayed < 1) {
    ctx.save()
    ctx.globalCompositeOperation = 'source-atop'
    ctx.globalAlpha = 0.22
    ctx.fillStyle = '#000000'
    ctx.fillRect(width * clampedPlayed, 0, width * (1 - clampedPlayed), height)
    ctx.restore()
  }
}

export const drawSongListMixxxWaveform = (
  ctx: SongListWaveformCanvasContext,
  width: number,
  height: number,
  filePath: string,
  waveformData: MixxxWaveformData,
  options: {
    isHalf: boolean
    playedPercent: number
    themeVariant: WaveformTimelineTickThemeVariant
    rgbMetricsCache: Map<string, SongListWaveformRgbMetricsCacheEntry>
  }
) => {
  drawSongListRgbWaveform(
    ctx,
    width,
    height,
    filePath,
    waveformData,
    options.isHalf,
    options.playedPercent,
    options.rgbMetricsCache,
    options.themeVariant
  )
}
