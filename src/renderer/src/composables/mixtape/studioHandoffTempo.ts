import type { MixtapeProjectBpmEnvelopeSnapshot, MixtapeBpmPoint, MixtapeTrack } from './types'
import type { TransitionDirectoryRow } from './transitionDirectory'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import { roundTrackTempoSec } from './trackTempoModel'

export type HandoffTempoMode = 'full' | 'half' | 'custom'
const close = (a: number, b: number) => Math.abs(a - b) < 0.002
const targetBpm = (track: MixtapeTrack) =>
  Number(track.gridBaseBpm || track.originalBpm || track.bpm)
export function handoffTempo(
  row: TransitionDirectoryRow,
  before: MixtapeProjectBpmEnvelopeSnapshot,
  nextBoundary: number,
  sourceDurationOf: (t: MixtapeTrack) => number
) {
  if (row.items.length !== 2 || row.end - row.start < 0.01) return
  const points = before.bpmEnvelope
  const clock = createMixtapeMasterGrid({
    points,
    fallbackBpm: targetBpm(row.items[0].track) || 128
  })
  const start = roundTrackTempoSec(row.start)
  const from = clock.sampleBpmAtSec(start),
    to = targetBpm(row.items[1].track)
  if (!(to > 0) || !Number.isFinite(to)) return
  const same = close(from, to)
  // The held and ramped halves contain equal numbers of beats, even when
  // the endpoint tempos differ. FRKB's master lane interpolates in seconds.
  function anchors(mode: HandoffTempoMode, end: number, fraction = 1 / 3): MixtapeBpmPoint[] {
    const point = (sec: number, bpm: number): MixtapeBpmPoint => ({
      sec: roundTrackTempoSec(sec),
      bpm: Number(bpm.toFixed(4)),
      source: 'manual'
    })
    const out = [point(start, from)]
    if (mode === 'half')
      out.push(point(start + ((end - start) * (from + to)) / (3 * from + to), from))
    if (mode === 'custom') out.push(point(start + (end - start) * fraction, from))
    out.push(point(end, to))
    return out
  }
  const pivot = points.find(
    (p) => p.sec > start + 0.001 && p.sec < row.end - 0.001 && close(p.bpm, from)
  )
  const fraction = pivot ? (pivot.sec - start) / (row.end - start) : undefined
  function matches(mode: HandoffTempoMode) {
    const desired = anchors(mode, row.end, fraction)
    const line = createMixtapeMasterGrid({ points: desired, fallbackBpm: from })
    const times = [...desired, ...points.filter((p) => p.sec > start && p.sec < row.end)].map(
      (p) => p.sec
    )
    return times.every(
      (sec) => Math.abs(line.sampleBpmAtSec(sec) - clock.sampleBpmAtSec(sec)) < 0.015
    )
  }
  function plan(mode: HandoffTempoMode, position?: number) {
    if (position !== undefined && (!Number.isFinite(position) || position <= 0 || position >= 1))
      return
    const prefix = points.filter((p) => p.sec < start - 0.00005)
    if (!prefix.length && start > 0) prefix.push({ sec: 0, bpm: from, source: 'auto' })
    const originalEnd = roundTrackTempoSec(row.end)
    let end = originalEnd
    for (let iteration = 0; iteration < 12; iteration++) {
      if (end - start < 0.01) return
      // A slower ramp can lengthen the overlap. Do not erase automation already written
      // between its old and new exit, or impose a different tempo on the following handoff.
      if (
        points.some(
          (p) => p.source === 'manual' && p.sec > originalEnd + 0.001 && p.sec <= end + 0.00005
        ) ||
        (Number.isFinite(nextBoundary) &&
          close(end, nextBoundary) &&
          !close(to, clock.sampleBpmAtSec(nextBoundary)))
      )
        return
      const suffix = points.filter((p) => p.sec > Math.max(originalEnd, end) + 0.00005)
      // Keep the next transition's starting tempo and all subsequent control points.
      if (
        Number.isFinite(nextBoundary) &&
        nextBoundary > end + 0.00005 &&
        !suffix.some((p) => close(p.sec, nextBoundary))
      ) {
        suffix.push({
          sec: roundTrackTempoSec(nextBoundary),
          bpm: clock.sampleBpmAtSec(nextBoundary),
          source: 'manual'
        })
        suffix.sort((a, b) => a.sec - b.sec)
      }
      // With no later automation a constant tail follows the incoming deck.
      if (
        !Number.isFinite(nextBoundary) &&
        suffix.length === 1 &&
        close(suffix[0].bpm, clock.sampleBpmAtSec(originalEnd)) &&
        suffix[0].source !== 'manual'
      )
        suffix[0] = { ...suffix[0], bpm: to }
      const bpmEnvelope = [...prefix, ...anchors(mode, end, position), ...suffix]
      const snapshot = {
        ...before,
        bpmEnvelope,
        bpmEnvelopeDurationSec: Math.max(before.bpmEnvelopeDurationSec, bpmEnvelope.at(-1)!.sec)
      }
      const audibleEnd = Math.min(
        nextBoundary,
        ...row.items.map(({ track, startSec }) => {
          const duration = buildTrackRuntimeTempoSnapshot({
            track: { ...track, startSec },
            sourceDurationSec: sourceDurationOf(track),
            previewClock: snapshot
          }).durationSec
          return startSec + Math.min(duration, track.mixOutSec ?? Infinity)
        })
      )
      if (Math.abs(audibleEnd - end) < 0.001) return snapshot
      end = roundTrackTempoSec(audibleEnd)
    }
  }
  const mode: HandoffTempoMode | undefined = same
    ? undefined
    : matches('half')
      ? 'half'
      : matches('full')
        ? 'full'
        : pivot && matches('custom')
          ? 'custom'
          : undefined
  return {
    start,
    end: row.end,
    from,
    to,
    same,
    mode,
    pivot: mode === 'custom' ? pivot?.sec : undefined,
    exitBpm: clock.sampleBpmAtSec(row.end),
    plan
  }
}
