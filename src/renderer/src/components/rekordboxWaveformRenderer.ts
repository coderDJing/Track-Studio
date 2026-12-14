import type { IPioneerPreviewWaveformData, IPioneerPreviewWaveformColumn } from 'src/types/globals'
import type { RawWaveformData } from '@renderer/composables/mixtape/types'
import { resolveSaturatedWaveformColor } from '@shared/waveformDisplayColor'
import type { WaveformListPreviewData } from '@shared/waveformSurfaceCache'
import { mixWaveformBandColor, resolveWaveformBandPalette } from './waveformBandPalette'
import type { WaveformRgbColor } from './beatGridRawWaveformShape'

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
type Layout = 'full' | 'top-half' | 'bottom-half'
type Theme = 'dark' | 'light'
const LOW = 0x3651dc
const MID = 0xf6ac39
const OVERLAP = 0xa96928

const channel = (value: number) => Math.min(255, Math.max(0, Math.round(value)))
const rgb = (r: number, g: number, b: number, gain = 1) =>
  (channel(r * gain) << 16) | (channel(g * gain) << 8) | channel(b * gain)

// 所有列共用一张透明图层，渐变逐行插值，避免给每个物理像素创建 CanvasGradient。
let scratch: OffscreenCanvasRenderingContext2D | null = null
let raster: ImageData | undefined

function paintLayer(
  ctx: Context,
  width: number,
  height: number,
  y: number,
  paint: (pixels: ImageData) => void,
  sourceSize?: { width: number; height: number }
) {
  const ratio = ctx.getTransform().a
  const w = sourceSize?.width ?? Math.floor(width * ratio)
  const h = sourceSize?.height ?? Math.floor(height * ratio)
  if (w <= 0 || h <= 0) return
  if (!scratch) scratch = new OffscreenCanvas(w, h).getContext('2d')
  if (!scratch) throw new Error('Could not initialize waveform canvas')
  if (!raster || raster.width !== w || raster.height !== h) {
    scratch.canvas.width = w
    scratch.canvas.height = h
    raster = scratch.createImageData(w, h)
  } else raster.data.fill(0)
  paint(raster)
  scratch.putImageData(raster, 0, 0)
  if (sourceSize) {
    ctx.save()
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(scratch.canvas, 0, y, width, height)
    ctx.restore()
    return
  }
  ctx.drawImage(scratch.canvas, 0, Math.round(y * ratio) / ratio, w / ratio, h / ratio)
}

function paintBar(
  image: ImageData,
  x: number,
  layout: Layout,
  from: number,
  to: number,
  base: number,
  tip = base,
  tipOpacity = 1
) {
  if (to <= from) return
  const { width, height, data } = image
  const baseline = layout === 'full' ? Math.floor(height / 2) : layout === 'top-half' ? height : 0
  const r = base >> 16,
    g = (base >> 8) & 255,
    b = base & 255
  const span = Math.max(1, to - from - 1)
  const dr = ((tip >> 16) - r) / span
  const dg = (((tip >> 8) & 255) - g) / span
  const db = ((tip & 255) - b) / span
  for (let i = from; i < to; i++) {
    const offset = i - from
    const row = layout === 'bottom-half' ? i : baseline - 1 - i
    const index = 4 * (row * width + x)
    data[index] = r + dr * offset
    data[index + 1] = g + dg * offset
    data[index + 2] = b + db * offset
    data[index + 3] = 255 * (1 - ((1 - tipOpacity) * offset) / span)
    if (layout === 'full') {
      const mirror = 4 * ((baseline + i) * width + x)
      data[mirror] = data[index]
      data[mirror + 1] = data[index + 1]
      data[mirror + 2] = data[index + 2]
      data[mirror + 3] = data[index + 3]
    }
  }
}

// 缓存主体已混入 30% 峰值。以持续能量为主，让压限后峰值相同的强弱段仍有起伏。
const LIST_BODY_REFERENCE = 0.68 * 255
const OVERVIEW_COLUMN_WIDTH = 1.35

// 列表和整曲概览按相同的 CSS 像素密度采样，缩放时平滑相邻列，避免高清屏出现密集竖纹。
function drawOverviewLayer(
  ctx: Context,
  width: number,
  height: number,
  y: number,
  paint: (image: ImageData) => void
) {
  paintLayer(ctx, width, height, y, paint, {
    width: Math.max(1, Math.round(width / OVERVIEW_COLUMN_WIDTH)),
    height
  })
}

function paintOverviewBar(
  image: ImageData,
  x: number,
  layout: Layout,
  size: number,
  color: WaveformRgbColor,
  theme: Theme
) {
  const base = rgb(color.r, color.g, color.b)
  paintBar(image, x, layout, 0, size, base, base, theme === 'dark' ? 0.22 : 0.38)
}

export function drawFrkbOverview(
  ctx: Context,
  width: number,
  height: number,
  layout: Layout,
  theme: Theme,
  resolveColumn: (x: number, count: number) => { size: number; color: WaveformRgbColor } | null
) {
  let hasDrawn = false
  drawOverviewLayer(ctx, width, height, 0, (image) => {
    for (let x = 0; x < image.width; x++) {
      const column = resolveColumn(x, image.width)
      if (!column) continue
      paintOverviewBar(image, x, layout, column.size, column.color, theme)
      hasDrawn = true
    }
  })
  return hasDrawn
}

export function paintListPreview(
  image: ImageData,
  data: WaveformListPreviewData,
  isHalf: boolean,
  theme: Theme
) {
  const frames = Math.min(data.detailPeakTop.length, data.detailPeakBottom.length)
  const extent = isHalf ? image.height : Math.floor(image.height / 2)
  const gain = data.displayGain ?? 1
  if (!frames || !extent || gain <= 0) return
  const bodyDivisor = Math.max(1, Math.floor(data.bodyRateDivisor))
  const colorDivisor = Math.max(1, Math.floor(data.colorRateDivisor))
  const palette = resolveWaveformBandPalette(theme)
  for (let x = 0; x < image.width; x++) {
    const first = Math.floor((x * frames) / image.width)
    const end = Math.max(first + 1, Math.floor(((x + 1) * frames) / image.width))
    let level = 0
    let peak = 0
    let peakFrame = first
    for (let i = first; i < end; i++) {
      const sample = Math.max(data.detailPeakTop[i], data.detailPeakBottom[i])
      if (!sample) continue
      // 高度仍看持续能量。配色与概览一致，取最后一个最高峰的频段和增益前幅度。
      if (sample >= peak) {
        peak = sample
        peakFrame = i
      }
      const body = data.detailBody[Math.floor(i / bodyDivisor)] ?? sample
      level = Math.max(level, body * 0.9 + sample * 0.1)
    }
    if (!level) continue
    const amplitude = Math.min(1, (level * gain) / LIST_BODY_REFERENCE) ** 2.4
    const size = Math.max(1, Math.round(extent * amplitude))
    const index = Math.floor(peakFrame / colorDivisor)
    const color = mixWaveformBandColor(
      palette,
      data.colorLow[index],
      data.colorMid[index],
      data.colorHigh[index],
      peak / 255
    )
    paintOverviewBar(image, x, isHalf ? 'top-half' : 'full', size, color, theme)
  }
}

export function drawListPreview(
  ctx: Context,
  width: number,
  height: number,
  data: WaveformListPreviewData,
  isHalf: boolean,
  theme: Theme
) {
  const padding = Math.floor(height / 6)
  const innerHeight = height - 2 * padding
  drawOverviewLayer(ctx, width, innerHeight, padding, (image) =>
    paintListPreview(image, data, isHalf, theme)
  )
}

function blueColors(shade: number, detail: boolean, dark: boolean) {
  return detail
    ? [
        rgb(113 - shade * 4, 165 + shade * 12, 235, dark ? 1 : 0.74),
        rgb(77 - shade * 3, 79 + shade * 12, 192, dark ? 1 : 0.86)
      ]
    : [
        rgb(57 + shade * 3, 112 + shade * 9, 189 + shade * 3),
        rgb(17 + shade * 2, 36 + shade * 3, 68 + shade * 2, dark ? 1 : 1.7)
      ]
}

const stackHeight = (c: IPioneerPreviewWaveformColumn) =>
  (c.bandLow ?? 0) + (c.bandMid ?? 0) + (c.bandHigh ?? 0)

export function paintStoredOverview(
  image: ImageData,
  data: IPioneerPreviewWaveformData,
  theme: Theme
) {
  const { columns, style } = data
  const { width, height } = image
  const dark = theme === 'dark'
  const engine = data.analyzeFilePath?.startsWith('engine-dj/')
  for (let x = 0; x < width; x++) {
    const first = Math.floor((x * columns.length) / width)
    const end = Math.max(first + 1, Math.floor(((x + 1) * columns.length) / width))
    let peak = columns[first]
    for (let i = first + 1; i < end; i++) {
      const c = columns[i]
      if (style === 'threeBand') {
        if (stackHeight(c) > stackHeight(peak)) peak = c
        continue
      }
      if (
        c.backHeight > peak.backHeight ||
        (c.backHeight === peak.backHeight &&
          (engine || (style === 'blue' && (c.intensity ?? 0) > (peak.intensity ?? 0))))
      )
        peak = c
    }
    if (!peak?.backHeight) continue
    if (style === 'threeBand') {
      // PWV6 按三段之和选帧，整列必须取自同一帧。
      const total = stackHeight(peak)
      const scale = height / Math.max(160, total)
      const low = Math.round((peak.bandLow ?? 0) * scale)
      const mid = Math.round(((peak.bandLow ?? 0) + (peak.bandMid ?? 0)) * scale)
      paintBar(image, x, 'top-half', 0, low, LOW)
      paintBar(image, x, 'top-half', low, mid, MID)
      paintBar(image, x, 'top-half', mid, Math.round(total * scale), dark ? 0xf7eedf : 0x566374)
      continue
    }
    const unit = engine ? data.maxHeight : style === 'blue' ? 255 : 127
    const size = Math.max(1, Math.round(height * Math.min(1, peak.backHeight / unit)))
    const { backColorR: r, backColorG: g, backColorB: b } = peak
    if (engine) {
      const color = resolveSaturatedWaveformColor({ r, g, b })
      paintBar(image, x, 'top-half', 0, size, rgb(color.r, color.g, color.b))
    } else if (style === 'blue') {
      const [base, tip] = blueColors(peak.intensity ?? 0, false, dark)
      paintBar(image, x, 'top-half', 0, size, base, tip)
    } else {
      const gain = 255 / peak.backHeight
      paintBar(
        image,
        x,
        'top-half',
        0,
        size,
        rgb(r, g, b, gain * (dark ? 0.99 : 0.72)),
        rgb(r, g, b, gain * (dark ? 0.26 : 0.45))
      )
    }
  }
}

export function drawStoredOverview(
  ctx: Context,
  width: number,
  height: number,
  data: IPioneerPreviewWaveformData,
  theme: Theme,
  padding = 0
) {
  if (!data.columns.length) return
  paintLayer(ctx, width, height - padding * 2, padding, (image) =>
    paintStoredOverview(image, data, theme)
  )
}

type DetailOptions = {
  width: number
  height: number
  rangeStartSec: number
  rangeDurationSec: number
  layout: Layout
  theme: Theme
  gain: number
}

export function paintStoredDetail(image: ImageData, data: RawWaveformData, options: DetailOptions) {
  const { layout, theme, rangeStartSec, rangeDurationSec, gain } = options
  const dark = theme === 'dark'
  const { width, height } = image
  const extent = Math.max(0, (layout === 'full' ? Math.floor(height / 2) : height) - 2) * 0.95
  const length = (level: number) =>
    level > 0 && gain > 0 && extent > 0
      ? Math.max(1, Math.round(extent * Math.min(1, level * gain)))
      : 0
  const start = (rangeStartSec - (data.startSec ?? 0)) * data.rate
  const step = (rangeDurationSec * data.rate) / width
  const frames = Math.min(data.frames, data.loadedFrames ?? data.frames)
  const blue = data.nativeWaveformKind === 'rekordbox-blue'
  for (let x = 0; x < width; x++) {
    const first = Math.floor(start + x * step + 1e-8)
    const end = Math.min(frames, Math.max(first + 1, Math.floor(start + (x + 1) * step + 1e-8)))
    if (end <= Math.max(0, first)) continue
    if (data.nativeWaveformKind === 'rekordbox-triband') {
      let low = 0,
        mid = 0,
        high = 0
      for (let i = Math.max(0, first); i < end; i++) {
        low = Math.max(low, data.compactColorLow?.[i] ?? 0)
        mid = Math.max(mid, data.compactColorMid?.[i] ?? 0)
        high = Math.max(high, data.compactColorHigh?.[i] ?? 0)
      }
      const inner = length(Math.min(low, mid) / 255)
      const treble = length(high / 255)
      paintBar(
        image,
        x,
        layout,
        Math.max(inner, treble),
        length(Math.max(low, mid) / 255),
        low > mid ? LOW : MID
      )
      paintBar(image, x, layout, treble, inner, OVERLAP)
      paintBar(image, x, layout, 0, treble, dark ? 0xf7eedf : 0x566374)
      continue
    }
    let peak = Math.max(0, first)
    const shades = data.compactColorIndex
    for (let i = peak + 1; i < end; i++) {
      if (
        data.maxLeft[i] > data.maxLeft[peak] ||
        (blue && shades && data.maxLeft[i] === data.maxLeft[peak] && shades[i] > shades[peak])
      )
        peak = i
    }
    const size = length(0.96 * Math.pow(data.maxLeft[peak], 0.41))
    if (!size) continue
    if (blue) {
      const [base, tip] = blueColors(shades?.[peak] ?? 0, true, dark)
      paintBar(image, x, layout, 0, size, base, tip)
    } else {
      const r = data.compactColorRed?.[peak] ?? 0,
        g = data.compactColorGreen?.[peak] ?? 0,
        b = data.compactColorBlue?.[peak] ?? 0
      paintBar(image, x, layout, 0, size, rgb(r, g, b, dark ? 1 : 0.72), rgb(r, g, b, 0.47))
    }
  }
}

export function drawStoredDetail(ctx: Context, data: RawWaveformData, options: DetailOptions) {
  paintLayer(ctx, options.width, options.height, 0, (image) =>
    paintStoredDetail(image, data, options)
  )
}
