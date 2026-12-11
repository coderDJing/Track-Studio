import type { BeatBlock, BeatClock } from './analysisBlocks'

function smoothRuns(values: number[], width: number) {
  let again: boolean
  do {
    again = false
    for (let start = 1; start + width < values.length; start++) {
      const adjacent = values[start - 1]
      if (values[start + width] !== adjacent) continue
      let isolated = true
      for (let i = start; i < start + width; i++) {
        if (values[i] === adjacent) isolated = false
      }
      if (isolated) {
        values.fill(adjacent, start, start + width)
        again = true
      }
    }
  } while (again)
}

export function percussionChanges(
  source: Float64Array,
  clock: BeatClock,
  blocks: BeatBlock[],
  written: number
) {
  const rate = clock.rate / 2
  const period = (60 / clock.bpm) * rate
  const origin = Math.trunc((clock.offsetMs * rate) / 1000 + 0.5)
  const position = (i: number) => Math.trunc(i * period + origin + 1.5)
  const minSpacing = (13.333333333333332 / clock.bpm) * rate
  const unit = 1 / rate
  const fastAttack = unit * 2000,
    fastRelease = unit * 20
  const slowAttack = unit * 1000,
    slowRelease = unit * 13.333333333333334
  let fast = 0,
    slow = 0,
    lastHit = 0,
    beat = 0
  let block = 1
  let nextReset = block < blocks.length ? position(blocks[block].startBeat) - 1 : Infinity
  let nextBeat = position(1)
  const first = position(0)
  const counts = new Uint8Array(clock.count)
  const extent = source.length - (source.length % 4)
  for (let i = 0; i < extent; i++) {
    if (i === nextReset) {
      lastHit = i
      block++
      nextReset = block < blocks.length ? position(blocks[block].startBeat) - 1 : Infinity
    }
    const level = Math.abs(source[i])
    const a = fast <= level ? fastAttack : fastRelease
    const b = slow <= level ? slowAttack : slowRelease
    fast = a * level + (fast - fast * a)
    slow = b * level + (slow - slow * b)
    const sample = i + 1
    if (fast <= slow || fast <= 0.06 || sample - lastHit <= minSpacing) continue
    lastHit = sample
    if (sample < first) continue
    while (beat + 1 < counts.length && sample >= nextBeat) nextBeat = position(++beat + 1)
    counts[beat]++
  }
  counts.fill(0, written)
  const aligned = counts.subarray(clock.position - 1)
  const bars = new Uint8Array(Math.ceil(aligned.length / 4))
  for (let i = 0; i < aligned.length; i++) bars[Math.floor(i / 4)] += aligned[i]
  const classes = Array.from(bars, (v) => (v < 3 ? 0 : v < 7 ? 4 : v < 12 ? 8 : 16))
  for (const width of [1, 2, 3]) smoothRuns(classes, width)
  return classes.map((v, i) => Number(i > 0 && v !== classes[i - 1]))
}
