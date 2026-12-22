import { describe, expect, it, vi } from 'vitest'
import type { IPioneerPreviewWaveformColumn, IPioneerPreviewWaveformData } from 'src/types/globals'
import { createPioneerDetailRawWaveform } from '@renderer/composables/horizontalBrowse/horizontalBrowsePioneerDetailWaveform'
import { drawCompactVisualWaveform } from './compactVisualWaveformRenderer'
import { resolveWaveformBandPalette } from './waveformBandPalette'
import {
  drawSongListCompactVisualWaveform,
  drawSongListPioneerPreviewWaveform
} from '@renderer/workers/songListWaveformPreview.shared'
import {
  paintListPreview,
  paintStoredDetail,
  paintStoredOverview
} from './rekordboxWaveformRenderer'

const pixels = (width = 1, height = 100) => ({
  width,
  height,
  data: new Uint8ClampedArray(width * height * 4),
  colorSpace: 'srgb' as const
})
const pixel = (image: ImageData, x: number, y: number) => {
  const i = (image.width * y + x) * 4
  return Array.from(image.data.slice(i, i + 4))
}
const preview = (
  style: IPioneerPreviewWaveformData['style'],
  columns: Partial<IPioneerPreviewWaveformColumn>[]
): IPioneerPreviewWaveformData => ({
  analyzeFilePath: 'track.DAT',
  previewFilePath: 'track.EXT',
  columnCount: columns.length,
  style,
  maxHeight: 255,
  columns: columns.map((c) => ({
    backHeight: 0,
    backColorR: 0,
    backColorG: 0,
    backColorB: 0,
    frontHeight: 0,
    frontColorR: 0,
    frontColorG: 0,
    frontColorB: 0,
    ...c
  }))
})

describe('FRKB 列表 RGB 预览', () => {
  const peaks = Uint8Array.of(255, 255, 0, 255)
  const red = Uint8Array.of(255, 0, 0, 0)
  const green = Uint8Array.of(0, 255, 0, 0)
  const blue = Uint8Array.of(0, 0, 0, 255)
  const data = {
    surfaceKind: 'listPreview',
    version: 1,
    parameterVersion: 1,
    duration: 1,
    sampleRate: 44100,
    detailRate: 4,
    overviewRate: 4,
    bodyRateDivisor: 1,
    colorRateDivisor: 1,
    detailPeakTop: peaks,
    detailPeakBottom: peaks,
    detailBody: Uint8Array.of(80, 200, 0, 180),
    overviewTop: peaks,
    overviewBottom: peaks,
    colorIndex: new Uint8Array(4),
    colorLow: red,
    colorMid: green,
    colorHigh: blue,
    colorRed: red,
    colorGreen: green,
    colorBlue: blue
  } as const

  const putImageData = vi.fn<(image: ImageData) => void>()
  class TestCanvas {
    getContext() {
      return { canvas: this, createImageData: pixels, putImageData }
    }
  }
  it.each(['dark', 'light'] as const)('列表与 U 盘只在播放指针左侧覆盖主题色（%s）', (theme) => {
    vi.stubGlobal('OffscreenCanvas', TestCanvas)
    try {
      const progressColor = theme === 'dark' ? '#0084ee' : '#0066cc'
      const ctx = {
        getTransform: () => ({ a: 2 }),
        save: vi.fn(),
        restore: vi.fn(),
        drawImage: vi.fn(),
        fillRect: vi.fn()
      } as unknown as CanvasRenderingContext2D
      const usb = preview('rgb', [{ frontHeight: 100, frontColorR: 255 }])
      for (const playedPercent of [0, 0.25, 1]) {
        vi.mocked(ctx.fillRect).mockClear()
        drawSongListCompactVisualWaveform(ctx, 200, 24, data, {
          isHalf: true,
          listPreview: true,
          themeVariant: theme,
          progressColor,
          playedPercent
        })
        drawSongListPioneerPreviewWaveform(ctx, 200, 24, usb, playedPercent, progressColor, theme)
        expect(vi.mocked(ctx.fillRect).mock.calls).toEqual(
          playedPercent ? Array(2).fill([0, 0, 200 * playedPercent, 24]) : []
        )
        if (playedPercent) {
          expect(ctx.fillStyle).toBe(progressColor)
          expect(ctx.globalAlpha).toBe(0.32)
        }
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each(['dark', 'light'] as const)('同峰值仍能区分强弱，峰顶渐隐且静音留白（%s）', (theme) => {
    const image = pixels(4, 16)
    paintListPreview(image, data, true, theme)
    const { lowDominant, midDominant, highDominant } = resolveWaveformBandPalette(theme)
    expect(pixel(image, 0, 15)).toEqual([lowDominant.r, lowDominant.g, lowDominant.b, 255])
    expect(pixel(image, 0, 7)[3]).toBe(0)
    expect(pixel(image, 1, 15)).toEqual([midDominant.r, midDominant.g, midDominant.b, 255])
    expect(pixel(image, 1, 0)[3]).toBeGreaterThan(0)
    for (let y = 1; y < 16; y++) {
      expect(pixel(image, 1, y)[3]).toBeGreaterThan(pixel(image, 1, y - 1)[3])
    }
    expect(pixel(image, 2, 15)[3]).toBe(0)
    expect(pixel(image, 3, 15)).toEqual([highDominant.r, highDominant.g, highDominant.b, 255])
  })

  it.each(['dark', 'light'] as const)(
    '预览与概览同区间取色一致，不受主体能量和显示增益影响（%s）',
    (theme) => {
      const samples = {
        ...data,
        detailPeakTop: Uint8Array.of(165, 155, 0, 165),
        detailPeakBottom: Uint8Array.of(170, 155, 0, 170),
        detailBody: Uint8Array.of(60, 155, 0, 40),
        colorRateDivisor: 2,
        colorLow: Uint8Array.of(230, 40),
        colorMid: Uint8Array.of(100, 180),
        colorHigh: Uint8Array.of(25, 95)
      }
      const ctx: Pick<CanvasRenderingContext2D, 'fillStyle' | 'fillRect'> = {
        fillStyle: '',
        fillRect: vi.fn()
      }
      drawCompactVisualWaveform(ctx as CanvasRenderingContext2D, {
        width: 1,
        height: 16,
        rangeStartSec: 0,
        rangeDurationSec: 1,
        data: samples,
        themeVariant: theme
      })
      for (const displayGain of [0.75, 2]) {
        const image = pixels(1, 16)
        paintListPreview(image, { ...samples, displayGain }, true, theme)
        const [r, g, b] = pixel(image, 0, 15)
        expect(`rgb(${r}, ${g}, ${b})`).toBe(ctx.fillStyle)
      }
    }
  )

  it('窄列同峰值取最后一帧的配色，全波形上下对称，零增益不绘制', () => {
    const image = pixels(2, 16)
    paintListPreview(image, data, false, 'dark')
    expect(pixel(image, 0, 7)).toEqual([95, 231, 155, 255])
    expect(pixel(image, 1, 8)).toEqual([91, 164, 251, 255])
    for (let y = 0; y < 8; y++) {
      expect(pixel(image, 0, y)).toEqual(pixel(image, 0, 15 - y))
    }
    const muted = pixels(2, 16)
    paintListPreview(muted, { ...data, displayGain: 0 }, true, 'light')
    expect(muted.data.some(Boolean)).toBe(false)
  })

  it('整曲概览的渐变和列密度不随像素比变化，放大后恢复逐像素绘制', () => {
    putImageData.mockClear()
    vi.stubGlobal('OffscreenCanvas', TestCanvas)
    try {
      const draw = (ratio: number, rangeDurationSec: number) => {
        const ctx = {
          getTransform: () => ({ a: ratio }),
          save: vi.fn(),
          restore: vi.fn(),
          scale: vi.fn(),
          drawImage: vi.fn(),
          fillRect: vi.fn(),
          imageSmoothingEnabled: false
        }
        const drawn = drawCompactVisualWaveform(ctx as unknown as CanvasRenderingContext2D, {
          data,
          width: 32,
          height: 24,
          rangeStartSec: 0,
          rangeDurationSec,
          waveformLayout: 'top-half',
          themeVariant: 'dark'
        })
        expect(drawn).toBe(true)
        return ctx
      }
      for (const ratio of [1, 2]) {
        const ctx = draw(ratio, 1)
        expect(ctx.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 32, 24)
        expect(ctx.fillRect).not.toHaveBeenCalled()
        const image = putImageData.mock.lastCall![0]
        expect(image.width).toBe(24)
        expect(pixel(image, 0, 23)).toEqual([215, 63, 110, 255])
        expect(pixel(image, 0, 22)[3]).toBeLessThan(255)
        expect(pixel(image, 14, 23)[3]).toBe(0)
      }
      const zoom = draw(2, 0.125)
      expect(zoom.drawImage).not.toHaveBeenCalled()
      expect(zoom.fillRect).toHaveBeenCalledWith(63, expect.any(Number), 1, expect.any(Number))
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('rekordbox 原生波形', () => {
  it('概览按物理像素分区，保留峰值帧颜色、渐变和静音', () => {
    const image = pixels(2)
    paintStoredOverview(
      image,
      preview('rgb', [
        { backHeight: 100, backColorB: 100 },
        { backHeight: 127, backColorR: 127 },
        {},
        {}
      ]),
      'dark'
    )
    expect(pixel(image, 0, 99)).toEqual([252, 0, 0, 255])
    expect(pixel(image, 0, 0)).toEqual([66, 0, 0, 255])
    expect(pixel(image, 1, 99)[3]).toBe(0)
  })
  it('3Band 概览只堆叠总和最大的真实一帧', () => {
    const image = pixels(1, 160)
    paintStoredOverview(
      image,
      preview('threeBand', [
        { backHeight: 100, bandLow: 100 },
        { backHeight: 80, bandLow: 30, bandMid: 80, bandHigh: 20 }
      ]),
      'light'
    )
    expect(pixel(image, 0, 159)).toEqual([54, 81, 220, 255])
    expect(pixel(image, 0, 129)).toEqual([246, 172, 57, 255])
    expect(pixel(image, 0, 30)).toEqual([86, 99, 116, 255])
    expect(pixel(image, 0, 29)[3]).toBe(0)
  })
  const options = {
    width: 1,
    height: 100,
    rangeStartSec: 0,
    rangeDurationSec: 1,
    theme: 'dark',
    layout: 'top-half',
    gain: 1
  } as const
  it('放大 BLUE 同高取更亮的一帧，弱音抬高，增益为零时留白', () => {
    const raw = createPioneerDetailRawWaveform(
      [
        { height: 8, intensity: 0 },
        { height: 8, intensity: 7 }
      ],
      1,
      2,
      'blue'
    )!
    const image = pixels()
    paintStoredDetail(image, raw, options)
    expect(pixel(image, 0, 99)).toEqual([85, 249, 235, 255])
    expect(pixel(image, 0, 85)[3]).toBe(255)
    const muted = pixels()
    paintStoredDetail(muted, raw, { ...options, gain: 0 })
    expect(muted.data.some(Boolean)).toBe(false)
  })
  it('放大 RGB 不合并相邻帧的颜色，轨道前后不延伸', () => {
    const raw = createPioneerDetailRawWaveform(
      [
        { height: 255, colorR: 255 },
        { height: 250, colorB: 255 }
      ],
      1,
      2,
      'rgb'
    )!
    const image = pixels(3)
    paintStoredDetail(image, raw, {
      ...options,
      rangeStartSec: -1,
      rangeDurationSec: 3,
      layout: 'full'
    })
    expect(pixel(image, 0, 49)[3]).toBe(0)
    expect(pixel(image, 1, 49)).toEqual([255, 0, 0, 255])
    expect(pixel(image, 1, 50)).toEqual([255, 0, 0, 255])
    expect(pixel(image, 2, 49)[3]).toBe(0)
  })
  it('PWV7 分别取三段峰值，低中频重叠，高频靠近基线', () => {
    const raw = createPioneerDetailRawWaveform(
      [
        { height: 127, bandLow: 127 },
        { height: 70, bandMid: 70, bandHigh: 20 }
      ],
      1,
      2,
      'triband-detail'
    )!
    const image = pixels()
    paintStoredDetail(image, raw, { ...options, layout: 'bottom-half' })
    expect(pixel(image, 0, 0)).toEqual([247, 238, 223, 255])
    expect(pixel(image, 0, 20)).toEqual([169, 105, 40, 255])
    expect(pixel(image, 0, 70)).toEqual([54, 81, 220, 255])
  })
})
