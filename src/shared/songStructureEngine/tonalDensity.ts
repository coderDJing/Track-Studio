import type { BeatClock } from './analysisBlocks'

const columnStep = 256
const lowestPitch = 27.5
const firstPitch = 23
const pitchCount = 72

function pitchWindow(pitch: number, rate: number) {
  const frequency = (n: number) => lowestPitch * 2 ** (n / 12)
  return Math.trunc((2 * rate) / (frequency(pitch + 1) - frequency(pitch)))
}

function pitchKernel(pitch: number, size: number, rate: number) {
  const real = new Float64Array(size)
  const imaginary = new Float64Array(size)
  const base = 2 * Math.PI * (lowestPitch * 2 ** ((pitch % 12) * (1 / 12)))
  const seconds = 1 / rate
  const windowScale = 1 / (size + 1)
  for (let i = 0; i < size; i++) {
    const phase = base * ((i + 1) * seconds)
    let x = Math.cos(phase)
    let y = Math.sin(phase)
    for (let octave = 1; octave <= Math.floor(pitch / 12); octave++) {
      const square = x * x - y * y
      y = (x + x) * y
      x = square
    }
    const distance = Math.min(i + 1, size - i)
    const angle = distance * (2 * Math.PI)
    const taper =
      distance * 2 === size + 1
        ? 0.5 - Math.cos(angle / (size + 1)) * 0.5
        : (1 - Math.cos(angle * windowScale)) * 0.5
    real[i] = x * taper
    imaginary[i] = y * taper
  }
  return { real, imaginary }
}

function countPeaks(matrix: Float64Array, stride: number, column: number, scale: number) {
  let previous = 0
  let crest = 0
  let rising = false
  let pending = false
  let count = 0
  for (let cell = column; cell < matrix.length; cell += stride) {
    const value = matrix[cell] * scale
    if (value > previous) rising = true
    else {
      if (rising) {
        if (previous > crest) {
          crest = previous
          pending = true
        }
      } else if (pending && value < 0.9 * crest) {
        if (value > 0.001 && crest > 0.1) count++
        pending = false
        crest = 0
      }
      rising = false
    }
    previous = value
  }
  return count
}

/** Count resolved semitone peaks on a constant-Q grid, then integrate by musical bar. */
export function tonalDensity(samples: Float64Array, clock: BeatClock, written: number) {
  const rate = clock.rate / 8
  const longest = pitchWindow(0, rate)
  const columns = Math.floor((samples.length - longest) / columnStep)
  if (columns < 1) throw new RangeError('Insufficient audio for tonal analysis')
  const matrix = new Float64Array((pitchCount - firstPitch) * columns)
  let maximum = 0
  for (let pitch = firstPitch; pitch < pitchCount; pitch++) {
    const size = pitchWindow(pitch, rate)
    const { real, imaginary } = pitchKernel(pitch, size, rate)
    const weight = longest / size
    const center = Math.floor(longest / 2) - Math.floor(size / 2)
    let dest = (pitch - firstPitch) * columns
    for (let column = 0; column < columns; column++) {
      const start = center + column * columnStep
      let x = 0
      let y = 0
      for (let t = 0; t < size; t++) {
        const sample = samples[start + t]
        x += real[t] * sample
        y += imaginary[t] * sample
      }
      const amplitude = Math.hypot(x, y) * weight
      matrix[dest++] = amplitude
      maximum = Math.max(maximum, amplitude)
    }
  }
  if (!(maximum > 0) || !Number.isFinite(maximum)) throw new Error('Invalid tonal spectrum')
  const counts = Uint8Array.from({ length: columns }, (_, i) =>
    countPeaks(matrix, columns, i, 1 / maximum)
  )
  const width = (columns * 4) / clock.count
  const bars = Math.floor(clock.count / 4)
  let start = Math.ceil((1 / clock.bpm) * ((clock.position - 1) * 0.234375) * rate)
  let elapsed = 0
  let largest = 1
  const totals = new Int32Array(bars)
  for (let i = 0; i < bars; i++) {
    const span = Math.max(0, Math.trunc((i + 1) * width + 0.5) - elapsed)
    const end = start + span
    if ((start >= columns && span) || end > columns)
      throw new RangeError('Tonal window exceeds available audio')
    let total = 0
    for (; start < end; start++) total += counts[start]
    totals[i] = total
    largest = Math.max(largest, total)
    elapsed = end
  }
  return Array.from({ length: 4 * bars }, (_, i) =>
    i < written ? totals[Math.floor(i / 4)] / largest : 0
  )
}
