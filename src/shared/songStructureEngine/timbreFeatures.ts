import { analysisBlocks, regularBeats, type BeatClock } from './analysisBlocks'
import { butterworth, cascade, envelopeSmoother, type FrequencyBands } from './analysisFilters'
import { beatWindows } from './beatWindows'
import type { MultiplyAdd } from './dspKernels'

interface SampleRange {
  from: number
  to: number
}

function consecutive(starts: number[], count: number): SampleRange[] {
  return Array.from({ length: count }, (_, i) => ({ from: starts[i] - 1, to: starts[i + 1] - 1 }))
}

function timedRanges(clock: BeatClock, stride: number) {
  const rate = clock.rate / stride
  const time = (i: number) => clock.offsetMs + (i * 60000) / clock.bpm
  function ranges(count: number) {
    const starts = Array.from({ length: count }, (_, i) =>
      Math.trunc((time(i) * rate) / 1000 + (i === 0 ? 0.5 : 0.99))
    )
    const last = Math.min(clock.frames, Math.floor((time(count) * clock.rate) / 1000))
    starts.push(Math.trunc(last / stride + 0.99))
    if (starts.some((v, i) => i > 0 && v <= starts[i - 1])) return []
    return consecutive(starts, clock.count).map(({ from, to }) => {
      const begin = Math.max(0, from)
      return { from: begin, to: Math.max(begin + 1, to) }
    })
  }
  const all = ranges(clock.count + 1)
  const lastStart = Math.floor((time(clock.count) * clock.rate) / 1000)
  if (
    !all.length &&
    stride === 32 &&
    lastStart >= 0 &&
    lastStart < clock.frames &&
    clock.frames - lastStart < 32
  )
    return ranges(clock.count)
  return all
}

function subBeatTrebleRanges(clock: BeatClock, samples: number) {
  const rate = clock.rate / 2
  const step = (60 / clock.bpm) * rate
  const anchor = Math.trunc((Math.max(0, clock.offsetMs) * rate) / 1000 + 0.5)
  const count = Math.max(0, Math.trunc((clock.frames / 2 - anchor) / step))
  if (!count) return []
  const starts = Array.from({ length: count }, (_, i) => Math.trunc(i * step + anchor + 1.5))
  const last = starts[count - 1] + Math.trunc(step)
  starts.push(last - 1 > samples ? samples : last)
  const width = Math.trunc(Math.trunc(step + 0.5) * 0.125 + 0.5)
  if (!width || starts.some((v, i) => v < 1 || v > samples + 1 || (i > 0 && v <= starts[i - 1])))
    return []
  return Array.from({ length: count * 8 }, (_, index) => {
    const beat = Math.trunc(index / 8),
      part = index % 8
    return {
      from: starts[beat] + (part ? part * width : -1),
      to: part === 7 ? starts[beat + 1] - 1 : starts[beat] + (part + 1) * width
    }
  })
}

function envelope(
  signal: Float64Array,
  rate: number,
  lowHz: number,
  highHz: number,
  smoothing: number,
  flush: boolean
) {
  const order = lowHz && highHz ? 4 : 2
  const filters = [
    ...(lowHz ? butterworth(lowHz, rate, order, true) : []),
    ...(highHz ? butterworth(highHz, rate, order, false) : [])
  ]
  const smooth = envelopeSmoother(smoothing, rate, flush)
  if (flush) return signal.map((sample) => smooth(Math.abs(filters[0].nextNormal(sample))))
  return signal.map((sample) => smooth(Math.abs(cascade(filters, sample))))
}

function reduce(signal: Float64Array, ranges: SampleRange[], count: number, peak = false) {
  return Array.from({ length: count }, (_, i) => {
    const range = ranges[i]
    if (!range) return 0
    let value = 0
    const end = Math.min(signal.length, range.to)
    for (let j = Math.max(0, range.from); j < end; j++) {
      if (peak) value = Math.max(value, signal[j])
      else value += signal[j]
    }
    return value
  })
}

export function measureTimbre(
  bands: FrequencyBands,
  clock: BeatClock,
  written: number,
  fma: MultiplyAdd
) {
  const coarse = bands.rate / 32,
    medium = bands.rate / 8,
    treble = bands.rate / 2
  const lowStarts = regularBeats(clock, coarse)
  const midStarts = regularBeats(clock, medium)
  const lowRanges = consecutive(lowStarts, clock.count)
  const midRanges = consecutive(midStarts, clock.count)
  const size = Math.trunc((clock.frames - 1) / 32)
  if (written) {
    const chunks = analysisBlocks(
      { ...clock, count: written },
      lowStarts.slice(0, written + 1),
      size,
      coarse,
      fma
    )
    for (const block of chunks) {
      const last = lowRanges[block.startBeat + block.count - 1]
      const cap = block.sampleOffset + block.samples
      const generated = last.from + Math.trunc((60 / clock.bpm) * coarse)
      last.to = generated > cap ? cap - 1 : generated
    }
  }
  const bassStrength = reduce(
    envelope(bands.bass, coarse, 0, 150, 5, true),
    lowRanges,
    clock.count
  ).map((x) => 4 * x)
  const bassLevel = reduce(
    envelope(bands.bass, coarse, 0, 500, 5, false),
    timedRanges(clock, 32),
    clock.count
  )
  const presence = envelope(bands.midrange, medium, 500, 0, 5, true)
  const presenceLevel = reduce(presence, midRanges, clock.count)
  const timedPresence = reduce(presence, timedRanges(clock, 8), clock.count)
  const midPeaks = reduce(
    envelope(bands.midrange, medium, 400, 1000, 10, false),
    midRanges,
    clock.count,
    true
  )
  const beats = beatWindows(clock.frames - 1, clock.rate, clock.bpm, clock.offsetMs, 8, fma)
  const amplitude = reduce(
    bands.midrange.map(Math.abs),
    consecutive(beats.positions, clock.count),
    clock.count,
    true
  )
  const highRanges = subBeatTrebleRanges(clock, bands.treble.length)
  const brilliance = reduce(
    envelope(bands.treble, treble, 5000, 7000, 10, false),
    highRanges,
    highRanges.length,
    true
  )
  const tracks = { bassStrength, bassLevel, presenceLevel, timedPresence, midPeaks, amplitude }
  if (written < clock.count) {
    for (const values of Object.values(tracks)) values.fill(0, written)
    brilliance.fill(0, written * 8)
  }
  return { ...tracks, brilliance }
}
