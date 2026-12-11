export interface StructureKernels {
  structureFusedMultiplyAdd(a: number, b: number, c: number): number
  structureMix(samples: Int16Array): Float64Array
  structureDecimate(
    samples: Float64Array,
    cascade: Float64Array,
    stride: number
  ): {
    signal: Float64Array
    cascade: Float64Array
  }
  structureOnsetDerivative(samples: Float64Array, coefficients: Float64Array): Float64Array
  structureSpectra(windows: Float64Array): Float64Array
  structureCompareSpectra(features: Float64Array, width: number, pairs: Uint32Array): Float64Array
}

export type MultiplyAdd = StructureKernels['structureFusedMultiplyAdd']

export function sumBands(data: ArrayLike<number>, start = 0, end = data.length): number {
  const sums = new Float64Array(8)
  let index = start
  for (; index + 8 <= end; index += 8) {
    for (let band = 0; band < 8; band++) sums[band] += data[index + band]
  }
  let total = sums[4] + sums[0] + (sums[5] + sums[1]) + (sums[6] + sums[2] + (sums[7] + sums[3]))
  for (; index < end; index++) total += data[index]
  return total
}

export function squaredEnergy(
  data: ArrayLike<number>,
  start: number,
  end: number,
  fma: MultiplyAdd
) {
  const sums = new Float64Array(8)
  let index = start
  for (; index + 8 <= end; index += 8) {
    for (let band = 0; band < 8; band++) {
      const sample = data[index + band]
      sums[band] = fma(sample, sample, sums[band])
    }
  }
  let total = sums[2] + sums[6] + (sums[3] + sums[7]) + (sums[0] + sums[4] + (sums[1] + sums[5]))
  for (; index < end; index++) total += data[index] * data[index]
  return total
}

export function barEnergy(quarters: ArrayLike<number>, base: number) {
  const at = (i: number) => quarters[base + i]
  const first = at(2) + at(1) + (0 + at(0)) + (at(4) + at(3) + at(5)) + at(6) + at(7)
  const third = first + at(8) + (at(10) + at(9))
  return third + (at(12) + at(11) + at(13) + (at(15) + at(14)))
}
