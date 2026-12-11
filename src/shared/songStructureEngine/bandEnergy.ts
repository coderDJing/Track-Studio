import { butterworth, envelopeSmoother, type FrequencyBands } from './analysisFilters'
import { analysisBlocks, type BeatClock } from './analysisBlocks'
import { beatWindows } from './beatWindows'
import { squaredEnergy, type MultiplyAdd } from './dspKernels'

function bassEnvelope(signal: Float64Array, rate: number) {
  const bass = butterworth(100, rate, 2)[0]
  const smooth = envelopeSmoother(5, rate, true)
  return signal.map((input) => smooth(Math.abs(bass.next(input))))
}

export function measureBandEnergy(
  bands: FrequencyBands,
  clock: BeatClock,
  written: number,
  fma: MultiplyAdd
) {
  const coarseRate = bands.rate / 32
  const mediumRate = bands.rate / 8
  const lastFrame = bands.frames - 1
  const coarse = beatWindows(lastFrame, bands.rate, clock.bpm, clock.offsetMs, 32, fma)
  const medium = beatWindows(lastFrame, bands.rate, clock.bpm, clock.offsetMs, 8, fma)
  const coarseSamples = Math.trunc(lastFrame / 32)
  const blocks = analysisBlocks(clock, coarse.positions, coarseSamples, coarseRate, fma)
  const envelope = bassEnvelope(bands.bass.subarray(0, coarseSamples), coarseRate)
  const lowPower = new Array<number>(clock.count * 4).fill(0)
  const midPower = new Array<number>(clock.count * 4).fill(0)
  const quarterPeaks = new Array<number>(clock.count * 4).fill(0)
  const durations = new Array<number>(clock.count * 4)
  const peaks = new Array<number>(clock.count).fill(0)
  const lowQuarter = Math.trunc((15 / clock.bpm) * coarseRate + 0.5)
  const midQuarter = Math.trunc((15 / clock.bpm) * mediumRate + 0.5)
  const lowStep = (60 / clock.bpm) * coarseRate
  const midStep = (60 / clock.bpm) * mediumRate
  const scale = coarseRate > 5512.45 && coarseRate < 5512.55 ? 1 : 4
  for (const block of blocks) {
    for (let i = 0; i < block.count; i++) {
      const beat = block.startBeat + i
      const low = block.positions[i] - 1
      const mid = medium.positions[beat] - 1
      const nextMid =
        i + 1 < block.count ? medium.positions[beat + 1] - 1 : mid + Math.trunc(midStep + 0.5) - 1
      const nextLow =
        i + 2 < block.count ? block.positions[i + 1] - 1 : low + Math.trunc(lowStep + 0.5) - 1
      const peakEnd = i + 1 < block.count ? block.positions[i + 1] - 1 : low + Math.trunc(lowStep)
      const peakWidth = Math.trunc((peakEnd - low) * 0.25 + 0.5)
      for (let q = 0; q < 4; q++) {
        const slot = 4 * beat + q
        const from = low + q * peakWidth
        const to = q === 3 ? peakEnd : from + peakWidth
        durations[slot] = to - from
        if (beat >= written) continue
        lowPower[slot] =
          squaredEnergy(
            bands.subBass,
            block.sampleOffset + low + q * lowQuarter,
            block.sampleOffset + (q === 3 ? nextLow : low + (q + 1) * lowQuarter),
            fma
          ) * scale
        midPower[slot] = squaredEnergy(
          bands.midrange,
          mid + q * midQuarter,
          q === 3 ? nextMid : mid + (q + 1) * midQuarter,
          fma
        )
        if (from + 1 <= block.samples && to <= block.samples) {
          let max = 0
          for (let k = from; k < to; k++) max = Math.max(max, envelope[block.sampleOffset + k])
          quarterPeaks[slot] = max
          peaks[beat] = Math.max(peaks[beat], max)
        }
      }
    }
  }
  return { lowPower, midPower, peaks, quarterPeaks, durations }
}
