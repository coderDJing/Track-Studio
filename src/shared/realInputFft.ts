const buildBitReversedIndices = (fftSize: number) => {
  const bitReversedIndices = new Uint16Array(fftSize)
  const bitCount = Math.log2(fftSize)
  for (let index = 0; index < fftSize; index += 1) {
    let source = index
    let reversed = 0
    for (let bit = 0; bit < bitCount; bit += 1) {
      reversed = (reversed << 1) | (source & 1)
      source >>= 1
    }
    bitReversedIndices[index] = reversed
  }
  return bitReversedIndices
}

export const createRealInputFft = (fftSize: number) => {
  const bitReversedIndices = buildBitReversedIndices(fftSize)
  const transform = createFftStages(fftSize, 2)
  return (real: Float64Array, imaginary: Float64Array) => {
    for (let index = 0; index < fftSize; index += 1) {
      const reversedIndex = bitReversedIndices[index]
      if (reversedIndex <= index) continue
      const realValue = real[index]
      real[index] = real[reversedIndex]
      real[reversedIndex] = realValue
    }
    transform(real, imaginary)
  }
}

/** Transform a finite real frame into two separate output buffers. The input is untouched. */
export const createOutOfPlaceRealInputFft = (fftSize: number) => {
  if (fftSize < 4 || fftSize > 65536 || !Number.isInteger(Math.log2(fftSize))) {
    throw new RangeError('Expected a power-of-two FFT size from 4 to 65536')
  }
  const quarter = fftSize / 4
  const reversed = buildBitReversedIndices(quarter)
  const transform = createFftStages(fftSize, 8)
  // Use the very same rotation as the size-4 stage, including the small nonzero
  // cosine. Rounding it to zero would change subsequent power measurements.
  const cosine = Math.cos(-Math.PI / 2)
  const sine = Math.sin(-Math.PI / 2)
  return (input: Float64Array, real: Float64Array, imaginary: Float64Array) => {
    // The first two radix-2 stages read four bit-reversed samples at a time.
    // Their imaginary inputs are zero, so no separate clear or permutation is needed.
    for (let group = 0; group < quarter; group++) {
      const index = reversed[group]
      const a = input[index]
      const b = input[index + 2 * quarter]
      const c = input[index + quarter]
      const d = input[index + 3 * quarter]
      const evenSum = a + b
      const evenDiff = a - b
      const oddSum = c + d
      const oddDiff = c - d
      const rotatedReal = oddDiff * cosine + 0
      const rotatedImaginary = oddDiff * sine + 0
      const out = group * 4
      real[out] = evenSum + oddSum
      real[out + 1] = evenDiff + rotatedReal
      real[out + 2] = evenSum - oddSum
      real[out + 3] = evenDiff - rotatedReal
      imaginary[out] = 0
      imaginary[out + 1] = rotatedImaginary
      imaginary[out + 2] = 0
      imaginary[out + 3] = 0 - rotatedImaginary
    }
    transform(real, imaginary)
  }
}

function createFftStages(fftSize: number, firstSize: number) {
  return (real: Float64Array, imaginary: Float64Array) => {
    for (let size = firstSize; size <= fftSize; size *= 2) {
      const halfSize = size / 2
      const angle = (-2 * Math.PI) / size
      const phaseStepReal = Math.cos(angle)
      const phaseStepImaginary = Math.sin(angle)
      for (let start = 0; start < fftSize; start += size) {
        let phaseReal = 1
        let phaseImaginary = 0
        for (let offset = 0; offset < halfSize; offset += 1) {
          const evenIndex = start + offset
          const oddIndex = evenIndex + halfSize
          const oddReal = real[oddIndex] * phaseReal - imaginary[oddIndex] * phaseImaginary
          const oddImaginary = real[oddIndex] * phaseImaginary + imaginary[oddIndex] * phaseReal
          const evenReal = real[evenIndex]
          const evenImaginary = imaginary[evenIndex]
          real[evenIndex] = evenReal + oddReal
          imaginary[evenIndex] = evenImaginary + oddImaginary
          real[oddIndex] = evenReal - oddReal
          imaginary[oddIndex] = evenImaginary - oddImaginary
          const nextPhaseReal = phaseReal * phaseStepReal - phaseImaginary * phaseStepImaginary
          phaseImaginary = phaseReal * phaseStepImaginary + phaseImaginary * phaseStepReal
          phaseReal = nextPhaseReal
        }
      }
    }
  }
}
