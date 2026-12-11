import { barMeans } from './openingCues'
import { normalizePrefix } from './bandTransitions'
import type { TrackFeatures } from './trackFeatures'
import type { openingBoundary } from './openingBoundary'

function contrastProfile(bars: number[]) {
  const divisor = Math.max(0, ...bars) || 0.003
  const level = bars.map((v, i) => (i + 1 === bars.length ? v : v / divisor))
  const change = Array<number>(bars.length).fill(0),
    rise = change.slice()
  for (let i = 1; i < bars.length - 1; i++) {
    level[i - 1] ||= 0.003
    level[i] ||= 0.003
    rise[i] = level[i] / level[i - 1]
    change[i] = Math.max(rise[i], 1 / rise[i])
  }
  return { level, change, rise }
}
type ContrastProfile = ReturnType<typeof contrastProfile>

function windowPeaks(profile: ContrastProfile, first: number, end: number) {
  const { level, change, rise } = profile
  const interior = Array.from({ length: end - first - 5 }, (_, i) => i + first + 2)
  const baseline = interior.reduce((s, i) => s + change[i], 0) / interior.length || 0.003
  const limit = 1.09 * baseline,
    support = limit * 0.97
  const loudest = interior.reduce((a, b) => (level[b] > level[a] ? b : a))
  const ranked = interior.sort((a, b) => change[b] - change[a] || a - b)
  const peaks = ranked.slice(0, 4).sort((a, b) => b - a),
    candidates = peaks.slice()
  let replacements = 0
  for (let j = 0; j + 1 < peaks.length; j++) {
    const hi = peaks[j],
      lo = peaks[j + 1]
    if (hi - lo !== 1 || replacements + 4 >= ranked.length) continue
    if (rise[hi] > 1.8) {
      candidates[j + 1] = -1
      replacements++
    } else if ((change[lo] ? change[hi] / change[lo] : change[hi] * (1000 / 3)) < 1.7) {
      candidates[j] = -1
      replacements++
    }
  }
  candidates.push(...ranked.slice(4, 4 + replacements))
  const slots = candidates.map((i) => {
    if (i < 0) return 0
    const max = i === loudest
    if (!max && change[i] <= 1.05 * baseline) return 0
    const mean = (level[i - 3] + level[i - 2] + level[i - 1]) / 3 || 0.003
    const contrast = level[i] / mean
    if (!max && contrast <= limit && contrast >= 1 / limit) return 0
    const near = (change[i - 2] + change[i - 1]) * 0.5
    const prior = (change[i - 3] + change[i - 2] + change[i - 1]) / 3
    if (
      (near >= support || prior >= support) &&
      (!max || level[i] / (level[i - 1] || 0.003) <= 1.1)
    )
      return 0
    const right = (change[i + 1] + change[i + 2]) * 0.5 || 0.003
    const far = (change[i + 2] + change[i + 3]) * 0.5 || 0.003
    const bridge = (change[i + 3] + change[i + 1]) * 0.5
    return right < 1.2 ||
      far < 1.2 ||
      change[i] / right > baseline ||
      change[i] / far > baseline ||
      (change[i] > 1.4 && bridge < 1.2)
      ? i + 1
      : 0
  })
  while (slots.at(-1) === 0) slots.pop()
  return slots.filter((v) => !v).length >= 4 ? [] : slots.filter(Boolean)
}

export function contrastBoundaries(
  f: TrackFeatures,
  entrance: ReturnType<typeof openingBoundary>,
  accentDriven: boolean
) {
  const offset = f.clock.position
  const bar = (beat: number) => Math.trunc((beat - offset) * 0.25 + 1.5)
  const count = Math.floor((f.clock.count - offset + 1) / 4)
  const mid = normalizePrefix(f.timbre.midPeaks.slice(0, f.clock.count), f.clock.count - 1)
  const profiles = [
    barMeans(f.energy.peaks, offset, count),
    entrance.bassBars,
    barMeans(mid, offset, count)
  ].map(contrastProfile)
  const anchor = bar(entrance.seed)
  const indices = [...new Set(entrance.choices.map(bar).filter((v) => v !== 0 && v <= count))].sort(
    (a, b) => a - b
  )
  if (indices.length > 1 && indices[0] === anchor - 1) indices.shift()
  const found = new Set(indices)
  const start = Math.max(1, (indices.at(-1) ?? 0) - 2)
  let end = Math.min(count, start + 21)
  const passes = Math.trunc((count - start - 3) / 16) + 1
  for (let pass = 0; pass < passes; pass++) {
    const first = start + 16 * pass
    if (end - first + 1 < 10) break
    for (const p of accentDriven ? [profiles[1]] : profiles)
      for (const ordinal of windowPeaks(p, first, end)) found.add(ordinal)
    if (count - end <= 9) break
    end = Math.min(end + 16, count - 1)
  }
  const merged = [...found].sort((a, b) => a - b).filter((v, i, all) => all[i + 1] !== v + 1)
  if (merged[0] !== 1) merged.unshift(1)
  const scores = merged.map((b) => {
    const i = b - 1
    const base =
      0.9 * (profiles[2].change[i] ?? 0) +
      1.05 * ((profiles[0].change[i] ?? 0) + (profiles[1].change[i] ?? 0))
    return b === 1 ? 0 : b === 2 ? base / 3 : (base + (profiles[1].change[i - 1] ?? 0)) * 0.25
  })
  const kept = merged.slice()
  for (let i = 1; i < merged.length - 1; i++) {
    scores[i] ||= 0.003
    scores[i + 1] ||= 0.003
    if (
      merged[i + 1] - merged[i] > 3 ||
      Math.max(scores[i] / scores[i + 1], scores[i + 1] / scores[i]) < 1.07
    )
      continue
    const weaker = scores[i] < scores[i + 1] ? i : i + 1
    if (scores[weaker] < 1.6 && ![5, 9, anchor].includes(kept[weaker])) kept[weaker] = 0
  }
  return {
    beats: merged.filter((_, i) => !i || kept[i] !== 0).map((b) => offset + 4 * (b - 1)),
    profiles,
    mid
  }
}
