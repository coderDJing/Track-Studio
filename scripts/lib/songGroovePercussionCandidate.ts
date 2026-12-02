import { buildGroovePcenSpectrum } from '../../src/main/workers/songEnergyWeakKickGroove'
export { buildGroovePcenSpectrum } from '../../src/main/workers/songEnergyWeakKickGroove'
import { MEL_BAND_COUNT, type buildSongEnergyMelFrames } from '../../src/main/workers/songEnergyMel'
import {
  buildSongGrooveBeats,
  measureSongGroovePattern,
  type RhythmBeat
} from '../../src/main/workers/songEnergyGroove'

type Mel = ReturnType<typeof buildSongEnergyMelFrames>
export type PercussionScores = { pcen: number; hpss: number; pcenLow: number; pcenUpper: number }

function reflectedMedian(frames: Float32Array, length: number, stride: number, width: number) {
  const output = new Float32Array(frames.length)
  const sorted = new Float32Array(width)
  const half = Math.floor(width / 2)
  const reflect = (i: number) => {
    const period = 2 * length
    const index = ((i % period) + period) % period
    return index < length ? index : period - index - 1
  }
  for (let block = 0; block < frames.length; block += length * stride) {
    for (let lane = 0; lane < stride; lane++) {
      const origin = block + lane
      for (let k = 0; k < width; k++) sorted[k] = frames[origin + reflect(k - half) * stride]
      sorted.sort()
      for (let i = 0; i < length; i++) {
        output[origin + i * stride] = sorted[half]
        if (i + 1 === length) break
        const leaving = frames[origin + reflect(i - half) * stride]
        const entering = frames[origin + reflect(i + half + 1) * stride]
        if (leaving === entering) continue
        let k = sorted.indexOf(leaving)
        if (k < 0) throw new Error('Missing value in percussion median window')
        while (k + 1 < width && sorted[k + 1] < entering) {
          sorted[k] = sorted[k + 1]
          k++
        }
        while (k > 0 && sorted[k - 1] > entering) {
          sorted[k] = sorted[k - 1]
          k--
        }
        sorted[k] = entering
      }
    }
  }
  return output
}

// Offline adaptations of librosa PCEN and median-filter HPSS on the worker's 96-band mel grid.
// https://librosa.org/doc/0.11.0/_modules/librosa/core/spectrum.html
// https://librosa.org/doc/0.11.0/_modules/librosa/decompose.html
export function buildGroovePercussionSpectra(mel: Mel) {
  const pcen = buildGroovePcenSpectrum(mel)
  const { frames, frameCount } = mel
  const harmonic = reflectedMedian(frames, frameCount, MEL_BAND_COUNT, 31)
  const percussive = reflectedMedian(frames, MEL_BAND_COUNT, 1, 9)
  const hpss = new Float32Array(frames.length)
  for (let i = 0; i < frames.length; i++) {
    const power = Math.expm1(frames[i] * Math.LN10)
    const harmonicPower = Math.expm1(harmonic[i] * Math.LN10)
    const percussivePower = Math.expm1(percussive[i] * Math.LN10)
    const total = harmonicPower + percussivePower
    const mask = total > 0 ? percussivePower / total : 0.5
    hpss[i] = Math.log1p(power * mask ** 2) / Math.LN10
  }
  return { pcen, hpss: { frames: hpss, frameCount } }
}

export const prepareGroovePercussionComparison = (
  mel: Mel,
  alignedTimes: readonly number[],
  original: readonly RhythmBeat[]
) => {
  const spectra = buildGroovePercussionSpectra(mel)
  const pcen = [...buildSongGrooveBeats(spectra.pcen, alignedTimes).values()]
  const hpss = [...buildSongGrooveBeats(spectra.hpss, alignedTimes).values()]
  const score = (beats: RhythmBeat[]) => {
    const pattern = measureSongGroovePattern(beats)
    if (!pattern) throw new Error('Invalid percussion comparison window')
    return pattern.regularity * 100
  }
  return (indices: readonly number[]): PercussionScores => {
    const pcenWindow = indices.map((i) => pcen[i])
    return {
      pcen: score(pcenWindow),
      hpss: score(indices.map((i) => hpss[i])),
      pcenLow: score(indices.map((i) => [...pcen[i].slice(0, 4), ...original[i].slice(4)])),
      pcenUpper: score(indices.map((i) => [...original[i].slice(0, 4), ...pcen[i].slice(4)]))
    }
  }
}
