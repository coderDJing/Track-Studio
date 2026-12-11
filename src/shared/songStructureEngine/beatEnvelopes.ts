import { butterworth, cascade } from './analysisFilters'
import type { BeatBlock } from './analysisBlocks'

export function percussionEnvelopes(samples: Float64Array, rate: number) {
  const sections = (hz: number, high: boolean) => [
    ...butterworth(hz, rate, 4, high),
    ...butterworth(hz, rate, 4, high)
  ]
  const bass = sections(200, false)
  const snap = sections(110, true)
  const kickSmoother = butterworth(10, rate, 2)[0]
  const snareSmoother = butterworth(10, rate, 2)[0]
  const kick = new Float64Array(samples.length)
  const snare = new Float64Array(samples.length)
  for (let i = 0; i < samples.length; i++) {
    const low = cascade(bass, samples[i])
    kick[i] = kickSmoother.next(Math.abs(low))
    snare[i] = snareSmoother.next(Math.abs(cascade(snap, low)))
  }
  return { kick, snare }
}

function strongest(values: Float64Array) {
  let index = 0
  for (let i = 1; i < values.length; i++) if (values[i] > values[index]) index = i
  return index
}

/** Distance from a bar boundary to a stable trough preceding its dominant transient. */
function attackLead(
  envelope: Float64Array,
  block: BeatBlock,
  period: number,
  includeDecay: boolean
) {
  const bar = Math.trunc(period * 4)
  const bars = block.bars - Number(block.origin + block.bars * bar - 1 > envelope.length)
  if (bars <= 1) return 0
  const read = (index: number) => envelope[index] ?? 0
  const scan = Float64Array.from({ length: (bars - 1) * bar }, (_, i) =>
    read(block.origin + bar - 1 + i)
  )
  let landmark = 0
  let crest = 0
  for (let attempt = 0; attempt < 8; attempt++) {
    const best = strongest(scan)
    const reference = scan[best]
    scan[best] = 0
    const boundary = (Math.trunc((best + 1) / (period * 4)) + 1) * bar
    const index = block.origin + boundary - 2
    const level = read(Math.min(index, envelope.length - 1))
    if (level <= reference * 0.2 || boundary >= scan.length - bar) continue
    const [a, b, c] = [read(index + 1), read(index + 2), read(index + 3)]
    let direction: number
    if (level <= a && a <= b && b <= c) direction = 1
    else if (includeDecay && level > a && a > b && b > c) direction = -1
    else continue
    for (let step = 1; step <= Math.trunc(period * 0.25); step++) {
      const sample = direction * step + index
      if (read(sample + direction) - read(sample) < 0) {
        landmark = boundary + direction * step
        crest = read(sample)
        break
      }
    }
    if (crest <= reference * 0.595662) continue
    let floor = Infinity
    for (let i = index; i <= index + bar; i++) floor = Math.min(floor, read(i))
    let trough: { time: number; value: number } | undefined
    let stable = 0
    for (let step = 1; step <= Math.trunc(period * 1.25); step++) {
      const time = landmark - step
      const sample = block.origin + time - 2
      const value = read(sample)
      if (!trough) {
        if (value <= read(sample - 1) && value < (reference + floor) * 0.5) trough = { time, value }
      } else if (value > trough.value * 1.12) {
        trough = undefined
        stable = 0
      } else if (++stable >= Math.trunc(period * 0.25 * 0.25)) {
        if (trough.value === 0) return 0
        if (crest / trough.value > 2.11)
          return Math.min(block.origin, Math.trunc(boundary - trough.time + 0.5))
        break
      }
    }
  }
  return 0
}

function alignSlopes(values: Float64Array, block: BeatBlock, lead: number) {
  const start = block.origin - lead - 1
  const end = start + block.filteredSamples
  if (start >= 0 && end <= values.length) return values.subarray(start, end)
  if (start < -1 && end - 1 <= values.length) {
    const prefix = -start
    const count = end - 1
    if (count < 0) throw new RangeError('Negative attack window length')
    const padded = new Float64Array(Math.max(values.length, prefix + count))
    padded.set(values)
    padded.fill(0, 0, prefix)
    padded.set(values.subarray(0, count), prefix)
    return padded
  }
  return values
}

function accentMask(
  blocks: readonly BeatBlock[],
  reference: Float64Array,
  signal: Float64Array,
  period: number,
  isKick: boolean
) {
  const final = blocks[blocks.length - 1]
  const pickup = blocks[0].downbeat - 1
  const mask = new Uint8Array(Math.trunc((final.startBeat + final.count - pickup) / 4) * 16)
  const quarter = period * 0.25
  const width = Math.trunc(quarter)
  let previousLead = 0
  let historicalPeak = 0.0001
  for (const block of blocks) {
    const base = block.sampleOffset
    const available = signal.subarray(base, base + block.samples)
    const bars =
      block.bars - Number(Math.trunc(period * 4) * block.bars + block.origin - 1 > available.length)
    const destEnd = Math.trunc((block.startBeat + block.count - pickup) / 4) * 16
    if (bars <= 0) {
      if (destEnd > 0) mask[destEnd - 1] = 0
      continue
    }
    const measured = attackLead(
      reference.subarray(base, base + block.samples),
      block,
      period,
      isKick
    )
    const slopes = available.map((value, i) => value - (signal[base + i - 1] ?? 0))
    const aligned = alignSlopes(slopes, block, block.startBeat === 0 ? measured : previousLead)
    previousLead = measured
    for (let bar = 0; bar < bars; bar++) {
      const peaks = new Float64Array(16)
      let valid = true
      for (let slot = 0; slot < 16; slot++) {
        const position = block.positions[block.downbeat - 1 + bar * 4 + Math.trunc(slot / 4)]
        const advance = (slot % 4) * quarter
        const start = Math.trunc(
          (isKick ? advance + position - block.origin : position - block.origin + advance) + 0.5
        )
        if (start < 0 || start + width > aligned.length) {
          valid = false
          break
        }
        for (let j = start; j < start + width; j++)
          if (aligned[j] > peaks[slot]) peaks[slot] = aligned[j]
      }
      if (!valid) break
      const peak = Math.max(...peaks)
      const threshold = Math.max(0.0001, peak * (isKick ? 0.596 : 0.5), historicalPeak * 0.178)
      for (let i = 0; i < (isKick ? 6 : 12); i++) {
        const slot = strongest(peaks)
        if (peaks[slot] <= threshold) break
        mask[destEnd + (bar - bars) * 16 + slot] = 1
        peaks[slot] = 0
      }
      historicalPeak = Math.max(historicalPeak, peak)
    }
  }
  return mask
}

export function percussionMasks(
  blocks: readonly BeatBlock[],
  signals: ReturnType<typeof percussionEnvelopes>,
  bpm: number,
  rate: number
) {
  const period = (60 / bpm) * rate
  return {
    kick: accentMask(blocks, signals.kick, signals.kick, period, true),
    snare: accentMask(blocks, signals.kick, signals.snare, period, false)
  }
}
