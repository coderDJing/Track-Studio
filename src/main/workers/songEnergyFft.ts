export const createSongEnergyFft = (fftSize: number) => {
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

  return (real: Float64Array, imaginary: Float64Array) => {
    for (let index = 0; index < fftSize; index += 1) {
      const reversedIndex = bitReversedIndices[index]
      if (reversedIndex <= index) continue
      const realValue = real[index]
      real[index] = real[reversedIndex]
      real[reversedIndex] = realValue
    }

    for (let size = 2; size <= fftSize; size *= 2) {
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
