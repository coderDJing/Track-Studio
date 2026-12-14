import { describe, expect, it } from 'vitest'
import { shadeDeckCurve, shouldShadeDeckCurve } from './horizontalBrowseDetailShading'
import type { FrameState } from './horizontalBrowseDetailLiveCanvasRenderState'

function column(height: number, alpha = 255): ImageData {
  const data = new Uint8ClampedArray(height * 4)
  for (let i = 0; i < data.length; i += 4) data.set([170, 60, 100, alpha], i)
  return { width: 1, height, data, colorSpace: 'srgb' }
}

describe('横向浏览大波形的明暗层次', () => {
  it('夜间按 130% 明暗层次提亮主体，保留原轮廓和透明度', () => {
    const image = column(101)
    shadeDeckCurve(image, 'top-half', 'dark')
    expect(image.data[0]).toBe(80)
    expect(image.data[50 * 4]).toBe(224)
    expect(image.data[100 * 4]).toBe(121)
    expect(image.data.every((v, i) => i % 4 !== 3 || v === 255)).toBe(true)
    const sum = image.data.reduce((acc, v, i) => acc + (i % 4 === 0 ? v : 0), 0)
    expect(sum / image.height).toBeCloseTo(170, -1)
  })

  it('日间向灰底渐隐，边缘和中间同色，保留清晰的主体', () => {
    const image = column(101)
    shadeDeckCurve(image, 'top-half', 'light')
    expect(image.data.slice(0, 3)).toEqual(image.data.slice(200, 203))
    expect(image.data[0]).toBeGreaterThan(170)
    expect(image.data[3]).toBeLessThan(image.data[403])
    expect(image.data[403]).toBeLessThan(image.data[203])
    expect(image.data[203]).toBe(255)
  })

  it.each(['light', 'dark'] as const)('%s 上下轨镜像且各列独立，空白区域不着色', (theme) => {
    const top = column(24)
    const bottom = column(24)
    const pair = { ...column(48, 0), width: 2, height: 24 }
    for (let y = 0; y < 24; y++) {
      pair.data.set(top.data.subarray(y * 4, y * 4 + 4), y * 8)
    }
    shadeDeckCurve(top, 'top-half', theme)
    shadeDeckCurve(bottom, 'bottom-half', theme)
    shadeDeckCurve(pair, 'top-half', theme)
    for (let y = 0; y < 24; y++) {
      const pixel = top.data.slice(y * 4, y * 4 + 4)
      expect(bottom.data.slice((23 - y) * 4, (24 - y) * 4)).toEqual(pixel)
      expect(pair.data.slice(y * 8, y * 8 + 4)).toEqual(pixel)
      expect(pair.data[y * 8 + 7]).toBe(0)
    }
  })

  it('只处理自有半波形曲线，排除编辑视图和原生波形', () => {
    const sample = new Float32Array([0.5])
    const rawData = {
      duration: 1,
      sampleRate: 44100,
      rate: 1,
      frames: 1,
      minLeft: sample,
      maxLeft: sample,
      minRight: sample,
      maxRight: sample,
      compactColorIndex: new Uint8Array([1])
    }
    const state = {
      waveformRenderStyle: 'raw-curve',
      waveformLayout: 'top-half',
      showBackground: false,
      rawData
    } satisfies Partial<FrameState>
    expect(shouldShadeDeckCurve(state)).toBe(true)
    expect(shouldShadeDeckCurve({ ...state, waveformLayout: 'full' })).toBe(false)
    expect(shouldShadeDeckCurve({ ...state, waveformRenderStyle: 'columns' })).toBe(false)
    expect(shouldShadeDeckCurve({ ...state, rawData: null })).toBe(false)
    expect(
      shouldShadeDeckCurve({ ...state, rawData: { ...rawData, nativeWaveformKind: 'engine-dj' } })
    ).toBe(false)
  })
})
