import { danceRoles } from './danceRoles'
import { presenceBuild } from './bassDynamics'
import { rhythmicBuilds, type PercussionBuild } from './drumBuilds'
import type { SectionBoundaries } from './boundaries'
import { sumBands } from './dspKernels'
import { fillDetector, fillSuppression } from './transitionFills'
import { removeFill } from './sectionRoles'
import type { TrackFeatures } from './trackFeatures'

function strongPulse(start: number, end: number, terminal: boolean, f: TrackFeatures) {
  const { peaks, quarterPeaks } = f.energy
  if (end <= start || end <= 1 || start > peaks.length) return 0
  if (sumBands(peaks, start - 1, Math.min(end - 1, peaks.length)) / (end - start) < 0.22) return 0
  let length = (end - start) * 4 - 1
  if (!terminal && length > 48) length -= 32
  const count = Math.floor(length / 4)
  if (count < 1) return 0
  const alignment = Array<number>(count).fill(0),
    heights = alignment.slice()
  let previous = 0
  for (let i = 1; i < count; i++) {
    const base = (start - 1 + i) * 4
    let top = 1
    const sample = (k: number) => quarterPeaks[base + k - 1] ?? 0
    for (let k = 2; k <= 4; k++) if (sample(k) > sample(top)) top = k
    heights[i] = sample(top)
    const delta = Math.abs(top - previous)
    alignment[i] = !delta
      ? 1
      : delta === 2
        ? 0
        : delta === 1 || delta === 3
          ? sample(previous) / (heights[i] || 0.003)
          : 0
    previous = top
  }
  if (sumBands(alignment) / count > 0.8) return 1
  const ratios: number[] = []
  for (let i = 2; i < count - 4; i++) {
    const a = heights[i] || 0.003,
      b = heights[i - 1] || 0.003
    ratios.push(Math.max(a, b) / Math.min(a, b))
  }
  return Number(ratios.length > 0 && sumBands(ratios) / ratios.length < 1.12)
}

export function danceSections(
  f: TrackFeatures,
  b: SectionBoundaries,
  starts: number[],
  end: number,
  tone: number[],
  bass: number[]
) {
  const roles = danceRoles(starts, tone, bass)
  const fills = roles.map(() => 0),
    muted = roles.map(() => false)
  const last = roles.length - 1
  if (!last) {
    roles[0] += strongPulse(starts[0], end, true, f)
    return { roles, fills, muted, transitions: new Array<PercussionBuild | undefined>(1) }
  }
  const fill = fillDetector(starts[0], f, b)
  for (let i = 0; i < last; i++)
    if (roles[i] === 10) {
      const beat = fill(starts[0], starts[1], false, starts[i + 1])
      if (beat) {
        roles[0] = 110
        fills[0] = beat
      }
    }
  for (let i = 0; i < last; i++)
    if (roles[i] === 10 || roles[i] === 110)
      roles[i] += strongPulse(starts[i], starts[i + 1], i + 1 === last, f)
  const marked = roles.slice(),
    strengths = roles.map(() => 0)
  for (let i = 0; i < last; i++)
    if (roles[i] === 30 || roles[i] === 50) {
      const swell = presenceBuild(
        starts[i],
        starts[i + 1],
        bass[i],
        f.timbre.presenceLevel,
        f.timbre.bassLevel
      )
      if (swell.accepted) marked[i] = 31
      strengths[i] = swell.strength
    }
  const { patterns, transitions } = rhythmicBuilds(starts, marked, f.masks.snare)
  for (let i = 0; i < last;) {
    if (patterns[i] !== 31) {
      i++
      continue
    }
    const start = i
    let top = i++
    while (i <= last && patterns[i] === 31) {
      if (strengths[i] > strengths[top]) top = i
      i++
    }
    for (let j = start; j < i; j++) if (j !== top) patterns[j] = roles[j]
  }
  for (let i = 1; i < last; i++) {
    const up = patterns[i] >= 30 && patterns[i] <= 33
    if (!up && patterns[i] !== 40) continue
    const beat = fill(starts[i], starts[i + 1], up)
    if (beat) {
      patterns[i] += up ? 300 : 400
      fills[i] = beat
    }
    if (!up) patterns[i] += strongPulse(starts[i], starts[i + 1], i + 1 === last, f)
  }
  patterns[last] = 60 + strongPulse(starts[last], end, true, f)
  const suppress = fillSuppression(f)
  for (let i = 0; i < last; i++) {
    const result = suppress(fills[i], starts[i + 1])
    if (result === 'remove') {
      patterns[i] = removeFill(patterns[i])
      fills[i] = 0
    } else if (result === 'mute') muted[i] = true
  }
  return { roles: patterns, fills, muted, transitions }
}
