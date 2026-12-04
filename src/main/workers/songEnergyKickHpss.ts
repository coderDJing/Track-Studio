import { createRealInputFft } from '../../shared/realInputFft'
import { SONG_ENERGY_MODEL_SAMPLE_RATE } from './songEnergyMel'

const FFT_SIZE = 1024
const BIN_HZ = SONG_ENERGY_MODEL_SAMPLE_RATE / FFT_SIZE
const FIRST_LOW_BIN = Math.ceil(35 / BIN_HZ)
const LAST_LOW_BIN = Math.floor(150 / BIN_HZ)
const TIME_RADIUS = 15
const FREQUENCY_RADIUS = 4
const SPECTRUM_BINS = LAST_LOW_BIN + FREQUENCY_RADIUS + 1
const transform = createRealInputFft(FFT_SIZE)
const hann = Float64Array.from(
  { length: FFT_SIZE },
  (_, index) => 0.5 * (1 - Math.cos((2 * Math.PI * index) / (FFT_SIZE - 1)))
)

export const buildKickPercussiveWeights = (samples: Float32Array, hopSize: number) => {
  const frameCount = Math.floor(samples.length / hopSize)
  const spectrum = Array.from({ length: SPECTRUM_BINS }, () => new Float32Array(frameCount))
  const real = new Float64Array(FFT_SIZE)
  const imag = new Float64Array(FFT_SIZE)
  for (let frame = 0; frame < frameCount; frame += 1) {
    const windowStart = frame * hopSize + hopSize / 2 - FFT_SIZE / 2
    for (let index = 0; index < FFT_SIZE; index += 1) {
      const value = samples[windowStart + index]
      real[index] = (Number.isFinite(value) ? value : 0) * hann[index]
    }
    imag.fill(0)
    transform(real, imag)
    for (let bin = 0; bin < SPECTRUM_BINS; bin += 1) {
      spectrum[bin][frame] = real[bin] ** 2 + imag[bin] ** 2
    }
  }

  const input = new Float64Array(frameCount + 1)
  const percussive = new Float64Array(frameCount + 1)
  const timeWindow = new Float32Array(2 * TIME_RADIUS + 1)
  const frequencyWindow = new Float32Array(2 * FREQUENCY_RADIUS + 1)
  for (let frame = 0; frame < frameCount; frame += 1) {
    let frameInput = 0
    let framePercussive = 0
    for (let bin = FIRST_LOW_BIN; bin <= LAST_LOW_BIN; bin += 1) {
      const power = spectrum[bin][frame]
      if (power === 0) continue
      for (let index = 0; index < timeWindow.length; index += 1) {
        const time = Math.max(0, Math.min(frameCount - 1, frame - TIME_RADIUS + index))
        timeWindow[index] = spectrum[bin][time]
      }
      for (let index = 0; index < frequencyWindow.length; index += 1) {
        frequencyWindow[index] = spectrum[Math.abs(bin - FREQUENCY_RADIUS + index)][frame]
      }
      // Median filtering along time favors sustained tones. Across frequency it favors attacks.
      const harmonic = timeWindow.sort()[TIME_RADIUS]
      const transient = frequencyWindow.sort()[FREQUENCY_RADIUS]
      const softMask = transient + harmonic > 0 ? transient / (transient + harmonic) : 0
      frameInput += power
      framePercussive += power * softMask ** 2
    }
    input[frame + 1] = input[frame] + frameInput
    percussive[frame + 1] = percussive[frame] + framePercussive
  }

  return (startFrame: number, endFrame: number) => {
    const power = input[endFrame] - input[startFrame]
    return power > 0 ? (percussive[endFrame] - percussive[startFrame]) / power : 0
  }
}
