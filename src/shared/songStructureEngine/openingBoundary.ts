import { barMeans, bassAttackCue, spectralEntryCue, sustainedBassRises } from './openingCues'
import { bandChangeCue } from './bandChangeCues'
import type { TrackFeatures } from './trackFeatures'

function metricAccent(bar: number) {
  switch (bar) {
    case 0:
      return 0
    case 2:
      return 1.2
    case 3:
      return 1.3
    case 5:
    case 17:
      return 1.8
    case 9:
      return 1.85
    default:
      return bar >= 18 ? 0.44999999999999996 : 1
  }
}

function cueConsensus(cues: number[], bass: ReturnType<typeof bandChangeCue>) {
  const bars = cues.map((v) => (v === 1 ? 0 : v))
  const count = (bar: number) => bars.filter((p) => p === bar).length
  const consensus = bars.slice(0, 2).find((v) => v > 0 && count(v) >= 3)
  const scores = bars.map((v) => Number(v > 0 && count(v) === 2))
  const unique = [...new Set(bars.filter(Boolean))].sort((a, b) => a - b)
  const wide = unique.length >= 2 && unique[1] - unique[0] >= 4
  for (let i = 0; i < 4; i++) {
    if (!bars[i]) continue
    const rank = unique.indexOf(bars[i])
    if (rank === 0) {
      scores[i] += 0.4
      if (wide) scores[i] += 0.3
    } else if (rank === 1) {
      scores[i] += 0.2
      if (wide) scores[i] -= 0.2
    } else scores[i] -= 0.35
  }
  const order = [0, 1, 2, 3].sort((a, b) => bars[b] - bars[a] || a - b)
  for (let i = 0; i < 3; i++) {
    const high = order[i],
      low = order[i + 1]
    if (bars[high] - bars[low] !== 1) continue
    scores[high] += 0.75
    if (low === 0) scores[0] += 0.86
    else if (high === 2 && low === 3) scores[2] += 0.3
  }
  for (let i = 0; i < 4; i++) scores[i] = bars[i] ? scores[i] + metricAccent(bars[i]) : 0
  const index = bars[2] - 1
  if (
    index >= 0 &&
    bass.contrast[index] < 1.3 &&
    Math.abs(bass.levels[index] - bass.levels[index - 1]) < 0.09
  ) {
    bars[2] = 0
    scores[2] = 0
  }
  if (consensus) return { bars, winner: consensus }
  const sorted = [0, 1, 2, 3].sort((a, b) => scores[b] - scores[a] || a - b)
  const winner = sorted[0]
  const ranked = sorted.map((i) => scores[i])
  const second = [...new Set(ranked)][1]
  const stable = scores.filter((v, i) => v === ranked[i]).length
  const favorBass =
    stable === 1 &&
    scores[2] === second &&
    Math.abs(bars[winner] - bars[2]) <= 4 &&
    scores[winner] - scores[2] <= 1.35 &&
    winner !== 0 &&
    (bass.rise[index] > 1.5 || bass.rise[index] < 0.32)
  return { bars, winner: bars[favorBass ? 2 : winner] }
}

function alignOpening(seed: number, choices: number[], peaks: number[], offset: number) {
  const usable = peaks.filter((p) => p > 0 && p < 200)
  if (!usable.length) return seed
  const exact = usable.find((p) => choices.includes(p))
  if (exact !== undefined) return exact
  const phase = (Math.trunc((usable[0] - offset) / 4) + 1) % 4
  let earliest = 0
  for (const p of choices.slice(0, -1)) {
    const group = Math.trunc((p - offset) / 4)
    if ((group + Number(group > 0)) % 4 === phase && (!earliest || p < earliest)) earliest = p
  }
  return earliest || seed
}

export function openingBoundary({ clock, energy, spectra, timbre }: TrackFeatures) {
  const position = clock.position
  const changes = sustainedBassRises(energy.peaks, position)
  const start = position - 1
  const count = Math.floor((clock.count - position + 4) / 4)
  const bassBars = Array.from({ length: count }, (_, i) =>
    i >= count - 2
      ? 0
      : timbre.bassStrength.slice(start + 4 * i, start + 4 * i + 4).reduce((a, b) => a + b, 0)
  )
  const divisor = Math.max(...timbre.midPeaks) || 0.003
  const midBars = barMeans(
    timbre.midPeaks.map((v, i) => (i === clock.count - 1 ? v : v / divisor)),
    position,
    Math.floor((clock.count - start) / 4)
  )
  const common = Math.min(
    Math.floor(energy.peaks.length / 4),
    Math.floor(spectra.peaks.length / 4),
    count,
    midBars.length
  )
  if (common < 8) throw new Error('Insufficient aligned bars for opening analysis')
  function repeated(values: number[], n: number) {
    const rounds = Math.floor((common + 27) / common) + 2
    return Array.from({ length: n * rounds }, (_, i) => values[i % n])
  }
  const short = common < 28
  const bass = bandChangeCue(short ? repeated(bassBars, common) : bassBars, true)
  const mid = bandChangeCue(short ? repeated(midBars, common) : midBars.slice(0, common), false)
  let spectral = spectra.relativePeaks
  if (short) {
    const prefix = repeated(spectra.peaks, 4 * common).slice(0, 112)
    const max = Math.max(...prefix) || 0.003
    spectral = prefix.map((v) => v / max)
  }
  const cues = [
    bassAttackCue(short ? repeated(energy.peaks, 4 * common) : energy.peaks, position),
    spectralEntryCue(spectral),
    bass.chosen,
    mid.chosen
  ]
  const vote = cueConsensus(cues, bass)
  const toBeat = (bar: number) => position + 4 * (bar - 1)
  let seed = vote.winner ? toBeat(vote.winner) : position
  const ordered = vote.bars.map((v) => (v ? toBeat(v) : 0))
  let choices = [...ordered].sort((a, b) => b - a)
  if (short && ordered.some(Boolean)) {
    if (!ordered.some((p) => p > 0 && p <= common)) {
      choices = [position]
      seed = position
    } else
      seed =
        ordered
          .slice()
          .reverse()
          .find((p) => p <= common) ?? position
  }
  return {
    changes,
    cues,
    choices,
    selectedBar: vote.winner,
    bassBars,
    seed: alignOpening(seed, choices, changes.beats, position)
  }
}
