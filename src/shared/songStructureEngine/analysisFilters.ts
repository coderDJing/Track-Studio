import type { MultiplyAdd, StructureKernels } from './dspKernels'

const normal = (value: number) => (Math.abs(value) < 2 ** -1022 ? 0 : value)

export function envelopeSmoother(cutoff: number, rate: number, flush = false) {
  const warp = 2 * rate * Math.tan((Math.PI * cutoff) / rate)
  const gain = warp / (2 * rate + warp)
  const feedback = (warp - 2 * rate) / (2 * rate + warp)
  let delay = 0
  if (flush)
    return (value: number) => {
      const drive = normal(gain * normal(value))
      const out = normal(drive + delay)
      delay = normal(drive - normal(feedback * out))
      return out
    }
  return (value: number) => {
    const drive = gain * value
    const out = drive + delay
    delay = drive - feedback * out
    return out
  }
}

export class Biquad {
  private delay1 = 0
  private delay2 = 0

  constructor(readonly coefficients: readonly [number, number, number, number, number]) {}

  next(input: number) {
    const [b0, b1, b2, a1, a2] = this.coefficients
    const output = b0 * input + this.delay1
    this.delay1 = b1 * input - a1 * output + this.delay2
    this.delay2 = b2 * input - a2 * output
    return output
  }

  nextNormal(input: number) {
    const [b0, b1, b2, a1, a2] = this.coefficients
    const x = normal(input)
    const y = normal(normal(b0 * x) + this.delay1)
    this.delay1 = normal(normal(normal(b1 * x) - normal(a1 * y)) + this.delay2)
    this.delay2 = normal(normal(b2 * x) - normal(a2 * y))
    return y
  }
}

export function butterworth(cutoff: number, rate: number, order: 2 | 4 | 8, highPass = false) {
  const warped = 2 * rate * Math.tan((Math.PI * cutoff) / rate)
  const square = warped * warped
  const clock = 4 * rate * rate
  return Array.from({ length: order / 2 }, (_, pole) => {
    const cosine = Math.cos(((2 * pole + 1) * Math.PI) / (2 * order))
    const damping = 2 * rate * (2 * cosine * warped)
    const denominator = clock + damping + square
    const gain = highPass ? clock : square
    return new Biquad([
      gain / denominator,
      ((highPass ? -2 : 2) * gain) / denominator,
      gain / denominator,
      (2 * square - 2 * clock) / denominator,
      (clock - damping + square) / denominator
    ])
  })
}

export function lowPass(rate: number, cutoff: number, damping: number, fma: MultiplyAdd) {
  const clock = rate + rate
  const frequency = Math.tan((cutoff * (2 * Math.PI)) / clock) * clock
  const inverseRate = 1 / rate
  const normalized = inverseRate * (frequency * frequency)
  const loss = damping * frequency + damping * frequency
  const gain = 1 / fma(inverseRate, normalized + loss, 4)
  const square = normalized * inverseRate
  return new Biquad([
    fma(inverseRate, normalized, 0) * gain,
    (square + square) * gain,
    square * gain,
    (square - 4 + (square - 4)) * gain,
    (fma(-inverseRate, loss, square) + 4) * gain
  ])
}

export function cascade(filters: readonly Biquad[], input: number) {
  let value = input
  for (const filter of filters) value = filter.next(value)
  return value
}

export function splitFrequencyBands(stereo: Int16Array, rate: number, dsp: StructureKernels) {
  const mixed = dsp.structureMix(stereo)
  const fma = dsp.structureFusedMultiplyAdd
  function decimate(stride: number, sections: Biquad[]) {
    const coefficients = Float64Array.from(
      sections.flatMap((filter) => [...filter.coefficients, 0, 0])
    )
    return dsp.structureDecimate(mixed, coefficients, stride).signal
  }
  function lowBand(stride: number) {
    const cutoff = (rate / stride) * 0.4
    const sections = Array.from({ length: 4 }, (_, pole) =>
      lowPass(rate, cutoff, Math.cos(pole * (Math.PI / 8) + Math.PI / 16) * 2, fma)
    )
    return decimate(stride, sections)
  }
  const treble = decimate(2, butterworth((rate / 2) * 0.55, rate, 8, true))
  const midrange = lowBand(8)
  const bass = lowBand(32)
  const subBassFilter = lowPass(rate / 32, 100, Math.SQRT2, fma)
  const subBass = bass.map((sample) => subBassFilter.next(sample))
  return { rate, frames: mixed.length, treble, midrange, bass, subBass }
}

export type FrequencyBands = ReturnType<typeof splitFrequencyBands>
