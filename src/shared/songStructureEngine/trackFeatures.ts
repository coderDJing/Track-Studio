import { analysisBlocks, writtenPrefix, type BeatClock } from './analysisBlocks'
import { tonalDensity } from './tonalDensity'
import { percussionChanges } from './percussionChanges'
import { splitFrequencyBands } from './analysisFilters'
import { measureBandEnergy } from './bandEnergy'
import { percussionEnvelopes, percussionMasks } from './beatEnvelopes'
import {
  prepareStructureGrid,
  type AnalysisBeatGrid,
  type StructureGridInput
} from './beatGridInput'
import { measureBeatSpectra } from './beatSpectrum'
import { beatWindows, omissionReason } from './beatWindows'
import type { StructureKernels } from './dspKernels'
import { openingProfile } from './energyProfile'
import { hasSlowSparseRhythm } from './rhythmEvents'
import { rhythmicStyle } from './rhythmicStyle'
import { measureTimbre } from './timbreFeatures'

interface AnalysisAudio {
  samples: Int16Array
  rate: number
  channels: number
}

function extract(audio: AnalysisAudio, grid: AnalysisBeatGrid, dsp: StructureKernels) {
  const bands = splitFrequencyBands(audio.samples, audio.rate, dsp)
  const fma = dsp.structureFusedMultiplyAdd
  const rate = audio.rate / 8
  const bpm = grid.tempoHundredths / 100
  const offsetMs = grid.firstBeatMs
  const timeline = beatWindows(bands.frames - 1, audio.rate, bpm, offsetMs, 8, fma)
  const clock: BeatClock = {
    bpm,
    offsetMs,
    position: grid.firstDownbeatPosition,
    rate: audio.rate,
    frames: bands.frames,
    count: timeline.count
  }
  const { beats: written, samples: mediumLength } = writtenPrefix(clock, fma)
  const blocks = analysisBlocks(
    clock,
    timeline.positions,
    Math.trunc((bands.frames - 1) / 8),
    rate,
    fma
  )
  const opening = openingProfile(bands, bpm, offsetMs, dsp)
  const energy = measureBandEnergy(bands, clock, written, fma)
  const masks = percussionMasks(blocks, percussionEnvelopes(bands.midrange, rate), bpm, rate)
  const slow = hasSlowSparseRhythm(
    opening.onsets,
    energy.lowPower,
    blocks[blocks.length - 1].positions,
    clock.count,
    rate,
    bpm,
    fma
  )
  const initialMood = rhythmicStyle(clock, energy, masks, opening.sparseAccent, slow, fma)
  const spectra = measureBeatSpectra(bands.midrange, clock, fma)
  const timbre = measureTimbre(bands, clock, written, fma)
  const density = tonalDensity(bands.midrange.subarray(0, mediumLength), clock, written)
  const percussion = percussionChanges(bands.treble, clock, blocks, written)
  return {
    clock,
    written,
    mediumLength,
    initialMood,
    energy,
    masks,
    spectra,
    timbre,
    grid,
    density,
    percussion,
    spans: blocks.map((b) => b.count),
    midrange: bands.midrange
  }
}

export type TrackFeatures = ReturnType<typeof extract>

export function readTrackFeatures(
  input: StructureGridInput | null,
  decode: () => AnalysisAudio,
  dsp: StructureKernels
) {
  if (!input || (input.kind === 'beats' && !input.beats.length)) {
    return { status: 'omitted', reason: 'empty-grid' } as const
  }
  const audio = decode()
  if (audio.samples.length % 2 || audio.rate <= 0) throw new Error('Invalid analysis audio')
  const frames = audio.samples.length / 2
  const grid = prepareStructureGrid(input, frames / audio.rate)
  const reason = omissionReason(grid, frames, audio.rate, dsp.structureFusedMultiplyAdd)
  if (!grid || reason) return { status: 'omitted', reason: reason ?? 'empty-grid' } as const
  return {
    status: 'measured',
    features: extract(audio, grid, dsp),
    channels: audio.channels
  } as const
}
