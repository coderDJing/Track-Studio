import type { WaveformRgbColor } from './beatGridRawWaveformShape'

// 提升弱瞬态的可见度，持续能量决定实色主体，瞬态保留同一频段色相。
export function frkbLayers(peak: number, mean: number) {
  // 压限较强的曲目经常连续触顶。以均值呈现持续能量，避免整段波形铺满。
  const crest = Math.pow(Math.min(1, peak), 0.82)
  const body = Math.pow(Math.min(1, mean, peak), 1.25)
  const amplitude = crest * 0.65 + body * 0.35
  const core = Math.max(amplitude * 0.32, body * 0.88)
  return { amplitude, core }
}

export function drawFrkbColumn(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  rect: { y: number; h: number },
  color: WaveformRgbColor,
  layout: 'full' | 'top-half' | 'bottom-half',
  coreRatio = 1
) {
  if (rect.h <= 0) return
  const { r, g, b } = color
  const sides = layout === 'full' ? 2 : 1
  const tip = Math.min(
    Math.floor((rect.h - 1) / sides),
    Math.round((rect.h * (1 - coreRatio)) / sides)
  )
  if (tip > 0) {
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.63)`
    if (layout !== 'bottom-half') ctx.fillRect(x, rect.y, 1, tip)
    if (layout !== 'top-half') ctx.fillRect(x, rect.y + rect.h - tip, 1, tip)
  }
  ctx.fillStyle = `rgb(${r}, ${g}, ${b})`
  ctx.fillRect(x, rect.y + (layout === 'bottom-half' ? 0 : tip), 1, rect.h - tip * sides)
}
