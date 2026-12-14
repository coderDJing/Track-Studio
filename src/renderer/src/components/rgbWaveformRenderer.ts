import { drawStoredDetail } from './rekordboxWaveformRenderer'
import { drawFrkbColumn, frkbLayers } from './frkbWaveformLayers'
import type { MixxxWaveformData } from '@renderer/pages/modules/songPlayer/webAudioPlayer'
import type { RawWaveformData } from '@renderer/composables/mixtape/types'
import { isRawPlaceholderMixxxData } from '@renderer/components/beatGridWaveformData'
import {
  DARK_WAVEFORM_BANDS,
  LIGHT_WAVEFORM_BANDS,
  mixWaveformBandColor,
  type WaveformBandPalette
} from './waveformBandPalette'
import {
  resolveRawEnergyAttackAmp,
  resolveRawEnergyProfileByRange,
  type RawEnergyShapeParams
} from '@renderer/components/beatGridRawWaveformEnvelope'
import { resolveRawFftBandProfile } from '@renderer/components/beatGridRawWaveformColor'
import {
  resolveRekordboxRgbHeightAmp,
  type WaveformFrequencyRatios,
  type WaveformRgbColor
} from '@renderer/components/beatGridRawWaveformShape'
import { drawRawCurveWaveform } from '@renderer/components/beatGridRawCurveWaveformRenderer'

type DrawWaveformOptions = {
  width: number
  height: number
  timeBasisOffsetMs?: number
  rangeStartSec: number
  rangeDurationSec: number
  mixxxData: MixxxWaveformData | null
  rawData?: RawWaveformData | null
  showBackground?: boolean
  maxSamplesPerPixel?: number
  showDetailHighlights?: boolean
  showCenterLine?: boolean
  waveformLayout?: 'full' | 'top-half' | 'bottom-half'
  waveformRenderStyle?: WaveformRenderStyle
  themeVariant?: 'light' | 'dark'
  preferRawPeaksOnly?: boolean
  smoothColumns?: boolean
  waveformGain?: number
}

type WaveformColumn = {
  ampTop: number
  ampBottom: number
  rawEnergyBase?: number
  rawEnergyPeak?: number
  rawEnergyShape?: RawEnergyShapeParams
  frequencyRatios?: WaveformFrequencyRatios
  core?: number
  color: WaveformRgbColor
}

type WaveformRenderStyle = 'columns' | 'raw-curve'
type WaveformLayout = 'full' | 'top-half' | 'bottom-half'

const MIXXX_MAX_RGB_ENERGY = Math.sqrt(255 * 255 * 3)
const HALF_WAVEFORM_AMPLITUDE_RATIO = 0.8
const REKORDBOX_RGB_DETAIL_RATE = 150
const COLUMN_DECAY_SMOOTH_PREV2_WEIGHT = 0.04
const COLUMN_DECAY_SMOOTH_PREV1_WEIGHT = 0.16
const COLUMN_DECAY_SMOOTH_CURRENT_WEIGHT = 0.8
const COLUMN_TAIL_RELEASE = 0.42
const COLUMN_ATTACK_MIN_AMP = 0.06
const COLUMN_ATTACK_MIN_RISE = 0.04
const COLUMN_ATTACK_RELATIVE_RISE = 0.65
const RAW_PEAKS_ONLY_FALLBACK_COLOR: WaveformRgbColor = { r: 235, g: 242, b: 248 }
type WaveformPalette = {
  bands: WaveformBandPalette
  backgroundStart: string
  backgroundEnd: string
  backgroundStripe: string
  detailHighlightBase: string
  centerLine: string
}

type WaveformCanvasContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

const DARK_WAVEFORM_PALETTE: WaveformPalette = {
  bands: DARK_WAVEFORM_BANDS,
  backgroundStart: '#151515',
  backgroundEnd: '#1c1c1c',
  backgroundStripe: 'rgba(255, 255, 255, 0.03)',
  detailHighlightBase: '255, 255, 255',
  centerLine: 'rgba(210, 236, 255, 0.28)'
}

const LIGHT_WAVEFORM_PALETTE: WaveformPalette = {
  bands: LIGHT_WAVEFORM_BANDS,
  backgroundStart: '#d9dee6',
  backgroundEnd: '#cfd6df',
  backgroundStripe: 'rgba(15, 23, 42, 0.03)',
  detailHighlightBase: '15, 23, 42',
  centerLine: 'rgba(43, 102, 217, 0.18)'
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const toColorChannel = (value: number) => clamp(Math.round(value), 0, 255)
const normalizeWaveformGain = (value?: number) => {
  if (typeof value === 'undefined') return 1
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return 1
  return clamp(numeric, 0, 16)
}

const resolveColumnEnergy = (column: WaveformColumn | null | undefined) =>
  column ? Math.max(column.ampTop, column.ampBottom) : 0

const isColumnAttack = (column: WaveformColumn | null, previousColumn: WaveformColumn | null) => {
  const energy = resolveColumnEnergy(column)
  if (energy < COLUMN_ATTACK_MIN_AMP) return false
  const previousEnergy = resolveColumnEnergy(previousColumn)
  const rise = energy - previousEnergy
  return rise >= Math.max(COLUMN_ATTACK_MIN_RISE, previousEnergy * COLUMN_ATTACK_RELATIVE_RISE)
}

const resolveWaveformPalette = (
  ctx: WaveformCanvasContext,
  themeVariant?: 'light' | 'dark'
): WaveformPalette => {
  if (themeVariant === 'light') return LIGHT_WAVEFORM_PALETTE
  if (themeVariant === 'dark') return DARK_WAVEFORM_PALETTE
  const canvas = ctx.canvas as HTMLCanvasElement | OffscreenCanvas | undefined
  const doc = canvas && 'ownerDocument' in canvas ? canvas.ownerDocument : null
  const htmlEl = doc?.documentElement
  const bodyEl = doc?.body
  const isLight =
    !!htmlEl?.classList.contains('theme-light') || !!bodyEl?.classList.contains('theme-light')
  return isLight ? LIGHT_WAVEFORM_PALETTE : DARK_WAVEFORM_PALETTE
}

const drawBackground = (
  ctx: WaveformCanvasContext,
  width: number,
  height: number,
  palette: WaveformPalette
) => {
  const gradient = ctx.createLinearGradient(0, 0, 0, height)
  gradient.addColorStop(0, palette.backgroundStart)
  gradient.addColorStop(1, palette.backgroundEnd)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, width, height)

  ctx.fillStyle = palette.backgroundStripe
  for (let y = 0; y < height; y += 4) {
    ctx.fillRect(0, y, width, 1)
  }
}

const isValidMixxxWaveformData = (data: MixxxWaveformData | null): data is MixxxWaveformData => {
  if (!data) return false
  const low = data.bands?.low
  const mid = data.bands?.mid
  const high = data.bands?.high
  const all = data.bands?.all
  if (!low || !mid || !high || !all) return false
  const frameCount = Math.min(
    low.left.length,
    low.right.length,
    mid.left.length,
    mid.right.length,
    high.left.length,
    high.right.length,
    all.left.length,
    all.right.length
  )
  return frameCount > 0
}

const isValidRawWaveformData = (data: RawWaveformData | null): data is RawWaveformData => {
  if (!data) return false
  const frames = Math.max(
    0,
    Math.min(
      Number(data.frames) || Number.POSITIVE_INFINITY,
      data.minLeft.length,
      data.maxLeft.length,
      data.minRight.length,
      data.maxRight.length
    )
  )
  if (!Number.isFinite(data.rate) || data.rate <= 0) return false
  if (!Number.isFinite(data.duration) || data.duration <= 0) return false
  return frames > 0
}

const resolveRawPeaksByRange = (
  rawData: RawWaveformData,
  startFrame: number,
  endFrame: number,
  maxSamplesPerPixel?: number
) => {
  const span = endFrame - startFrame + 1
  const sampleCap = Number(maxSamplesPerPixel)
  const step =
    Number.isFinite(sampleCap) && sampleCap > 0
      ? Math.max(1, Math.floor(span / Math.max(1, Math.floor(sampleCap))))
      : 1
  let peakLeft = 0
  let peakRight = 0
  let peakFrame = startFrame
  const addFrame = (frame: number) => {
    const left = Math.max(
      Math.abs(rawData.minLeft[frame] || 0),
      Math.abs(rawData.maxLeft[frame] || 0)
    )
    const right = Math.max(
      Math.abs(rawData.minRight[frame] || 0),
      Math.abs(rawData.maxRight[frame] || 0)
    )
    if (Math.max(left, right) >= Math.max(peakLeft, peakRight)) peakFrame = frame
    peakLeft = Math.max(peakLeft, left)
    peakRight = Math.max(peakRight, right)
  }
  for (let frame = startFrame; frame < endFrame; frame += step) addFrame(frame)
  addFrame(endFrame)
  return {
    peakFrame,
    ampTop: Math.max(0, Math.min(1, peakLeft)),
    ampBottom: Math.max(0, Math.min(1, peakRight))
  }
}

const resolveRawColumnByTimeRange = (
  rawData: RawWaveformData,
  rawFrames: number,
  rawRate: number,
  rawStartSec: number,
  startTime: number,
  endTime: number,
  colors: WaveformBandPalette,
  maxSamplesPerPixel: number | undefined,
  useRawEnergyEnvelope: boolean,
  waveformGain: number,
  preservePeak = false
): WaveformColumn | null => {
  const rawDuration = rawFrames / rawRate
  const safeRawDuration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0
  const rawEndSec = rawStartSec + safeRawDuration
  if (!safeRawDuration || endTime <= rawStartSec || startTime >= rawEndSec) return null
  const rawLocalStartTime = clamp(startTime - rawStartSec, 0, safeRawDuration)
  const rawLocalEndTime = clamp(endTime - rawStartSec, rawLocalStartTime, safeRawDuration)
  if (rawLocalEndTime <= rawLocalStartTime) return null
  const rawStartFrame = clamp(Math.floor(rawLocalStartTime * rawRate + 1e-8), 0, rawFrames - 1)
  const rawEndFrame = clamp(
    Math.floor(rawLocalEndTime * rawRate + 1e-8) - 1,
    rawStartFrame,
    rawFrames - 1
  )
  const rawEnergyProfile = useRawEnergyEnvelope
    ? resolveRawEnergyProfileByRange(
        rawData,
        rawStartFrame,
        rawEndFrame,
        maxSamplesPerPixel,
        waveformGain
      )
    : null
  const rawAmps =
    rawEnergyProfile ??
    resolveRawPeaksByRange(rawData, rawStartFrame, rawEndFrame, maxSamplesPerPixel)
  if (!rawEnergyProfile) {
    rawAmps.ampTop = clamp(rawAmps.ampTop * waveformGain, 0, 1)
    rawAmps.ampBottom = clamp(rawAmps.ampBottom * waveformGain, 0, 1)
  }
  if (waveformGain <= 0 || (rawAmps.ampTop <= 0 && rawAmps.ampBottom <= 0)) return null
  const rawFftProfile = resolveRawFftBandProfile(
    rawData,
    rawStartFrame,
    rawEndFrame,
    rawAmps.peakFrame,
    colors,
    maxSamplesPerPixel
  )
  if (rawEnergyProfile && rawData.compactColorIndex?.length) {
    const layers = frkbLayers(rawEnergyProfile.samplePeak, rawEnergyProfile.mean)
    // 全波形、近距离缩放仍然保持真实峰值的外轮廓。
    const amplitude = preservePeak ? rawEnergyProfile.samplePeak : layers.amplitude
    if (!amplitude) return null
    return {
      ampTop: amplitude,
      ampBottom: amplitude,
      core: Math.min(layers.core, amplitude),
      color: rawFftProfile?.color ?? RAW_PEAKS_ONLY_FALLBACK_COLOR
    }
  }
  return {
    ampTop: rawAmps.ampTop,
    ampBottom: rawAmps.ampBottom,
    rawEnergyBase: rawEnergyProfile?.base,
    rawEnergyPeak: rawEnergyProfile?.peak,
    rawEnergyShape: rawEnergyProfile?.shape,
    frequencyRatios: rawFftProfile?.bands,
    color: rawFftProfile?.color ?? RAW_PEAKS_ONLY_FALLBACK_COLOR
  }
}

const buildWaveformColumns = (
  width: number,
  mixxxData: MixxxWaveformData,
  rawData: RawWaveformData | null,
  rangeStartSec: number,
  rangeDurationSec: number,
  colors: WaveformBandPalette,
  maxSamplesPerPixel?: number,
  timeBasisOffsetMs?: number,
  preferRawPeaksOnly = false,
  smoothColumns = false,
  useRawEnergyEnvelope = false,
  waveformGain = 1
): WaveformColumn[] => {
  const low = mixxxData.bands.low
  const mid = mixxxData.bands.mid
  const high = mixxxData.bands.high
  const mixxxIsPlaceholder = isRawPlaceholderMixxxData(mixxxData)
  const frameCount = Math.min(
    low.left.length,
    low.right.length,
    mid.left.length,
    mid.right.length,
    high.left.length,
    high.right.length
  )
  if (!frameCount || width <= 0 || rangeDurationSec <= 0) return []

  const duration = Number(mixxxData.duration)
  if (!Number.isFinite(duration) || duration <= 0) return []

  const columns: WaveformColumn[] = new Array(width)
  const hasRaw = isValidRawWaveformData(rawData)
  const rawFrames = hasRaw
    ? Math.max(
        1,
        Math.min(
          Math.floor(Number(rawData.loadedFrames ?? rawData.frames) || 0),
          Math.floor(Number(rawData.frames) || 0)
        )
      )
    : 0
  const rawRate = hasRaw ? Number(rawData.rate) : 0
  const timeBasisOffsetSec = Math.max(0, Number(timeBasisOffsetMs) || 0) / 1000
  const rawStartSec = hasRaw
    ? Math.max(0, Number(rawData.startSec) || 0) +
      (rawData.nativeWaveformKind ? 0 : timeBasisOffsetSec)
    : 0
  const rawColumnDurationSec = rangeDurationSec / Math.max(1, width)
  const safeWaveformGain = normalizeWaveformGain(waveformGain)
  const rawPeaksOnly = preferRawPeaksOnly === true
  const nativeWaveform = Boolean(rawData?.nativeWaveformKind)
  const compact = !!rawData?.compactColorIndex?.length && !nativeWaveform
  const shouldSmoothRawColumns = smoothColumns && !rawPeaksOnly && !nativeWaveform
  const shouldUseRawEnergyEnvelope = useRawEnergyEnvelope && !rawPeaksOnly && !nativeWaveform
  const rawDetailColumnDurationSec = Math.max(rawColumnDurationSec, 1 / REKORDBOX_RGB_DETAIL_RATE)
  const rawTimelineColumnCache = new Map<number, WaveformColumn | null>()
  const resolveRawTimelineColumn = (timelineColumnIndex: number) => {
    if (!hasRaw || !rawData || rawFrames <= 0 || rawRate <= 0 || rawDetailColumnDurationSec <= 0) {
      return null
    }
    if (rawTimelineColumnCache.has(timelineColumnIndex)) {
      return rawTimelineColumnCache.get(timelineColumnIndex) ?? null
    }
    const startTime = timelineColumnIndex * rawDetailColumnDurationSec
    const column = resolveRawColumnByTimeRange(
      rawData,
      rawFrames,
      rawRate,
      rawStartSec,
      startTime,
      startTime + rawDetailColumnDurationSec,
      colors,
      maxSamplesPerPixel,
      shouldUseRawEnergyEnvelope,
      safeWaveformGain
    )
    rawTimelineColumnCache.set(timelineColumnIndex, column)
    return column
  }
  const resolveSmoothedRawTimelineColumn = (timelineColumnIndex: number): WaveformColumn | null => {
    const currentColumn = resolveRawTimelineColumn(timelineColumnIndex)
    if (!currentColumn) return null
    const previousColumn = resolveRawTimelineColumn(timelineColumnIndex - 1)
    let shapedCurrentColumn = currentColumn
    if (shouldUseRawEnergyEnvelope) {
      const attackAmp = resolveRawEnergyAttackAmp(
        currentColumn.rawEnergyBase,
        currentColumn.rawEnergyPeak,
        previousColumn?.rawEnergyBase,
        currentColumn.rawEnergyShape
      )
      if (typeof attackAmp === 'number' && attackAmp > currentColumn.ampTop) {
        shapedCurrentColumn = {
          ...currentColumn,
          ampTop: attackAmp,
          ampBottom: attackAmp
        }
      }
    }
    if (isColumnAttack(shapedCurrentColumn, previousColumn)) {
      return shapedCurrentColumn
    }

    let ampTop = 0
    let ampBottom = 0
    let r = 0
    let g = 0
    let b = 0
    let lowRatio = 0
    let midRatio = 0
    let highRatio = 0
    let totalWeight = 0
    const addColumn = (column: WaveformColumn | null, weight: number) => {
      if (!column) return
      ampTop += column.ampTop * weight
      ampBottom += column.ampBottom * weight
      r += column.color.r * weight
      g += column.color.g * weight
      b += column.color.b * weight
      lowRatio += (column.frequencyRatios?.low ?? 0) * weight
      midRatio += (column.frequencyRatios?.mid ?? 0) * weight
      highRatio += (column.frequencyRatios?.high ?? 0) * weight
      totalWeight += weight
    }

    addColumn(resolveRawTimelineColumn(timelineColumnIndex - 2), COLUMN_DECAY_SMOOTH_PREV2_WEIGHT)
    addColumn(previousColumn, COLUMN_DECAY_SMOOTH_PREV1_WEIGHT)
    addColumn(shapedCurrentColumn, COLUMN_DECAY_SMOOTH_CURRENT_WEIGHT)
    if (totalWeight <= 0 || (ampTop <= 0 && ampBottom <= 0)) return null
    return {
      ampTop: clamp(ampTop / totalWeight, 0, 1),
      ampBottom: clamp(ampBottom / totalWeight, 0, 1),
      color: {
        r: toColorChannel(r / totalWeight),
        g: toColorChannel(g / totalWeight),
        b: toColorChannel(b / totalWeight)
      },
      frequencyRatios:
        lowRatio > 0 || midRatio > 0 || highRatio > 0
          ? {
              low: clamp(lowRatio / totalWeight, 0, 1),
              mid: clamp(midRatio / totalWeight, 0, 1),
              high: clamp(highRatio / totalWeight, 0, 1)
            }
          : undefined
    }
  }
  const applyRawEnergyColumnPostShape = (
    column: WaveformColumn,
    previousColumn: WaveformColumn | null
  ) => {
    const heightShapedColumn =
      shouldUseRawEnergyEnvelope && column.frequencyRatios
        ? {
            ...column,
            ampTop: resolveRekordboxRgbHeightAmp(column.ampTop, column.frequencyRatios),
            ampBottom: resolveRekordboxRgbHeightAmp(column.ampBottom, column.frequencyRatios)
          }
        : column
    if (
      !shouldUseRawEnergyEnvelope ||
      !previousColumn ||
      isColumnAttack(heightShapedColumn, previousColumn)
    ) {
      return heightShapedColumn
    }
    const previousEnergy = resolveColumnEnergy(previousColumn)
    if (previousEnergy <= 0) return heightShapedColumn
    const releasedAmp = previousEnergy * COLUMN_TAIL_RELEASE
    if (releasedAmp <= Math.max(heightShapedColumn.ampTop, heightShapedColumn.ampBottom)) {
      return heightShapedColumn
    }
    return {
      ...heightShapedColumn,
      ampTop: clamp(Math.max(heightShapedColumn.ampTop, releasedAmp), 0, 1),
      ampBottom: clamp(Math.max(heightShapedColumn.ampBottom, releasedAmp), 0, 1)
    }
  }

  const setRawColumn = (x: number, column: WaveformColumn | null) => {
    if (!column) return
    columns[x] = compact ? column : applyRawEnergyColumnPostShape(column, columns[x - 1] ?? null)
  }

  for (let x = 0; x < width; x += 1) {
    const startTime = rangeStartSec + (x / width) * rangeDurationSec
    const endTime = rangeStartSec + ((x + 1) / width) * rangeDurationSec
    if (endTime <= 0 || startTime >= duration) continue
    const clampedStartTime = clamp(startTime, 0, duration)
    const clampedEndTime = clamp(endTime, clampedStartTime, duration)
    if (clampedEndTime <= clampedStartTime) continue
    const startFrame = clamp(
      Math.floor((clampedStartTime / duration) * frameCount),
      0,
      frameCount - 1
    )
    const endFrame = clamp(
      Math.ceil((clampedEndTime / duration) * frameCount),
      startFrame,
      frameCount - 1
    )

    let maxLow = 0
    let maxMid = 0
    let maxHigh = 0
    let maxBandPeak = 0
    let maxAllTop = 0
    let maxAllBottom = 0

    const span = endFrame - startFrame + 1
    const sampleCap = Number(maxSamplesPerPixel)
    const step =
      Number.isFinite(sampleCap) && sampleCap > 0
        ? Math.max(1, Math.floor(span / Math.max(1, Math.floor(sampleCap))))
        : 1

    if (hasRaw && rawData && rawFrames > 0 && rawRate > 0) {
      // 与采样帧相同，避免分块起点的浮点误差把整数列划到前一个颜色区间。
      const rawTimelineColumnIndex = Math.floor(startTime / rawDetailColumnDurationSec + 1e-8)
      let column: WaveformColumn | null
      if (compact && useRawEnergyEnvelope) {
        // 紧凑分析帧已经过降采样。逐帧查峰，避免再次跨列平滑或跳过短瞬态。
        column = resolveRawColumnByTimeRange(
          rawData,
          rawFrames,
          rawRate,
          rawStartSec,
          startTime,
          endTime,
          colors,
          undefined,
          true,
          safeWaveformGain,
          rawPeaksOnly
        )
      } else if (shouldSmoothRawColumns) {
        column = resolveSmoothedRawTimelineColumn(rawTimelineColumnIndex)
      } else if (shouldUseRawEnergyEnvelope) {
        column =
          resolveRawTimelineColumn(rawTimelineColumnIndex) ??
          resolveRawColumnByTimeRange(
            rawData,
            rawFrames,
            rawRate,
            rawStartSec,
            startTime,
            endTime,
            colors,
            maxSamplesPerPixel,
            shouldUseRawEnergyEnvelope,
            safeWaveformGain
          )
      } else {
        column = resolveRawColumnByTimeRange(
          rawData,
          rawFrames,
          rawRate,
          rawStartSec,
          startTime,
          endTime,
          colors,
          maxSamplesPerPixel,
          shouldUseRawEnergyEnvelope,
          safeWaveformGain
        )
      }
      setRawColumn(x, column)
      continue
    }

    if (mixxxIsPlaceholder) continue

    const applyFrame = (i: number) => {
      const lowTop = low.left[i]
      const lowBottom = low.right[i]
      const midTop = mid.left[i]
      const midBottom = mid.right[i]
      const highTop = high.left[i]
      const highBottom = high.right[i]

      if (lowTop > maxLow) maxLow = lowTop
      if (lowBottom > maxLow) maxLow = lowBottom
      if (midTop > maxMid) maxMid = midTop
      if (midBottom > maxMid) maxMid = midBottom
      if (highTop > maxHigh) maxHigh = highTop
      if (highBottom > maxHigh) maxHigh = highBottom

      const lowTopPeak = low.peakLeft ? low.peakLeft[i] : lowTop
      const lowBottomPeak = low.peakRight ? low.peakRight[i] : lowBottom
      const midTopPeak = mid.peakLeft ? mid.peakLeft[i] : midTop
      const midBottomPeak = mid.peakRight ? mid.peakRight[i] : midBottom
      const highTopPeak = high.peakLeft ? high.peakLeft[i] : highTop
      const highBottomPeak = high.peakRight ? high.peakRight[i] : highBottom

      maxBandPeak = Math.max(
        maxBandPeak,
        lowTopPeak,
        lowBottomPeak,
        midTopPeak,
        midBottomPeak,
        highTopPeak,
        highBottomPeak
      )
      const allTop = lowTopPeak * lowTopPeak + midTopPeak * midTopPeak + highTopPeak * highTopPeak
      const allBottom =
        lowBottomPeak * lowBottomPeak +
        midBottomPeak * midBottomPeak +
        highBottomPeak * highBottomPeak
      if (allTop > maxAllTop) maxAllTop = allTop
      if (allBottom > maxAllBottom) maxAllBottom = allBottom
    }
    let lastFrame = startFrame
    for (let i = startFrame; i <= endFrame; i += step) {
      applyFrame(i)
      lastFrame = i
    }
    if (lastFrame !== endFrame) {
      applyFrame(endFrame)
    }

    const ampTop = Math.min(1, Math.sqrt(maxAllTop) / MIXXX_MAX_RGB_ENERGY)
    const ampBottom = Math.min(1, Math.sqrt(maxAllBottom) / MIXXX_MAX_RGB_ENERGY)
    if (ampTop <= 0 && ampBottom <= 0) continue

    columns[x] = {
      ampTop: clamp(ampTop * safeWaveformGain, 0, 1),
      ampBottom: clamp(ampBottom * safeWaveformGain, 0, 1),
      color: mixWaveformBandColor(colors, maxLow, maxMid, maxHigh, maxBandPeak / 255)
    }
  }

  return columns
}

const resolveColumnRect = (
  height: number,
  centerY: number,
  ampScale: number,
  waveformLayout: WaveformLayout,
  ampTop: number,
  ampBottom: number,
  minimumVisibleHeight = 1
) => {
  const resolveVisibleHeight = (amplitude: number) =>
    amplitude > 0 ? Math.max(minimumVisibleHeight, Math.round(amplitude * ampScale)) : 0
  const topHeight = resolveVisibleHeight(ampTop)
  const bottomHeight = resolveVisibleHeight(ampBottom)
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

const drawWaveformColumns = (
  ctx: WaveformCanvasContext,
  width: number,
  height: number,
  columns: WaveformColumn[],
  options?: {
    showDetailHighlights?: boolean
    showCenterLine?: boolean
    palette?: WaveformPalette
    waveformLayout?: WaveformLayout
    nativeWaveform?: boolean
  }
) => {
  const centerY = Math.round(height / 2)
  const showDetailHighlights = options?.showDetailHighlights !== false
  const showCenterLine = options?.showCenterLine !== false
  const palette = options?.palette || DARK_WAVEFORM_PALETTE
  const waveformLayout = options?.waveformLayout || 'full'
  const minimumVisibleHeight = options?.nativeWaveform ? 2 : 1
  const ampScale =
    waveformLayout === 'full'
      ? Math.max(1, centerY - 2)
      : Math.max(1, Math.floor((height - 2) * HALF_WAVEFORM_AMPLITUDE_RATIO))
  ctx.imageSmoothingEnabled = false

  for (let x = 0; x < width; x += 1) {
    const column = columns[x]
    if (!column) continue
    const ampTop = column.ampTop
    const ampBottom = column.ampBottom
    const rect = resolveColumnRect(
      height,
      centerY,
      ampScale,
      waveformLayout,
      ampTop,
      ampBottom,
      minimumVisibleHeight
    )
    drawFrkbColumn(
      ctx,
      x,
      rect,
      column.color,
      waveformLayout,
      column.core !== undefined && ampTop ? column.core / ampTop : 1
    )

    if (showDetailHighlights) {
      const topHighlight = Math.max(0, rect.y)
      const bottomHighlight = Math.min(height - 1, rect.y + rect.h - 1)
      ctx.fillStyle = `rgba(${palette.detailHighlightBase}, ${
        0.14 + Math.max(ampTop, ampBottom) * 0.3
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
  }

  if (showCenterLine && waveformLayout === 'full') {
    ctx.fillStyle = palette.centerLine
    ctx.fillRect(0, centerY, width, 1)
  }
}

export const drawRgbWaveform = (ctx: WaveformCanvasContext, options: DrawWaveformOptions) => {
  const {
    width,
    height,
    rangeStartSec,
    rangeDurationSec,
    mixxxData,
    rawData,
    showBackground,
    maxSamplesPerPixel,
    showDetailHighlights,
    showCenterLine,
    waveformLayout,
    waveformRenderStyle,
    themeVariant,
    timeBasisOffsetMs,
    preferRawPeaksOnly,
    smoothColumns,
    waveformGain
  } = options
  if (width <= 0 || height <= 0) return false
  const palette = resolveWaveformPalette(ctx, themeVariant)
  const resolvedWaveformLayout = waveformLayout || 'full'

  if (showBackground !== false) {
    drawBackground(ctx, width, height, palette)
  }

  if (rawData?.nativeWaveformKind?.startsWith('rekordbox-') && isValidRawWaveformData(rawData)) {
    drawStoredDetail(ctx, rawData, {
      width,
      height,
      rangeStartSec,
      rangeDurationSec,
      layout: resolvedWaveformLayout,
      theme: palette === LIGHT_WAVEFORM_PALETTE ? 'light' : 'dark',
      gain: normalizeWaveformGain(waveformGain)
    })
    if (showCenterLine !== false && resolvedWaveformLayout === 'full') {
      ctx.fillStyle = palette.centerLine
      ctx.fillRect(0, Math.floor(height / 2), width, 1)
    }
    return true
  }
  if (!isValidMixxxWaveformData(mixxxData)) return false
  const columns = buildWaveformColumns(
    width,
    mixxxData,
    rawData || null,
    rangeStartSec,
    rangeDurationSec,
    palette.bands,
    maxSamplesPerPixel,
    timeBasisOffsetMs,
    preferRawPeaksOnly,
    smoothColumns,
    waveformRenderStyle === 'columns',
    waveformGain
  )
  const hasColumns = columns.some(Boolean)

  if (
    waveformRenderStyle === 'raw-curve' &&
    drawRawCurveWaveform({
      ctx,
      width,
      height,
      columns,
      rawData: rawData || null,
      rangeStartSec,
      rangeDurationSec,
      maxSamplesPerPixel,
      timeBasisOffsetMs,
      waveformLayout: resolvedWaveformLayout,
      waveformGain: normalizeWaveformGain(waveformGain)
    })
  ) {
    return true
  }

  if (!hasColumns) return false

  drawWaveformColumns(ctx, width, height, columns, {
    showDetailHighlights,
    showCenterLine,
    palette,
    waveformLayout: resolvedWaveformLayout,
    nativeWaveform: rawData?.nativeWaveformKind === 'engine-dj'
  })

  return true
}
