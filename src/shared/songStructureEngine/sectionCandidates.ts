import type { BoundaryEvidence } from './boundaryEvidence'

const phraseSteps = [32, 64, 16, 96, 48, 80, 128, 112, 144, 160, 176]

function windowScore(e: BoundaryEvidence, length: number) {
  const peaks = e.peaks.slice(),
    density = e.density.slice()
  const bars = [e.bass.slice(), e.presence.slice(), e.amplitude.slice()]
  const change = (pos: number) =>
    pos >= 1 && pos <= length ? (e.attack[e.offset + pos - 2] ?? 0) : 0
  const regularize = (values: number[], i: number) => {
    if (values[i] === 0) values[i] = 0.003
  }
  const ratio = (values: number[], i: number) => (values[i] ?? 0) / (values[i - 1] || 0.003)
  const symmetric = (r: number) => (r >= 1 ? r : 1 / r)
  return (pos: number, weight: number) => {
    const bar = Math.round(pos * 0.25)
    for (let i = pos - 3; i < pos; i++) regularize(peaks, i)
    for (const band of bars) {
      regularize(band, bar - 1)
      regularize(band, bar)
    }
    regularize(density, pos - 2)
    regularize(density, pos - 1)
    const peakPosition = change(pos) === 0 && change(pos - 1) !== 0 ? pos - 1 : pos
    const selected = change(peakPosition)
    let accent = ratio(peaks, peakPosition - 1)
    if (selected === 0.4 || selected === 0.8) accent *= 0.7
    accent = symmetric(accent)
    if (change(pos - 4) + change(pos - 3) + change(pos - 2) + change(pos - 1) === 3) accent *= 1.2
    return (
      (accent +
        symmetric(ratio(bars[0], bar)) +
        symmetric(ratio(bars[1], bar)) +
        symmetric(ratio(density, pos - 1)) +
        symmetric(ratio(bars[2], bar))) *
      weight
    )
  }
}

function buildSequence(anchors: number[], e: BoundaryEvidence) {
  const span =
    4 *
    Math.min(
      e.bassEdges.length,
      e.presenceEdges.length,
      e.percussion.length,
      Math.round(e.attack.length / 4),
      Math.round(e.density.length / 4)
    )
  const starts = anchors.map((p) => p + 1 - e.offset)
  starts.push(span)
  const score = windowScore(e, span)
  function active(p: number) {
    const i = Math.floor((p - 1) / 4),
      k = e.offset + p - 2
    return (
      e.attack[k] === 1 ||
      e.attack[k - 1] === 1 ||
      e.bassEdges[i] === 1 ||
      e.presenceEdges[i] === 1 ||
      e.percussion[i] === 1
    )
  }
  const result: number[] = []
  let trial = 1
  for (let pair = 0; pair < anchors.length; pair++) {
    let base = starts[pair]
    const end = starts[pair + 1]
    result.push(base)
    for (let i = 0; i < phraseSteps.length && trial < end - 4;) {
      trial = base + phraseSteps[i]
      if (trial >= end) break
      if (trial < 2 || !active(trial)) {
        i++
        continue
      }
      if (i < 2) {
        const alternative = trial - 16
        if (alternative >= 6 && active(alternative)) {
          const weight =
            i === 1
              ? 1.02
              : (e.attack.length + 1 - e.offset) * 0.5 < e.offset - 1 + trial
                ? 1.23
                : 1.25
          if (score(alternative, 1) > score(trial, weight)) trial = alternative
        }
      }
      result.push(trial)
      base = trial
      i = 0
    }
  }
  return result.map((p) => p + e.offset - 1)
}

export function sectionCandidates(anchors: number[], e: BoundaryEvidence) {
  const extent = e.amplitude.length * 4
  const selected = buildSequence(anchors, e).filter((beat, i) => {
    if (beat <= 0 || beat > extent) return false
    if (!i) return true
    if (beat > extent - 16) return false
    if (beat < 2) return true
    const left = Math.floor((beat - 2) / 4),
      right = Math.floor((beat - 1) / 4)
    const a = e.amplitude[left],
      b = e.amplitude[right]
    if (a <= 0.32 && b <= 0.32) return false
    return !(
      a >= 0.32 &&
      a < 0.56 &&
      b >= 0.32 &&
      b < 0.56 &&
      e.bass[left] <= 300 &&
      e.bass[right] <= 300
    )
  })
  return selected.length ? selected : [0]
}
