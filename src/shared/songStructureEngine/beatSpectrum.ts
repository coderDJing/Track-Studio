import { analysisBlocks, regularBeats, type BeatClock } from './analysisBlocks'
import { butterworth } from './analysisFilters'
import type { MultiplyAdd } from './dspKernels'

const size = 2048
const taper = Float64Array.from({ length: size }, (_, i) =>
  Math.sin((Math.PI * (i + 1)) / (size + 1))
)
const reversed = Uint16Array.from({ length: size }, (_, i) => {
  let k = 0
  for (let bit = size; bit > 1; bit >>= 1) {
    k = (k << 1) | (i & 1)
    i >>= 1
  }
  return k
})

// The phase recurrence is shared by every butterfly at a given level.
const phases = Array.from({ length: 11 }, (_, level) => {
  const half = 1 << level
  const angle = (-2 * Math.PI) / (2 * half)
  const c = Math.cos(angle),
    s = Math.sin(angle)
  let x = 1,
    y = 0
  const values = new Float64Array(2 * half)
  for (let i = 0; i < half; i++) {
    values[i * 2] = x
    values[i * 2 + 1] = y
    const next = x * c - y * s
    y = x * s + y * c
    x = next
  }
  return values
})

function logSpectrum(input: Float64Array) {
  const real = new Float64Array(size)
  const imag = new Float64Array(size)
  for (let i = 0; i < input.length; i++) real[reversed[i]] = input[i] * taper[i] * taper[i]
  for (const rotation of phases) {
    const half = rotation.length >> 1
    for (let i = 0; i < size; i += 2 * half) {
      for (let k = 0; k < half; k++) {
        const a = i + k,
          b = a + half
        const c = rotation[2 * k],
          s = rotation[2 * k + 1]
        const x = real[b] * c - imag[b] * s
        const y = real[b] * s + imag[b] * c
        real[b] = real[a] - x
        imag[b] = imag[a] - y
        real[a] += x
        imag[a] += y
      }
    }
  }
  const smoothing = butterworth(75, 44100 / 8, 2)[0]
  return Float64Array.from({ length: size / 2 }, (_, i) => {
    const energy = Math.hypot(real[i], imag[i])
    return smoothing.next(energy < 1e-10 ? -200 : 20 * Math.log10(energy))
  })
}

/** Strongest broad peak, measured at half prominence between its neighboring ridges. */
function prominentPeak(row: Float64Array) {
  const peaks: number[] = []
  for (let i = 1; i < row.length - 1; i++) {
    if (row[i] > row[i - 1] && row[i] >= row[i + 1]) peaks.push(i)
  }
  let best = 0
  for (let p = 0; p < peaks.length; p++) {
    const bin = peaks[p]
    const value = row[bin]
    if (bin < 111 || value <= best) continue
    function saddle(direction: number) {
      let end = direction < 0 ? 0 : row.length - 1
      for (let j = p + direction; j >= 0 && j < peaks.length; j += direction) {
        if (row[peaks[j]] > value) {
          end = peaks[j]
          break
        }
      }
      let minimum = value
      for (let i = bin; i !== end; i += direction) minimum = Math.min(minimum, row[i])
      return Math.min(minimum, row[end])
    }
    const prominence = value - Math.max(saddle(-1), saddle(1))
    if (prominence <= 10) continue
    const half = value - prominence * 0.5
    const crossing = (direction: number) => {
      let index = bin
      while (
        index + direction >= 0 &&
        index + direction < row.length &&
        row[index + direction] >= half
      )
        index += direction
      const left = Math.max(0, Math.min(row.length - 2, direction > 0 ? index : index - 1))
      return left + (half - row[left]) / (row[left + 1] - row[left])
    }
    if ((crossing(1) - crossing(-1)) / (bin + 1) > 0.11) best = value
  }
  return best
}

/** Reduce each window as it arrives. Only one FFT row is live at a time. */
export function measureBeatSpectra(signal: Float64Array, clock: BeatClock, fma: MultiplyAdd) {
  const rate = clock.rate / 8
  const starts = regularBeats(clock, rate)
  const blocks = analysisBlocks(clock, starts, signal.length, rate, fma)
  const lastBarLength = 4 * Math.ceil((60 / clock.bpm) * rate) + size + 1
  const ordinals: number[] = []
  const levels: number[] = []
  const peaks: number[] = []
  let sum = 0
  for (const block of blocks) {
    for (let bar = 0; bar < block.bars; bar++) {
      const first = block.downbeat - 1 + bar * 4
      const boundary =
        bar + 1 === block.bars
          ? block.positions[first] + lastBarLength - 1
          : block.positions[first + 4] - 1
      const end = block.sampleOffset + Math.min(block.samples, boundary)
      for (let beat = first; beat < first + 4; beat++) {
        const start = block.sampleOffset + block.positions[beat] - 1
        const row = logSpectrum(signal.subarray(start, Math.min(start + size, end)))
        let magnitude = 0
        for (let i = 111; i < 743; i++) magnitude += 10 ** (row[i] * 0.05)
        const level = magnitude > 0 ? 20 * Math.log10(magnitude / 632) : -200
        ordinals.push(block.startBeat + beat)
        levels.push(level)
        peaks.push(prominentPeak(row))
        sum += 10 ** (level * 0.05)
      }
    }
  }
  const gate = sum > 0 ? 38.8 * Math.log10(sum / levels.length) : -200
  let maximum = 0
  for (let i = 0; i < peaks.length; i++) {
    if (peaks[i] <= gate) peaks[i] = 0
    maximum = Math.max(maximum, peaks[i])
  }
  return {
    ordinals,
    levels,
    peaks,
    gate,
    relativePeaks: peaks.map((value) => value / (maximum || 0.003))
  }
}
