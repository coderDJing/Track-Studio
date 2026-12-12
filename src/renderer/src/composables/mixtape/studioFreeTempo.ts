import { computed, onScopeDispose } from 'vue'
import { type FreeTempoPair } from '@shared/mixtapeArrangement'
import { sampleMixtapeMasterGridBpmAtSec } from './mixtapeMasterGrid'
import { mixtapeGlobalTempoEnvelope, mixtapeFreeTempoPairs } from './mixtapeGlobalTempoState'
import { roundTrackTempoSec as round } from './trackTempoModel'
import type { MixtapeTrack, MixtapeBpmPoint } from './types'

type Points = MixtapeBpmPoint[]
type Clock = { bpmEnvelope: Points; freeTempoPairs?: FreeTempoPair[] }
type Measure = (track: MixtapeTrack, points: Points) => number
type DeckProfile = { points: Points; ranges: { start: number; end: number }[] }
export type Profile = Map<string, DeckProfile>

// The master automation remains editable. Only the two decks' playback maps
// diverge, so restoring sync does not have to reconstruct any manual nodes.
function hold(points: Points, start: number, end: number, bpm: number): Points {
  const resume = round(end + 0.001)
  return [
    ...points.filter((p) => p.sec < start - 0.0001),
    { sec: start, bpm },
    { sec: end, bpm },
    { sec: resume, bpm: sampleMixtapeMasterGridBpmAtSec(points, resume, bpm) },
    ...points.filter((p) => p.sec > resume + 0.0001)
  ]
}
export function buildFreeTempoProfiles(
  tracks: MixtapeTrack[],
  points: Points,
  pairs: FreeTempoPair[],
  duration: Measure
) {
  const result: Profile = new Map()
  if (!pairs.length || points.length < 2) return result
  const order = tracks
    .filter((t) => Number.isFinite(t.startSec))
    .sort((a, b) => a.startSec! - b.startSec! || a.mixOrder - b.mixOrder)
  const positions = new Map(order.map((t, i) => [t.id, i]))
  const links = pairs
    .flatMap((pair) => {
      const left = positions.get(pair.outgoing),
        right = positions.get(pair.incoming)
      return left !== undefined && right !== undefined && left < right ? [{ left, right }] : []
    })
    .sort((a, b) => a.right - b.right || b.left - a.left)
  for (const { left, right: i } of links) {
    appendFreeTempo(result, order[left], order[i], points, duration, order[i + 1]?.startSec)
  }
  return result
}
export function appendFreeTempo(
  result: Profile,
  a: MixtapeTrack,
  b: MixtapeTrack,
  points: Points,
  duration: Measure,
  nextStart = Infinity
) {
  if (result.has(b.id)) return
  const start = round(b.startSec!)
  const original = Number(b.gridBaseBpm || b.originalBpm || b.bpm)
  if (!(original > 0)) return
  const outgoing = result.get(a.id)
  const previous = outgoing?.points ?? points
  const from = sampleMixtapeMasterGridBpmAtSec(previous, start, original)
  const tail = [
    ...previous.filter((p) => p.sec < start - 0.0001),
    { sec: start, bpm: from },
    { sec: start + 1, bpm: from }
  ]
  const head = [
    { sec: 0, bpm: original },
    { sec: start + 1, bpm: original }
  ]
  const exit = round(a.startSec! + Math.min(duration(a, tail), a.mixOutSec ?? Infinity))
  const end = round(
    Math.min(exit, nextStart, start + Math.min(duration(b, head), b.mixOutSec ?? Infinity))
  )
  if (!(end - start >= 0.01)) return
  result.set(a.id, {
    points: exit === end ? tail : hold(previous, start, end, from),
    ranges: [...(outgoing?.ranges ?? []), { start, end }]
  })
  // No source audio precedes this entrance. A constant head avoids a ramp
  // from any earlier project point and keeps the first beat at the clip start.
  result.set(b.id, { points: hold(points, 0, end, original), ranges: [{ start, end }] })
}

// Auditions use spread copies of the planned clips. The symbol follows those copies,
// never gets serialized and does not change the live deck clock.
const auditionTempo = Symbol('auditionTempo')
export function withAuditionTempo(track: MixtapeTrack, profile: DeckProfile | undefined) {
  return { ...track, [auditionTempo]: profile }
}

type Resolver = (track: MixtapeTrack, clock?: Clock) => DeckProfile | undefined
let resolve: Resolver | undefined
export function freeTempoProfile(
  track: MixtapeTrack & { [auditionTempo]?: DeckProfile },
  clock?: Clock
) {
  if (!clock && auditionTempo in track) return track[auditionTempo]
  return resolve?.(track, clock)
}

export function bindFreeTempoTracks(tracks: { value: MixtapeTrack[] }, duration: Measure) {
  const live = computed(() =>
    buildFreeTempoProfiles(
      tracks.value,
      mixtapeGlobalTempoEnvelope.value,
      mixtapeFreeTempoPairs.value,
      duration
    )
  )
  const lookup: Resolver = (track, clock) => {
    const pairs = clock?.freeTempoPairs ?? mixtapeFreeTempoPairs.value
    if (!pairs.length) return
    if (!clock) return live.value.get(track.id)
    if (!pairs.some((p) => p.incoming === track.id || p.outgoing === track.id)) return
    const list = tracks.value.map((t) => (t.id === track.id ? track : t))
    return buildFreeTempoProfiles(list, clock.bpmEnvelope, pairs, duration).get(track.id)
  }
  resolve = lookup
  onScopeDispose(() => {
    if (resolve === lookup) resolve = undefined
  })
}
