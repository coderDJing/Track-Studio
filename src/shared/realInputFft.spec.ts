// Run with pnpm exec vitest run src/shared/realInputFft.spec.ts
import { describe, expect, it } from 'vitest'
import { createOutOfPlaceRealInputFft, createRealInputFft } from './realInputFft'

describe('real input FFT for energy frames', () => {
  it.each([4, 8, 512, 1024, 2048, 4096])('reproduces every bin at size %i', (size) => {
    const reference = createRealInputFft(size)
    const transform = createOutOfPlaceRealInputFft(size)
    const real = new Float64Array(size).fill(NaN)
    const imaginary = new Float64Array(size).fill(NaN)
    const mixed = Float64Array.from(
      { length: size },
      (_, i) => Math.sin(i * 0.23) * Math.cos(i * 1.7) + ((i * 137) % 17) / 17
    )
    for (const frame of [
      mixed,
      new Float64Array(size),
      new Float64Array(size).fill(-0),
      Float64Array.from(mixed, (_, i) => Number(i === size / 4)),
      Float64Array.from(mixed, (_, i) => (i % 2 ? -1 : 1)),
      Float64Array.from(mixed, (x, i) => (i % 3 === 0 ? -0 : x * 1e-12))
    ]) {
      const original = frame.slice()
      const expectedReal = frame.slice()
      const expectedImaginary = new Float64Array(size)
      reference(expectedReal, expectedImaginary)
      transform(frame, real, imaginary)
      expect(frame).toStrictEqual(original)
      expect(real).toStrictEqual(expectedReal)
      expect(imaginary).toStrictEqual(expectedImaginary)
    }
  })

  it('rejects unsupported transform lengths before allocating buffers', () => {
    for (const size of [0, 2, 6, 1000, 131072, NaN]) {
      expect(() => createOutOfPlaceRealInputFft(size)).toThrow(RangeError)
    }
  })
})
