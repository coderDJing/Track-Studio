import { createVocalAnalysis } from '@shared/mixtapeVocalTimbre'
import { vocalBarSignatures, vocalPhraseRepeats, type VocalRepeat } from './vocalPhraseRepeats'
import { markedPhraseRoles, type VocalPhraseRole } from '@shared/mixtapePhraseRoles'
import type { useMixtape } from '../useMixtape'
import type { Role } from './mashupPair'
import { transitionMusicalClock } from './timelineBeatNavigation'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import type { TimelineTrackLayout } from './types'

export type SourcePhrase = {
  start: number
  end: number
  bars: number
  repeatAt?: number
  vocalRole?: VocalPhraseRole
}
type PhraseCue = { sec: number; vocalRole?: VocalPhraseRole }
const binsPerSecond = 10

// Demand a sustained pause at the cut. A single low peak inside a word is
// common, especially when the vocal is ducked by the kick.
function cleanVocalEdge(
  levels: number[],
  edge: number,
  direction: 1 | -1,
  beat: number,
  gate: number
) {
  const pauseBins = Math.max(2, Math.round(beat * binsPerSecond * 0.4))
  // A reverb tail can stay above the song-wide gate. Use the second-highest
  // nearby level so a single transient cannot turn a held note into a gap.
  const radius = Math.max(2, Math.ceil(beat * binsPerSecond * 0.75))
  let highest = 0,
    second = 0
  for (let i = Math.max(0, edge - radius); i < Math.min(levels.length, edge + radius); i++) {
    const level = levels[i]
    if (level >= highest) {
      second = highest
      highest = level
    } else if (level > second) second = level
  }
  const edgeGate = Math.max(gate, second * 10 ** (-9 / 20))
  let quiet = 0
  for (let i = edge - 1; i >= edge - pauseBins && (levels[i] ?? 0) < edgeGate; i--) quiet++
  for (let i = edge; i < edge + pauseBins && (levels[i] ?? 0) < edgeGate; i++) quiet++
  if (quiet < pauseBins) return false
  // A long stretch of silence cannot supply the other half of a sung phrase.
  const barBins = Math.max(2, Math.round(4 * beat * binsPerSecond))
  const inside = direction > 0 ? edge : edge - 1
  let sung = 0
  for (let n = 0; n < barBins; n++) {
    if ((levels[inside + direction * n] ?? 0) >= edgeGate && ++sung >= 2) return true
  }
  return false
}

// Peaks are measured on the separated source in timeline time, including tempo edits.
export function rankSourcePhrases(
  spans: SourcePhrase[],
  peaks: number[],
  vocals: number[] | undefined,
  cues: PhraseCue[],
  requestedBars: number,
  beatDurationAt: (sec: number) => number,
  repeats?: Map<number, Map<number, VocalRepeat>>
): SourcePhrase[] {
  const ordered = peaks.filter((v) => v > 0.002).sort((a, b) => a - b)
  if (!ordered.length) return []
  const typical = ordered[Math.floor(ordered.length * 0.8)]
  const gate = Math.max(0.003, typical * 0.09)
  const strength = (v: number) => Math.min(1, v / Math.max(typical, 0.006))
  const scored: { span: SourcePhrase; score: number }[] = []
  for (const span of spans) {
    const from = Math.max(0, Math.round(span.start * binsPerSecond))
    const to = Math.min(peaks.length, Math.round(span.end * binsPerSecond))
    if (to <= from) continue
    const startBeat = beatDurationAt(span.start)
    if (
      !vocals &&
      (!cleanVocalEdge(peaks, from, 1, startBeat, gate) ||
        !cleanVocalEdge(peaks, to, -1, beatDurationAt(span.end), gate))
    )
      continue
    let active = 0,
      level = 0,
      bleed = 0
    for (let i = from; i < to; i++) {
      const v = peaks[i]
      if (v > gate) active++
      level += strength(v)
      if (vocals) bleed += Math.min(1, vocals[i] / Math.max(0.01, vocals[i] + v))
    }
    const width = to - from,
      coverage = active / width
    if (coverage < 0.22) continue
    // Every downbeat is tried, including the two bars on either side of a cue.
    // A clean nearby entrance retains part of the cue's preference.
    const nearest = cues.reduce<PhraseCue | undefined>(
      (closest, c) =>
        !closest || Math.abs(c.sec - span.start) < Math.abs(closest.sec - span.start) ? c : closest,
      undefined
    )
    const distance = nearest ? Math.abs(nearest.sec - span.start) : Infinity
    const vocalRole = !vocals && distance <= 8 * startBeat ? nearest?.vocalRole : undefined
    const cue = vocals ? Number(distance < 0.6) : Math.max(0, 1 - distance / (startBeat * 12))
    const score =
      0.46 * coverage +
      (0.27 * level) / width +
      (vocals ? 0.22 * (1 - bleed / width) : 0.22) +
      (vocalRole === 'chorus' ? 0.18 : 0.12) * cue
    const match = repeats?.get(span.bars)?.get(span.start)
    const repeatAt = match?.repeatAt
    // Explicit section labels take precedence; repeats are a cue for unmarked vocals.
    const audioWeight =
      (repeatAt === undefined || vocalRole ? 1 : 1.28) *
      (1 - (vocalRole ? 0.12 : 0.45) * (match?.loop ?? 0))
    scored.push({
      span: {
        ...span,
        ...(vocalRole && { vocalRole }),
        ...(repeatAt !== undefined && { repeatAt })
      },
      score: score * audioWeight * (span.bars === requestedBars ? 1 : 0.85)
    })
  }
  const top: SourcePhrase[] = []
  scored.sort(
    (a, b) => b.score - a.score || b.span.bars - a.span.bars || a.span.start - b.span.start
  )
  for (const { span, score } of scored) {
    if (score < scored[0].score * 0.72) break
    if (
      top.every(
        (other) =>
          Math.min(span.end, other.end) - Math.max(span.start, other.start) <=
          Math.min(span.end - span.start, other.end - other.start) / 4
      )
    )
      top.push(span)
    if (top.length === (vocals ? 4 : 6)) break
  }
  return top
}

export function createMashupSourcePhrases(
  mix: ReturnType<typeof useMixtape>,
  item: TimelineTrackLayout,
  duration: number,
  downbeats: number[]
) {
  const clock = transitionMusicalClock(item, mix.resolveTrackSourceDurationSeconds)
  const windows = new Map(
    [8, 16, 32].map((n) => [
      n,
      downbeats
        .map((sec) => ({
          bars: n,
          start: sec - item.startSec,
          end: clock.timeAt(clock.beatAt(sec) + n * 4) - item.startSec
        }))
        .filter(
          (span) =>
            span.end > span.start && span.end <= duration + 0.00001 && span.end - span.start <= 180
        )
    ])
  )
  const { timeMap } = buildTrackRuntimeTempoSnapshot({
    track: item.track,
    durationSec: duration,
    sourceDurationSec: mix.resolveTrackSourceDurationSeconds(item.track)
  })
  type Kind = 'vocal' | 'instrumental'
  const profiles = new Map<Kind, number[]>()
  let signatures: ReturnType<typeof vocalBarSignatures> | undefined
  const repeats = new Map<number, Map<number, VocalRepeat>>()
  async function profile(kind: Kind, stale: () => boolean, progress: (fraction: number) => void) {
    const cached = profiles.get(kind)
    if (cached) return cached
    const levels: number[] = []
    const spectra: Float32Array[] = []
    const read = kind === 'vocal' ? createVocalAnalysis(spectra) : undefined
    for (let start = 0; start < duration; start += 24) {
      if (stale()) return []
      const end = Math.min(start + 24, duration)
      const bins = Math.ceil((end - start) * binsPerSecond)
      if (end - start < 0.05) break
      const peaks = await mix.loadSampleWaveform(
        {
          id: 'mashup-source-analysis',
          trackId: item.track.id,
          ...(item.track.studioCuts?.length && {
            sourceCuts: item.track.studioCuts.map((c) => ({ ...c }))
          }),
          kind,
          startSec: 0,
          sourceStartSec: start,
          sourceEndSec: end,
          gainDb: 0
        },
        bins,
        stale,
        read
      )
      if (stale()) return []
      if (peaks.length !== bins) throw Error('Missing source stem waveform')
      levels.push(...peaks)
      progress(end / duration)
    }
    if (read) {
      if (spectra.length !== levels.length) throw Error('Missing vocal spectrum')
      const grid = downbeats.flatMap((sec) => {
        const beat = clock.beatAt(sec),
          end = clock.timeAt(beat + 4) - item.startSec
        if (end > duration + 0.00001) return []
        const times = Array.from(
          { length: 16 },
          (_, k) => clock.timeAt(beat + (k + 0.5) / 4) - item.startSec
        )
        const original = times.map((t) => timeMap.mapLocalToSource(t))
        return [
          {
            start: sec - item.startSec,
            end,
            sourceMin: Math.min(...original),
            sourceMax: Math.max(...original),
            bins: times.map((t) => Math.floor(t * binsPerSecond))
          }
        ]
      })
      signatures = vocalBarSignatures(grid, levels, spectra)
    }
    profiles.set(kind, levels)
    return levels
  }
  return {
    lengths: [...windows].filter(([, spans]) => spans.length).map(([bars]) => bars),
    async choices(
      bars: number,
      target: Role,
      stale: () => boolean,
      progress: (percent: number) => void
    ) {
      const spans = windows.get(bars)
      if (!spans?.length) return []
      const backing = target === 'vocal'
      const vocals = await profile('vocal', stale, (f) =>
        progress(Math.round(f * (backing ? 50 : 100)))
      )
      if (stale()) return []
      const peaks = backing
        ? await profile('instrumental', stale, (f) => progress(50 + Math.round(f * 50)))
        : vocals
      if (stale()) return []
      const cues = (item.track.hotCues ?? []).flatMap((c) => {
        const text = [c.label, c.comment].join(' ')
        const role = markedPhraseRoles(text)
        const usable = backing
          ? role.backing || /\binst|伴奏/i.test(text)
          : role.vocal || /vocal|人声/i.test(text)
        return usable ? [{ sec: timeMap.mapSourceToLocal(c.sec), vocalRole: role.vocal }] : []
      })
      const candidates =
        !backing && bars >= 16 ? [...spans, ...(windows.get(bars / 2) ?? [])] : spans
      if (!backing && signatures) {
        for (const length of new Set(candidates.map((s) => s.bars))) {
          if (repeats.has(length)) continue
          const result = await vocalPhraseRepeats(signatures, length, stale)
          if (stale()) return []
          repeats.set(length, result)
        }
      }
      return rankSourcePhrases(
        candidates,
        peaks,
        backing ? vocals : undefined,
        cues,
        bars,
        (sec) => {
          const time = item.startSec + sec
          return clock.timeAt(clock.beatAt(time) + 1) - time
        },
        backing ? undefined : repeats
      )
    }
  }
}
export type MashupSourcePhrases = ReturnType<typeof createMashupSourcePhrases>
