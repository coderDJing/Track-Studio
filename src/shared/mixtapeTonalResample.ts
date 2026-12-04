import type { TonalAudio } from './mixtapePhraseHarmony'

const outputRate = 8000
const phases = 64
// A Blackman-windowed low-pass suppresses high-frequency aliases while keeping
// the note-analysis band (up to B6) well inside the passband.
function filterBank(ratio: number, radius: number) {
  const cutoff = 0.45 / Math.max(1, ratio)
  return Array.from({ length: phases }, (_, phase) => {
    const taps = new Float64Array(2 * radius + 1)
    let sum = 0
    for (let j = -radius; j <= radius; j++) {
      const x = j - phase / phases
      const window =
        Math.abs(x) >= radius
          ? 0
          : 0.42 +
            0.5 * Math.cos((Math.PI * x) / radius) +
            0.08 * Math.cos((2 * Math.PI * x) / radius)
      taps[j + radius] =
        window * (x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x))
      sum += taps[j + radius]
    }
    return taps.map((v) => v / sum)
  })
}

export async function resampleTonalAudio(
  audio: TonalAudio,
  stale: () => boolean
): Promise<TonalAudio> {
  if (audio.rate === outputRate) return audio
  const ratio = audio.rate / outputRate,
    radius = Math.ceil(12 * Math.max(1, ratio))
  const bank = filterBank(ratio, radius)
  const samples = new Float32Array(Math.ceil(audio.samples.length / ratio))
  const right =
    audio.right && audio.right !== audio.samples ? new Float32Array(samples.length) : undefined
  let slice = performance.now()
  for (let begin = 0; begin < samples.length; begin += 4096) {
    if (performance.now() - slice > 10) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      slice = performance.now()
    }
    if (stale()) throw Error('MIXTAPE_CANCELLED')
    for (let i = begin; i < Math.min(samples.length, begin + 4096); i++) {
      const phase = Math.round(i * ratio * phases)
      const taps = bank[phase % phases]
      const first = Math.floor(phase / phases) - radius
      const lo = Math.max(-first, 0),
        hi = Math.min(audio.samples.length - first, taps.length)
      let l = 0,
        r = 0
      for (let j = lo; j < hi; j++) l += audio.samples[first + j] * taps[j]
      samples[i] = l
      if (right && audio.right) {
        for (let j = lo; j < hi; j++) r += audio.right[first + j] * taps[j]
        right[i] = r
      }
    }
  }
  return { samples, right, rate: outputRate }
}
