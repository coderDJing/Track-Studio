import { describe, expect, it } from 'vitest'
import type { IPioneerPreviewWaveformColumn, IPioneerPreviewWaveformData } from 'src/types/globals'
import { createPioneerDetailRawWaveform } from '@renderer/composables/horizontalBrowse/horizontalBrowsePioneerDetailWaveform'
import { paintStoredDetail, paintStoredOverview } from './rekordboxWaveformRenderer'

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
