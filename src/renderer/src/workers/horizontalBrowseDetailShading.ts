import type { FrameState } from './horizontalBrowseDetailLiveCanvasRenderState'

// 从峰顶到基线的相对亮度。上下两个 deck 沿各自的基线镜像。
const PROFILE = [0.5, 0.625, 0.755, 0.85, 0.93, 1, 0.955, 0.9, 0.83, 0.745, 0.64]
const CONTRAST = 1.3
// 固定补偿与预览的平均亮度匹配，避免滚动时按不同宽度的分块分别测光。
const DARK_COMPENSATION = 1.318
const EDGE_ALPHA = 68

export const shouldShadeDeckCurve = (
  state: Pick<FrameState, 'waveformRenderStyle' | 'waveformLayout' | 'showBackground' | 'rawData'>
) =>
  state.waveformRenderStyle === 'raw-curve' &&
  state.waveformLayout !== 'full' &&
  !state.showBackground &&
  !state.rawData?.nativeWaveformKind &&
  !!state.rawData?.compactColorIndex?.length

export function shadeDeckCurve(
  image: ImageData,
  layout: FrameState['waveformLayout'],
  theme: FrameState['themeVariant']
) {
  const { width, height, data } = image
  const stride = (layout === 'bottom-half' ? -1 : 1) * width * 4
  const start = stride < 0 ? (height - 1) * width * 4 : 0
  for (let x = 0; x < width; x++) {
    let i = start + x * 4
    let size = height
    while (size > 0 && data[i + 3] < EDGE_ALPHA) {
      size--
      i += stride
    }
    if (!size) continue
    const step = (PROFILE.length - 1) / size
    for (let y = 0; y < size; y++, i += stride) {
      if (!data[i + 3]) continue
      const t = (y + 0.5) * step
      const index = Math.floor(t)
      const value = PROFILE[index] + (PROFILE[index + 1] - PROFILE[index]) * (t - index)
      const depth = (1 - value) * CONTRAST
      if (theme === 'light') {
        // 日间向主题灰底渐隐，避免深色频段的峰顶被压成黑边。
        const max = Math.max(data[i], data[i + 1], data[i + 2])
        const min = Math.min(data[i], data[i + 1], data[i + 2])
        for (let c = i; c < i + 3; c++) {
          const channel = data[c]
          data[c] = channel + 0.22 * (channel - min) - 0.18 * (max - channel)
        }
        data[i + 3] *= 1 - depth * 0.82
      } else {
        const gain = (1 - depth) * DARK_COMPENSATION
        data[i] *= gain
        data[i + 1] *= gain
        data[i + 2] *= gain
      }
    }
  }
}
