import { describe, expect, it, vi } from 'vitest'
import { drawRgbWaveform } from './rgbWaveformRenderer'
import { createRawPlaceholderMixxxData } from './beatGridWaveformPlaceholder'
import { drawCompactVisualWaveform } from './compactVisualWaveformRenderer'
import {
  drawSongListMixxxWaveform,
  type SongListWaveformRgbMetricsCacheEntry
} from '@renderer/workers/songListWaveformPreview.shared'
import { resolveRawFftBandProfile } from './beatGridRawWaveformColor'
import { resolveRawEnergyProfileByRange } from './beatGridRawWaveformEnvelope'
import {
  DARK_WAVEFORM_BANDS,
  LIGHT_WAVEFORM_BANDS,
  mixWaveformBandColor
} from './waveformBandPalette'
import { createPioneerDetailRawWaveform } from '@renderer/composables/horizontalBrowse/horizontalBrowsePioneerDetailWaveform'
import { resolveSaturatedWaveformColor } from '@shared/waveformDisplayColor'

describe('FRKB 波形频段配色', () => {
  it('扣除公共能量，按中频占比从米色过渡到薄荷绿', () => {
    const mix = (low: number, mid: number, high: number) =>
      mixWaveformBandColor(DARK_WAVEFORM_BANDS, low, mid, high, 1)
    expect(mix(255, 0, 0)).toEqual({ r: 215, g: 63, b: 110 })
    expect(mix(0, 255, 0)).toEqual({ r: 95, g: 231, b: 155 })
    expect(mix(0, 255, 100)).toEqual({ r: 168, g: 222, b: 211 })
    expect(mix(0, 0, 255)).toEqual({ r: 91, g: 164, b: 251 })
    expect(mix(180, 120, 60)).toEqual({ r: 217, g: 76, b: 119 })
    expect(mix(180, 120, 60)).toEqual(mix(2, 1, 0))
    expect(mix(1, 1, 1)).toEqual({ r: 191, g: 173, b: 205 })
    expect(mix(0, 0, 0)).toEqual(DARK_WAVEFORM_BANDS.mid)
  })

  it('相同主频下，原始峰值越高，主色越浓', () => {
    for (const palette of [DARK_WAVEFORM_BANDS, LIGHT_WAVEFORM_BANDS]) {
      for (const [low, mid, high] of [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1]
      ]) {
        const contrast = (peak: number) => {
          const { r, g, b } = mixWaveformBandColor(palette, low, mid, high, peak)
          return Math.max(r, g, b) - Math.min(r, g, b)
        }
        expect(contrast(0.1)).toBeLessThan(contrast(0.5))
        expect(contrast(0.5)).toBeLessThan(contrast(1))
      }
    }
  })

  it('同高时取最后一个峰值帧的频段上色，保留整列频段比例用于高度整形', () => {
    const raw = {
      frames: 3,
      duration: 1,
      sampleRate: 44100,
      rate: 3,
      minLeft: new Float32Array(3),
      maxLeft: Float32Array.of(1, 0, 0.5),
      minRight: Float32Array.of(0, -1, 0),
      maxRight: new Float32Array(3),
      compactColorIndex: Uint8Array.of(0, 2, 1),
      compactColorLow: Uint8Array.of(255, 0, 0),
      compactColorMid: Uint8Array.of(0, 0, 255),
      compactColorHigh: Uint8Array.of(0, 255, 0)
    }
    const { peakFrame } = resolveRawEnergyProfileByRange(raw, 0, 2)
    expect(peakFrame).toBe(1)
    const dark = resolveRawFftBandProfile(raw, 0, 2, peakFrame, DARK_WAVEFORM_BANDS)
    const light = resolveRawFftBandProfile(raw, 0, 2, peakFrame, LIGHT_WAVEFORM_BANDS)
    expect(dark?.bands).toEqual({ low: 1, mid: 1, high: 1 })
    expect(light?.bands).toEqual(dark?.bands)
    expect(dark?.color).toEqual(DARK_WAVEFORM_BANDS.highDominant)
    expect(light?.color).toEqual(LIGHT_WAVEFORM_BANDS.highDominant)
    expect(light?.color).not.toEqual(dark?.color)
  })

  it('保留原生 rekordbox RGB 显示色', () => {
    const raw = createPioneerDetailRawWaveform(
      [{ height: 160, colorR: 12, colorG: 125, colorB: 220 }],
      1,
      1,
      'rgb'
    )
    if (!raw) throw new Error('未创建原生波形')
    const profile = resolveRawFftBandProfile(raw, 0, 0, 0, DARK_WAVEFORM_BANDS)
    expect(profile?.color).toEqual(resolveSaturatedWaveformColor({ r: 12, g: 125, b: 220 }))
  })
})

const previewContext = () => {
  const ctx: Pick<CanvasRenderingContext2D, 'fillStyle' | 'fillRect'> = {
    fillStyle: '',
    fillRect: vi.fn()
  }
  return ctx as CanvasRenderingContext2D
}

describe('波形预览来源及主题', () => {
  it('FRKB 概览使用频段能量，Engine DJ 保留原始 RGB 的显示效果', () => {
    const full = Uint8Array.of(255)
    const zero = Uint8Array.of(0)
    const data = {
      version: 1,
      parameterVersion: 1,
      duration: 1,
      sampleRate: 44100,
      detailRate: 1,
      overviewRate: 1,
      bodyRateDivisor: 1,
      colorRateDivisor: 1,
      detailPeakTop: full,
      detailPeakBottom: full,
      overviewTop: full,
      overviewBottom: full,
      detailBody: full,
      colorIndex: Uint8Array.of(1),
      colorLow: zero,
      colorMid: full,
      colorHigh: zero,
      colorRed: full,
      colorGreen: zero,
      colorBlue: zero
    }
    const ctx = previewContext()
    const options = { width: 1, height: 20, rangeStartSec: 0, rangeDurationSec: 1 }
    drawCompactVisualWaveform(ctx, { ...options, data, themeVariant: 'dark' })
    expect(ctx.fillStyle).toBe('rgb(95, 231, 155)')
    drawCompactVisualWaveform(ctx, { ...options, data, themeVariant: 'light' })
    expect(ctx.fillStyle).toBe('rgb(19, 135, 80)')
    drawCompactVisualWaveform(ctx, {
      ...options,
      data: { ...data, nativeColorSource: 'engineDj' },
      themeVariant: 'light'
    })
    expect(ctx.fillStyle).toBe('rgb(255, 0, 0)')
    expect(data.colorRed[0]).toBe(255)
    const quiet = Uint8Array.of(51)
    const quietData = { ...data, detailPeakTop: quiet, detailPeakBottom: quiet, detailBody: quiet }
    for (const waveformGain of [1, 4]) {
      drawCompactVisualWaveform(ctx, {
        ...options,
        data: quietData,
        themeVariant: 'dark',
        waveformGain
      })
      const { r, g, b } = mixWaveformBandColor(DARK_WAVEFORM_BANDS, 0, 255, 0, 0.2)
      expect(ctx.fillStyle).toBe(`rgb(${r}, ${g}, ${b})`)
    }
  })

  it('高分屏按物理像素保留瞬态，主体与峰值沿用同一帧的配色，静音不染色', () => {
    const ctx = previewContext()
    const calls: unknown[][] = []
    Object.assign(ctx, {
      getTransform: () => ({ a: 2 }),
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      fillRect: (x: number, y: number, w: number, h: number) =>
        calls.push([ctx.fillStyle, x, y, w, h])
    })
    const peaks = Uint8Array.of(0, 0, 200, 255)
    const zero = new Uint8Array(4)
    const data = {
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
      detailBody: Uint8Array.of(0, 0, 200, 20),
      overviewTop: peaks,
      overviewBottom: peaks,
      colorIndex: zero,
      colorLow: Uint8Array.of(0, 0, 255, 0),
      colorMid: Uint8Array.of(0, 0, 0, 255),
      colorHigh: zero,
      colorRed: zero,
      colorGreen: zero,
      colorBlue: zero
    }
    const options = {
      width: 1,
      height: 20,
      rangeStartSec: 0,
      rangeDurationSec: 1,
      data,
      waveformLayout: 'top-half',
      themeVariant: 'dark'
    } as const
    expect(drawCompactVisualWaveform(ctx, options)).toBe(true)
    expect(ctx.scale).toHaveBeenCalledWith(0.5, 0.5)
    expect(calls.map((c) => c.slice(0, 2))).toEqual([
      ['rgba(95, 231, 155, 0.63)', 1],
      ['rgb(95, 231, 155)', 1]
    ])
    expect(drawCompactVisualWaveform(ctx, { ...options, waveformGain: 0 })).toBe(false)
  })

  it.each([true, false])('细节波形逐帧查找短峰值且不串色，保持原峰值 %s', (preferRawPeaksOnly) => {
    const ctx = previewContext()
    const zero = new Uint8Array(8)
    const samples = Float32Array.of(0, 0, 0, 0, 0, 1, 0, 0)
    const rawData = {
      frames: 8,
      duration: 1,
      rate: 8,
      sampleRate: 44100,
      minLeft: new Float32Array(8),
      maxLeft: samples,
      minRight: new Float32Array(8),
      maxRight: samples,
      compactColorIndex: zero,
      compactColorLow: zero,
      compactColorMid: zero,
      compactColorHigh: Uint8Array.of(0, 0, 0, 0, 0, 255, 0, 0)
    }
    const options = {
      width: 2,
      height: 40,
      rangeStartSec: 0,
      rangeDurationSec: 1,
      rawData,
      mixxxData: createRawPlaceholderMixxxData(rawData),
      themeVariant: 'dark',
      waveformRenderStyle: 'columns',
      waveformLayout: 'top-half',
      maxSamplesPerPixel: 1,
      showCenterLine: false,
      showDetailHighlights: false,
      smoothColumns: true,
      preferRawPeaksOnly,
      showBackground: false
    } as const
    expect(drawRgbWaveform(ctx, options)).toBe(true)
    expect(ctx.fillStyle).toBe('rgb(91, 164, 251)')
    expect(ctx.fillRect).toHaveBeenCalledTimes(2)
    expect(ctx.fillRect).not.toHaveBeenCalledWith(0, expect.anything(), 1, expect.anything())
    expect(drawRgbWaveform(ctx, { ...options, waveformGain: 0 })).toBe(false)
  })

  it('同一曲目切换主题后不复用旧的 Mixxx 预览颜色', () => {
    const band = (value: number) => ({ left: Uint8Array.of(value), right: Uint8Array.of(value) })
    const data = {
      duration: 1,
      sampleRate: 44100,
      step: 1,
      bands: { all: band(255), low: band(0), mid: band(255), high: band(0) }
    }
    const ctx = previewContext()
    Object.assign(ctx, { save: vi.fn(), restore: vi.fn() })
    const rgbMetricsCache = new Map<string, SongListWaveformRgbMetricsCacheEntry>()
    const draw = (themeVariant: 'dark' | 'light', playedPercent = 0) => {
      drawSongListMixxxWaveform(ctx, 1, 20, 'song', data, {
        isHalf: true,
        playedPercent,
        progressColor: '#0078d4',
        rgbMetricsCache,
        themeVariant
      })
      return ctx.fillStyle
    }
    expect(draw('dark')).toBe('rgb(95, 231, 155)')
    expect(draw('light')).toBe('rgb(19, 135, 80)')
    draw('light', 1)
    expect(ctx.fillRect).toHaveBeenLastCalledWith(0, 0, 1, 20)
    expect(ctx.globalAlpha).toBe(0.32)
  })
})
