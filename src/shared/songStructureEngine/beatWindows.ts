import type { MultiplyAdd } from './dspKernels'
import type { AnalysisBeatGrid } from './beatGridInput'

export function beatWindows(
  lastFrame: number,
  rate: number,
  bpm: number,
  offsetMs: number,
  stride: 2 | 8 | 32,
  fma: MultiplyAdd
) {
  const period = 60 / bpm
  const scales = [2, 8, 32].map((divisor) => {
    const bandRate = rate / divisor
    const extent = lastFrame / divisor
    const anchor = Math.trunc(fma(bandRate, offsetMs * 0.001, 0.5))
    const step = period * bandRate
    return { divisor, extent, anchor, step, count: Math.trunc((extent - anchor) / step) }
  })
  const count = Math.min(...scales.map((s) => s.count))
  if (count < 1) return { count, positions: [] }
  const scale = scales.find((s) => s.divisor === stride)!
  const positions = Array.from({ length: count + 1 }, (_, i) =>
    Math.trunc(i * scale.step + scale.anchor + 1.5)
  )
  positions[count - 1] = Math.min(positions[count - 1], Math.trunc(scale.extent))
  return { count, positions }
}

export function omissionReason(
  grid: AnalysisBeatGrid | null,
  frames: number,
  rate: number,
  fma: MultiplyAdd
) {
  if (frames / rate > 7200) return 'duration-limit'
  if (!grid || grid.count === 0) return 'empty-grid'
  if (grid.count < 8) return 'short-grid'
  const window = beatWindows(
    Math.max(0, frames - 1),
    rate,
    grid.tempoHundredths / 100,
    grid.firstBeatMs,
    32,
    fma
  )
  return window.count - grid.firstDownbeatPosition + 1 < 32 ? 'short-aligned-span' : null
}
