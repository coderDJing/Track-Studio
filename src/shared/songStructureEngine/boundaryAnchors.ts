import { scanBassEntries, type BoundaryEvidence } from './boundaryEvidence'

interface Anchor {
  aligned: number
  raw: number
  margin: number
}

function expand(bars: number[]) {
  return Array.from({ length: bars.length * 4 }, (_, i) => bars[Math.floor(i / 4)])
}

function bandRatio(lane: number[], right: number, floor = 0.003, clampRight = false) {
  if (right < 1 || right >= lane.length) return 1
  if (!lane[right - 1]) lane[right - 1] = floor
  if (clampRight && !lane[right]) lane[right] = floor
  return lane[right] / lane[right - 1]
}

/** A broad energy drop followed within three bars by a rebound. */
function rebound(entries: number[], e: BoundaryEvidence): Anchor | undefined {
  const bass = expand(e.bass),
    presence = expand(e.presence),
    amplitude = expand(e.amplitude)
  let margin = 0
  for (const beat of entries.slice(1, -1)) {
    const k = beat - e.offset
    const low = bandRatio(bass, k),
      high = bandRatio(presence, k),
      mid = bandRatio(amplitude, k)
    if (low >= 0.35 || high >= 0.65 || mid >= 0.8) continue
    if (high < 0.3) margin = 2
    for (let delta = 4; delta <= 12; delta += 4) {
      const b = bandRatio(bass, k + delta),
        h = bandRatio(presence, k + delta),
        m = bandRatio(amplitude, k + delta)
      if (b > 2.7 && h > 1.3 && m > 1.2)
        return { aligned: beat, raw: beat + delta, margin: h < 2.5 ? 0 : margin }
    }
  }
}

function changesTogether(
  bass: number,
  presence: number,
  amplitude: number,
  peak: number,
  tone: number
) {
  return (
    (bass > 20 && presence > 1.4 && amplitude > 1.3) ||
    (peak > 1.2 && bass > 2.5 && presence > 2.5 && amplitude > 1.7 && tone > 3) ||
    (peak > 6.5 && bass > 8.5 && presence < 0.95 && tone > 1) ||
    (presence > 2.7 && amplitude > 2.5 && tone > 1.5) ||
    (peak < 0.1 && bass < 0.1 && presence > 1 && amplitude < 0.8 && tone < 0.8) ||
    (peak > 4 && bass > 2.5 && presence > 1.3 && amplitude < 1 && tone < 1)
  )
}

function isolatedChanges(entries: number[], e: BoundaryEvidence) {
  const peaks = e.peaks.slice(e.offset - 1),
    tone = e.density.slice()
  const bars = Math.min(
    e.bass.length,
    e.amplitude.length,
    e.presence.length,
    Math.round(peaks.length / 4),
    Math.round(tone.length / 4)
  )
  const bass = expand(e.bass.slice(0, bars)),
    presence = expand(e.presence.slice(0, bars))
  const amplitude = expand(e.amplitude.slice(0, bars))
  const origin = entries[0] - e.offset + 1
  const anchors: Anchor[] = []
  for (let i = 0; i < bars - Math.round(origin / 4) - 8; i++) {
    const delta = (i + 1) * 4
    const k = origin + delta - 1
    const changed = changesTogether(
      bandRatio(bass, k),
      bandRatio(presence, k),
      bandRatio(amplitude, k),
      bandRatio(peaks, k),
      bandRatio(tone, k, 0.018, true)
    )
    if (!changed) continue
    const raw = entries[0] + delta
    if (!anchors.length && entries.length > 1 && (entries.includes(raw) || delta % 16 === 0))
      continue
    anchors.push({ raw, aligned: entries[0] + Math.trunc(delta / 16) * 16, margin: 0 })
    if (anchors.length === 2) break
  }
  return anchors
}

function extraAnchors(seed: number, e: BoundaryEvidence) {
  const entries = scanBassEntries(e, seed)
  if (!entries.length) throw new Error('Missing first bass entry')
  const gap = entries.find((beat, i) => (entries[i + 1] ?? e.peaks.length) - beat > 112) ?? 0
  const rise = rebound(entries, e)
  const changes = isolatedChanges(entries, e)
  if (!(gap > 1 || (rise?.aligned ?? 0) > 1 || changes.some((a) => a.aligned > 1))) return [seed]
  const counts = new Map<number, number>()
  const count = (pos: number) => {
    if (!counts.has(pos)) counts.set(pos, scanBassEntries(e, pos).length)
    return counts.get(pos)!
  }
  let choice = gap
  let companion = 0
  if (rise && count(rise.aligned) <= count(rise.raw) + rise.margin) choice = rise.raw
  for (const a of changes) {
    if (!a.aligned || choice === a.raw || count(a.aligned) > count(a.raw)) continue
    if (choice === gap) choice = a.raw
    else {
      companion = a.raw
      break
    }
  }
  if (choice !== gap) return companion ? [seed, choice, companion] : [seed, choice]
  let best = 0,
    score = 0
  if (gap)
    for (let i = 0; i < 4; i++) {
      const pos = gap + 4 * i
      if (pos < 2 || pos < e.offset || pos > e.attack.length) continue
      if (
        pos === 2 ||
        !(e.attack[pos - 2] || e.attack[pos - 1] || e.bassEdges[Math.floor((pos - e.offset) / 4)])
      )
        continue
      const n = count(pos)
      if (n > score) {
        score = n
        best = pos
      }
    }
  return best && best !== gap ? [seed, best] : [seed]
}

export function anchorBeats(seed: number, peaks: number[], e: BoundaryEvidence) {
  const anchors = extraAnchors(seed, e)
  if (!peaks.length) return anchors
  const retained = peaks.slice()
  for (let i = anchors.length - 1; i >= 0; i--) {
    for (let j = retained.length - 1; j >= 0; j--) {
      if (retained[j] === anchors[i]) retained.splice(j, 1)
      else if (Math.abs(retained[j] - anchors[i]) === 4) anchors[i] = 0
    }
  }
  return anchors
    .concat(retained)
    .filter(Boolean)
    .sort((a, b) => a - b)
}
