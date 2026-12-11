import { barMeans } from './openingCues'
import { sumBands, type MultiplyAdd } from './dspKernels'

function stabilize(levels: number[]) {
  for (let i = 1; i < levels.length; i++) {
    const change = Math.abs(levels[i] - levels[i - 1])
    if (change < 0.05 || change < 0.1 * levels[i - 1]) levels[i] = levels[i - 1]
  }
  return levels
}

/** Prominence half-widths on the one-based beat axis preserve fractional crossing times. */
function measurePeaks(values: number[]) {
  const result: { index: number; height: number; width: number }[] = []
  const last = values.length - 1
  for (let i = 1; i < last; i++) {
    const height = values[i]
    if (!(values[i - 1] < height && height >= values[i + 1])) continue
    const floor = (direction: number) => {
      let edge = i,
        minimum = height
      while ((edge > 0 && direction < 0) || (edge < last && direction > 0)) {
        if (values[edge] > height) break
        edge += direction
        minimum = Math.min(minimum, values[edge])
      }
      return minimum
    }
    const level = height - (height - Math.max(floor(-1), floor(1))) * 0.5
    let left = i
    while (left > 0 && values[left] >= level) left--
    let right = i
    while (right < last && values[right] >= level) right++
    const cross = (n: number) => n + 1 + (level - values[n]) / (values[n + 1] - values[n])
    result.push({ index: i, height, width: cross(right - 1) - cross(left) })
  }
  return result
}

export function bassDynamicRange(peaks: number[], position: number, fma: MultiplyAdd) {
  const count = Math.floor(peaks.length / 4)
  if (count < 2) return 0
  const inverted = stabilize(barMeans(peaks, position, count)).map((v) => 1 - v)
  const ridges = measurePeaks(inverted)
  const clean = inverted.slice()
  let left = 0,
    right = 0
  const last = inverted.length - 1
  function foot(index: number, prior: number) {
    let i = index
    while (i > 0 && inverted[i - 1] < inverted[i]) i--
    return i > 0 ? i : prior
  }
  function descent(index: number) {
    let i = index
    while (i < last && inverted[i + 1] >= inverted[i]) i++
    return i
  }
  function trough(index: number, previous: number) {
    let i = index
    while (i < last && inverted[i + 1] < inverted[i]) i++
    return i < last ? i : previous
  }
  for (let k = ridges.length - 2; k > 0; k--) {
    const { index, width } = ridges[k]
    if (width >= 4) continue
    left = foot(index, left)
    const descend = descent(index)
    right = trough(descend === last ? index + 1 : descend, right)
    if (left < right) clean.fill(clean[left], left, right)
  }
  left = 0
  function closeEdge(index: number, previous: number) {
    left = foot(index, left)
    const descend = descent(index)
    right = trough(descend === last ? index : descend, previous)
    if (inverted[right] < inverted[left]) clean.fill(clean[left], left, right)
    else if (left + 1 < right) clean.fill(clean[right], left + 1, right)
  }
  if (ridges.length) closeEdge(ridges[0].index, right)
  if (ridges.length > 1) closeEdge(ridges[ridges.length - 1].index, last)
  const profile = stabilize(clean.map((v) => 1 - v))
  const differences = profile.map((v, i) => (i === last ? 0 : profile[i + 1] - v))
  const ranked = (count > 34 ? differences.slice(16, -17) : differences).sort((a, b) => b - a)
  function distribution(sign: number) {
    const half = Math.floor(ranked.length / 2)
    const mirrored = Array.from({ length: ranked.length }, (_, i) => {
      const offset = i < half ? half - 1 - i : i - half
      return i >= 2 * half - 1
        ? 0
        : sign === 1
          ? ranked[offset]
          : -ranked[ranked.length - 1 - offset]
    })
    const peak = measurePeaks(mirrored)[0]
    return {
      height: peak?.height ?? 0,
      width: peak && Number.isFinite(peak.width) ? peak.width : 0
    }
  }
  const rise = distribution(1),
    fall = distribution(-1)
  return fma(rise.height, rise.width, fall.height * fall.width)
}

export function sectionLevels(
  starts: number[],
  pulse: number[],
  bass: number[],
  position: number,
  fma: MultiplyAdd
) {
  const extent = Math.min(pulse.length, bass.length)
  let kept = starts.length
  while (kept && starts[kept - 1] > extent) kept--
  const pulseLevel = starts.map(() => 0),
    bassLevel = starts.map(() => 0)
  for (let i = 0; i < kept; i++) {
    const end = i + 1 === kept ? extent + 1 : starts[i + 1]
    const first = starts[i],
      shift = i === 0 ? Math.max(1, first - position + 1) : first - position + 1
    const gap = end - position + 1 - shift
    const trim = 4 * Math.max(0, Math.min(4, Math.trunc(fma(0.045, gap, 0.5))))
    const mean = (values: number[], from: number, size: number) =>
      size > 0 && from >= 1 && from + size - 1 <= values.length
        ? sumBands(values, from - 1, from + size - 1) / size
        : 0
    pulseLevel[i] = mean(pulse, shift, gap - trim)
    bassLevel[i] = mean(bass, first, end - first - trim)
  }
  return { pulseLevel, bassLevel }
}

export function presenceBuild(
  start: number,
  end: number,
  bassMean: number,
  high: number[],
  low: number[]
) {
  const span = end - start
  if (span < 16 || start < 1 || end - 1 > Math.min(high.length, low.length))
    return { accepted: false, strength: 0 }
  const mean = (data: number[], beat: number) => sumBands(data, beat - 1, beat + 7) * 0.125
  const mid = start + Math.trunc(span / 2)
  let max = 0,
    top = end - 8
  for (let i = span < 32 ? start : mid; i <= end - 8; i++) {
    const v = mean(high, i)
    if (v > max) {
      max = v
      top = i
    }
  }
  let min = max,
    bottom = start
  for (let i = start; i <= (span < 32 ? end - 8 : mid - 1); i++) {
    const v = mean(high, i)
    if (v < min) {
      min = v
      bottom = i
    }
  }
  const change = max - min
  const bassChange = mean(low, top) - mean(low, bottom)
  const slope = top === bottom ? 0 : change / (top - bottom)
  const accepted =
    bassMean < 0.16 &&
    change > 85 &&
    slope < 22 &&
    ((bassChange < 10 && slope > 3.5) || change - bassChange > 150 || slope > 6)
  return { accepted, strength: max }
}
