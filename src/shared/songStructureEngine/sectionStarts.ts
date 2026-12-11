import type { TrackFeatures } from './trackFeatures'
import type { SectionBoundaries } from './boundaries'
import { sumBands, type MultiplyAdd } from './dspKernels'

function audibleStart(f: TrackFeatures, fma: MultiplyAdd) {
  const rate = f.clock.rate / 8
  const start = Math.trunc(fma(f.clock.offsetMs * 0.001, rate, 0.5))
  const span = Math.trunc(fma(rate, 60 / f.clock.bpm, 0.5))
  const length = Math.min(f.midrange.length, Math.trunc(30 * rate))
  let hit = 0
  for (let i = start; i < Math.min(start + length - 1, length); i++) {
    if (Math.abs(f.midrange[i]) > 0.0005) {
      hit = i - start + 1
      break
    }
  }
  return Math.trunc((span ? hit / span : hit * 0.00036281179138321996) + 0.5) + 1
}

function repeatedKickPatterns(input: number[], mask: Uint8Array) {
  const scores: number[] = [],
    flags: boolean[] = [],
    positions: number[] = []
  function matches(start: number, count: number, lag: number) {
    let equal = 0
    for (let i = start; i < start + count; i++) if (mask[i] === mask[i + lag]) equal++
    return equal
  }
  for (let i = 1; i < input.length; i++) {
    const beat = input[i],
      k = beat * 4
    if (mask.length * 0.25 - beat < 32) break
    if (beat - input[i - 1] !== 32 || k < 121 || k + 110 >= mask.length) continue
    positions.push(beat)
    scores.push((matches(k - 121, 40, 128) + matches(k - 57, 40, 128)) * 0.0125)
    flags.push(
      i !== 1 && i + 1 !== input.length && matches(k - 49, 16, 32) < matches(k - 113, 16, 64)
    )
  }
  const mean = sumBands(scores) / scores.length
  const kept = input.slice()
  positions.forEach((beat, i) => {
    if ((i > 0 || !flags[i]) && mean * (i === 0 ? 1 : flags[i] ? 1.06 : 1.02) < scores[i]) {
      for (let j = kept.length - 1; j > 0; j--)
        if (kept[j] === beat && beat - kept[j - 1] === 32) kept.splice(j, 1)
    }
  })
  return kept
}

function accentStarts(f: TrackFeatures, b: SectionBoundaries, first: number) {
  const { position, frames, rate } = f.clock
  const bar = (beat: number) =>
    1 + Math.trunc((beat - position) / 4 + (beat < position ? -0.5 : 0.5))
  const duration = (frames - 1) / rate
  const refined =
    b.candidates.length > (duration / 60) * 2.4 * 1.3
      ? repeatedKickPatterns(b.candidates, f.masks.kick)
      : b.candidates
  const protectedBars = [first, ...refined].map(bar)
  const usable = protectedBars.findIndex(Boolean)
  if (usable < 0) throw new RangeError('No aligned section anchors')
  const accents = protectedBars.slice(usable)
  const { level, change, rise } = b.contrast.profiles[1]
  const align = (beat: number) => {
    let current = bar(beat),
      shifted = false
    for (const other of accents) {
      if (Math.abs(other - current) !== 1) continue
      if (change[current - 1] < 1.5 || level[current - 1] < 0.5) shifted = true
      else if (shifted || other !== current + 1 || rise[current - 1] > 0.5 || rise[other - 1] < 1.8)
        continue
      current = other
    }
    return current
  }
  const extra = new Set(
    [...b.contrast.beats.map(align), ...b.bassBreaks, ...b.brillianceChanges].filter(Boolean)
  )
  for (const bar of accents) extra.delete(bar)
  const merged = accents.concat([...extra]).sort((a, b) => a - b)
  const filtered = merged.slice()
  let removed = 0
  for (let j = 1; j < merged.length - 1; j++) {
    if (!extra.has(merged[j])) continue
    const k = j - removed,
      current = filtered[k],
      left = current - filtered[k - 1],
      right = filtered[k + 1] - current
    if (!k || left % 4 === 0) continue
    const support = rise[current - 1]
    if (
      left >= 4 &&
      left % 4 === 3 &&
      right >= 4 &&
      right % 4 === 1 &&
      support <= 0.83 &&
      support * rise[current] >= 0.9
    )
      filtered[k]++
    else if (left === 1 || right === 1 || support > 0.83 || (right === 2 && left % 4 === 2)) {
      filtered.splice(k, 1)
      removed++
    }
  }
  if (filtered.length && filtered[filtered.length - 1] > level.length - 4) filtered.pop()
  const starts = [
    first,
    ...filtered.map((v) => position + (v - 1) * 4).filter((v) => v > first + 3)
  ]
  const peaks = b.entrance.changes.beats.length ? b.entrance.changes.beats : [0]
  for (const peak of peaks.slice().reverse()) {
    if (peak <= starts[0] || starts.includes(peak)) continue
    let i = starts.length
    while (starts[i - 1] > peak) i--
    starts.splice(i, 0, peak)
  }
  for (const peak of peaks.slice().reverse())
    for (let i = starts.length - 1; i > 0; i--)
      if (starts[i] !== peak && Math.abs(starts[i] - peak) <= 8) starts.splice(i, 1)
  return starts
}

export function sectionStarts(f: TrackFeatures, b: SectionBoundaries, fma: MultiplyAdd) {
  const first = audibleStart(f, fma)
  const limit = Math.min(f.timbre.presenceLevel.length, f.density.length)
  if (b.style.accentDriven) {
    const starts = accentStarts(f, b, first)
    if (b.style.mood === 'mid') {
      if (starts[0] === starts[1]) starts.shift()
      while (starts.length > 1 && starts[starts.length - 1] > limit) starts.pop()
    }
    return starts
  }
  const extra = [
    ...new Set([...b.tonalChanges, ...b.bassBreaks, ...b.spectralReturns, ...b.brillianceChanges])
  ]
    .filter(Boolean)
    .sort((a, b) => a - b)
  const main = b.contrast.beats.map((beat) => (beat - f.clock.position) / 4 + 1)
  const survivors = extra.filter(
    (bar, i) => extra[i + 1] !== bar + 1 && !main.slice(1).some((v) => Math.abs(v - bar) <= 1)
  )
  const last = b.brillianceChanges.length - 4
  const selected = main
    .concat(survivors)
    .sort((a, b) => a - b)
    .filter((bar) => bar <= last)
    .map((bar) => f.clock.position + 4 * (bar - 1))
    .filter((beat) => beat <= limit && beat > first + 3)
  return [first, ...selected]
}
