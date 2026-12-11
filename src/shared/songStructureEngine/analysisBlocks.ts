import type { BarPosition } from './beatGridInput'
import type { MultiplyAdd } from './dspKernels'

export interface BeatClock {
  bpm: number
  offsetMs: number
  position: BarPosition
  rate: number
  frames: number
  count: number
}

export interface BeatBlock {
  startBeat: number
  count: number
  downbeat: BarPosition
  positions: number[]
  sampleOffset: number
  samples: number
  origin: number
  bars: number
  filteredSamples: number
}

function blockSpan(clock: BeatClock, first: boolean, fma: MultiplyAdd) {
  const pickup = first ? clock.position - 1 : 0
  const offset = first ? clock.offsetMs * 0.001 : 0
  const period = 60 / clock.bpm
  const bars = Math.max(1, Math.trunc(fma(-period, pickup, 35.11 - offset) * (0.25 / period)))
  return { bars, beats: 4 * bars + pickup, pickup, offset }
}

export function regularBeats(clock: BeatClock, bandRate: number) {
  const anchor = Math.trunc(bandRate * clock.offsetMs * 0.001 + 0.5)
  const step = (60 / clock.bpm) * bandRate
  return Array.from({ length: clock.count + 1 }, (_, i) => Math.trunc(i * step + anchor + 1.5))
}

/** Samples and beats committed by the last complete or terminal analysis block. */
export function writtenPrefix(clock: BeatClock, fma: MultiplyAdd) {
  const positions = regularBeats(clock, clock.rate / 8)
  const chunkSize = Math.trunc((clock.rate * 128) / 75)
  const period = 60 / clock.bpm
  let elapsed = 0
  let consumed = 0
  let cursor = 0
  let input = 0
  while (input < clock.frames) {
    const read = Math.min(chunkSize, clock.frames - input)
    input += read
    elapsed += read / clock.rate
    const span = blockSpan(clock, cursor === 0, fma)
    const next = cursor + span.beats
    const ready = next <= clock.count && fma(period, span.beats, span.offset) <= elapsed
    if (!ready) {
      if (input === clock.frames) {
        return {
          beats: clock.count,
          samples: cursor === clock.count ? consumed : Math.floor(input / 8)
        }
      }
      continue
    }
    const boundary = positions[next] - 1
    if (boundary <= consumed || boundary > Math.floor(input / 8)) {
      throw new Error('Beat window exceeds available analysis samples')
    }
    consumed = boundary
    cursor = next
    if (input === clock.frames) break
    elapsed -= fma(span.bars * period, 4, fma(period, span.pickup, span.offset))
  }
  return { beats: cursor, samples: consumed }
}

function rebase(positions: readonly number[], consumed: number) {
  const anchor = positions[consumed]
  const remaining = positions.length - consumed
  // The final buffer retains its previous tail after advancing the valid prefix.
  return positions.map((value, i) =>
    i < remaining ? positions[i + consumed] - anchor + 1 : value - anchor
  )
}

export function analysisBlocks(
  clock: BeatClock,
  initial: number[],
  available: number,
  bandRate: number,
  fma: MultiplyAdd
) {
  const blocks: BeatBlock[] = []
  const beat = (60 / clock.bpm) * bandRate
  let positions = initial
  let sampleOffset = 0
  let startBeat = 0
  while (startBeat < clock.count) {
    const span = blockSpan(clock, startBeat === 0, fma)
    const count = Math.min(span.beats, clock.count - startBeat)
    const final = startBeat + count === clock.count
    const downbeat = (span.pickup + 1) as BarPosition
    const samples = final ? available - sampleOffset : positions[count] - 1
    if (samples <= 0 || sampleOffset + samples > available || count < downbeat) {
      throw new RangeError('Invalid beat block extent')
    }
    const base = Math.trunc(fma(bandRate, span.offset, 0.5)) + 1
    const origin = Math.trunc(fma(beat, span.pickup, base))
    const last = positions[count - 1]
    const extended = last - 1 + Math.trunc(beat)
    const end = extended <= samples ? extended : last
    blocks.push({
      startBeat,
      count,
      downbeat,
      positions: final ? positions : positions.slice(0, count + 1),
      sampleOffset,
      samples,
      origin,
      bars: Math.trunc((count - span.pickup) / 4),
      filteredSamples: end - origin + 1
    })
    startBeat += count
    sampleOffset += samples
    if (!final) positions = rebase(positions, count)
  }
  return blocks
}
