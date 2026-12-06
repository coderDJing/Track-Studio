import { createRealInputFft } from './realInputFft'

export const vocalBands = 16
const bands = 4 * vocalBands
const size = 2048
const hann = Float64Array.from(
  { length: size },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1))
)
type Pcm = {
  sampleRate: number
  numberOfChannels: number
  getChannelData(channel: number): Float32Array
}
export type VocalAnalysisBuffers = { vocal: Pcm; inst: Pcm; drums: Pcm }

function smooth(value: number) {
  const x = Math.min(1, Math.max(0, value))
  return x * x * (3 - 2 * x)
}

// Fit the two reference spectra together. A frame may contain both a leaked
// drum hit and a leaked synth; neither alone explains that frame.
function removeLeakage(
  voice: Float64Array,
  melody: Float64Array,
  drums: Float64Array,
  power: number,
  melodyPower: number,
  drumPower: number
) {
  if (!melodyPower && !drumPower) return power
  let vm = 0,
    vd = 0,
    md = 0
  for (let i = 0; i < bands; i++) {
    vm += voice[i] * melody[i]
    vd += voice[i] * drums[i]
    md += melody[i] * drums[i]
  }
  const determinant = melodyPower * drumPower - md * md
  let m = 0,
    d = 0
  if (determinant > 1e-6 * melodyPower * drumPower) {
    m = (vm * drumPower - vd * md) / determinant
    d = (vd * melodyPower - vm * md) / determinant
  }
  // Non-negative least squares on the boundary, including silent or duplicate references.
  if (!(m > 0 && d > 0)) {
    if (
      melodyPower &&
      (!drumPower ||
        vm / Math.sqrt(melodyPower) > vd / Math.sqrt(drumPower) ||
        (determinant <= 1e-6 * melodyPower * drumPower && melodyPower >= drumPower))
    ) {
      m = vm / melodyPower
      d = 0
    } else {
      d = vd / drumPower
      m = 0
    }
  }
  const similarity = Math.sqrt(Math.max(0, (m * vm + d * vd) / power))
  const fit = smooth((similarity - 0.65) / 0.29)
  // Nearly identical copies need a smaller level gap than partial spectral matches.
  const width = 12 - 8 * smooth((similarity - 0.92) / 0.07)
  const quieterCopy = (ratio: number) =>
    ratio > 0 ? ratio * fit * smooth((-20 * Math.log10(ratio) - 6) / width) : 0
  m = quieterCopy(m)
  d = quieterCopy(d)
  if (!m && !d) return power
  let remaining = 0
  for (let i = 0; i < bands; i++) {
    voice[i] = Math.max(0, voice[i] - m * melody[i] - d * drums[i])
    remaining += voice[i] ** 2
  }
  return remaining
}

export function createVocalAnalysis(timbres?: Float32Array[]) {
  const fft = createRealInputFft(size)
  const real = new Float64Array(size),
    imaginary = new Float64Array(size)
  const bandMaps = new Map<number, Int8Array>()
  const voice = new Float64Array(bands),
    melody = new Float64Array(bands),
    drums = new Float64Array(bands)
  function spectrum(buffer: Pcm, sec: number, magnitude: Float64Array) {
    const rate = buffer.sampleRate
    let map = bandMaps.get(rate)
    if (!map) {
      map = Int8Array.from({ length: size / 2 }, (_, k) => {
        const hz = (k * rate) / size
        return hz < 150 || hz >= 6000 ? -1 : Math.floor((bands * Math.log(hz / 150)) / Math.log(40))
      })
      bandMaps.set(rate, map)
    }
    const start = Math.round(sec * rate) - size / 2
    magnitude.fill(0)
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const pcm = buffer.getChannelData(ch)
      let audible = false
      for (let i = 0; i < size; i++) {
        real[i] = (pcm[start + i] ?? 0) * hann[i]
        if (real[i]) audible = true
      }
      if (!audible) continue
      imaginary.fill(0)
      fft(real, imaginary)
      for (let k = 1; k < map.length; k++) {
        const b = map[k]
        if (b >= 0) magnitude[b] += real[k] ** 2 + imaginary[k] ** 2
      }
    }
    let power = 0
    for (let i = 0; i < bands; i++) {
      const energy = magnitude[i] / buffer.numberOfChannels
      power += energy
      magnitude[i] = Math.sqrt(energy)
    }
    return power
  }

  return (buffers: VocalAnalysisBuffers, times: readonly number[]) => {
    const shape = timbres ? new Float32Array(vocalBands) : undefined
    let peak = 0
    for (const sec of times) {
      const vocalPower = spectrum(buffers.vocal, sec, voice)
      if (vocalPower <= 1e-10) continue
      const mp = spectrum(buffers.inst, sec, melody),
        dp = spectrum(buffers.drums, sec, drums)
      const power = removeLeakage(voice, melody, drums, vocalPower, mp, dp)
      peak = Math.max(peak, (2 * Math.sqrt(power / 0.375)) / size)
      if (shape) for (let i = 0; i < bands; i++) shape[i >> 2] += voice[i] ** 2
    }
    if (shape && timbres) {
      const max = Math.max(...shape)
      if (max > 0) {
        let mean = 0
        for (let b = 0; b < vocalBands; b++) {
          shape[b] = Math.log1p((1000 * shape[b]) / max)
          mean += shape[b] / vocalBands
        }
        for (let b = 0; b < vocalBands; b++) shape[b] -= mean
      }
      timbres.push(shape)
    }
    return peak
  }
}

export type VocalAnalysis = ReturnType<typeof createVocalAnalysis>
