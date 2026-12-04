import { listPositionLocks } from '@shared/mixtapePositionLocks'
import {
  roundSampleSec,
  type ArrangementChanges,
  type OrderClock
} from '@shared/mixtapeSampleClips'
import type { LibraryMatch } from '@shared/mixtapeLibraryMatch'
import type { useMixtape } from '../useMixtape'
import type { TimelineTrackLayout } from './types'
import { reverseArrangementChange } from './arrangementMove'
import type { PreparedMashupTrack } from '@shared/mixtapeMashupTrack'
import { storeMashupClips, type MashupPair, type RecordEdit, type Role } from './mashupPair'
import {
  applyMixtapeGlobalTempoSnapshot,
  mixtapeGlobalTempoSource,
  readMixtapeGlobalTempoSnapshot
} from './mixtapeGlobalTempoState'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import { resolveDynamicSourceBeatSpan } from './trackTimeMapCore'
import { sampleMixtapeGlobalBpmAtSec } from './mixtapeGlobalTempoModel'

type Mix = ReturnType<typeof useMixtape>
type Row = { id: string; start: number; end: number; order: number; positionLockIds?: string[] }

export function planFollowingMashup(rows: Row[], id: string, phraseEnd: number) {
  const ordered = [...rows].sort((a, b) => a.start - b.start || a.order - b.order)
  const index = ordered.findIndex((r) => r.id === id)
  if (index < 0) throw Error('MIXTAPE_SOURCE_CHANGED')
  const current = ordered[index],
    suffix = ordered.slice(index + 1)
  const moving = new Set(suffix.map((r) => r.id))
  // Keep a locked handoff on either side intact. A lock on the selected track's
  // entrance is safe as long as the new mashup starts after that entrance.
  const links = listPositionLocks(rows)
  if (links.some((l) => moving.has(l.first) !== moving.has(l.second))) return null
  const boundary = Math.min(current.end, suffix[0]?.start ?? current.end)
  const preserveUntil = Math.max(phraseEnd, ...ordered.slice(0, index).map((r) => r.end))
  return { moving, boundary, oldEnd: current.end, preserveUntil }
}

// The candidate follows the master tempo as a native track. Budget its beats
// across the untouched prefix, the linear bridge, and the original overlap.
export function followingMashupShift(
  live: OrderClock,
  plan: { boundary: number; oldEnd: number; preserveUntil: number },
  start: number,
  beats: number,
  bpm: number
) {
  const grid = createMixtapeMasterGrid({
    points: live.bpmEnvelope,
    phaseOffsetSec: live.gridPhaseOffsetSec,
    fallbackBpm: bpm
  })
  const { boundary, oldEnd, preserveUntil } = plan
  const remaining =
    beats -
    (grid.mapSecToBeats(preserveUntil) - grid.mapSecToBeats(start)) -
    (grid.mapSecToBeats(oldEnd) - grid.mapSecToBeats(boundary))
  const first = sampleMixtapeGlobalBpmAtSec(live.bpmEnvelope, preserveUntil, bpm)
  const last = sampleMixtapeGlobalBpmAtSec(live.bpmEnvelope, boundary, bpm)
  const minBridge = Math.abs(first - last) > 0.001 ? 0.001 : 0
  return roundSampleSec(
    preserveUntil - boundary + Math.max(minBridge, (120 * remaining) / (first + last))
  )
}

// Preserve the outgoing clock up to the end of the handoff and translate the
// later curve with the material. Between those points the tempo glides.
export function spliceMashupClock(
  live: OrderClock,
  prefix: number,
  boundary: number,
  delta: number,
  duration: number,
  bpm: number
): OrderClock {
  const points = live.bpmEnvelope
  const at = (sec: number) => sampleMixtapeGlobalBpmAtSec(points, sec, bpm)
  const resume = roundSampleSec(boundary + delta)
  const byTime = new Map<number, number>()
  byTime.set(0, at(0))
  for (const p of points) if (p.sec < prefix) byTime.set(p.sec, p.bpm)
  byTime.set(prefix, at(prefix))
  byTime.set(resume, at(boundary))
  for (const p of points)
    if (p.sec > boundary && p.sec + delta <= duration)
      byTime.set(roundSampleSec(p.sec + delta), p.bpm)
  byTime.set(duration, at(duration - delta))
  return {
    ...live,
    bpmEnvelopeDurationSec: duration,
    bpmEnvelope: [...byTime].sort((a, b) => a[0] - b[0]).map(([sec, bpm]) => ({ sec, bpm }))
  }
}

export async function insertFollowingMashup(
  mix: Mix,
  item: TimelineTrackLayout,
  local: number,
  pair: MashupPair,
  match: LibraryMatch,
  role: Role,
  bpm: number,
  labels: string[],
  record: RecordEdit,
  stale: () => boolean
) {
  const project = mix.mixtapePlaylistId.value
  const start = roundSampleSec(item.startSec + local),
    phraseEnd = roundSampleSec(start + pair.mixed.duration)
  const incomingLane = (item.laneIndex + 1) % mix.laneTracks.value.length
  const layout = mix.laneTracks.value.flat()
  const rows = layout.map(({ track, startSec }) => ({
    id: track.id,
    start: startSec,
    end: startSec + mix.resolveTrackDurationSeconds(track),
    order: track.mixOrder,
    positionLockIds: track.positionLockIds
  }))
  const plan = planFollowingMashup(rows, item.track.id, phraseEnd)
  if (!plan) return 'lockedInsert'
  // Also preserve the sound of a locked entrance if the selected phrase lies inside it.
  const protectedJoin = listPositionLocks(rows).some((link) => {
    if (link.first !== item.track.id && link.second !== item.track.id) return false
    const other = rows.find(
      (r) => r.id === (link.first === item.track.id ? link.second : link.first)
    )
    return other && other.start < phraseEnd && other.end > start
  })
  if (protectedJoin) return 'lockedInsert'
  const currentClips = mix.sampleClips.clips.value
  const raw = mix.sampleClips.rawClips.value
  if (
    currentClips.some(
      (c) =>
        c.replacesTrackId === item.track.id &&
        c.startSec + c.sourceEndSec - c.sourceStartSec > start
    )
  )
    return 'occupied'
  const parts = await storeMashupClips(pair, labels, start)
  const localPart = parts[role === 'vocal' ? 1 : 0],
    incoming = parts[role === 'vocal' ? 0 : 1]
  localPart.replacesTrackId = item.track.id
  localPart.laneIndex = item.laneIndex
  incoming.laneIndex = incomingLane
  const speed = match.speed ?? bpm / match.bpm
  const media: PreparedMashupTrack = await window.electron.ipcRenderer.invoke(
    'mixtape:prepare-mashup-track',
    {
      playlistId: project,
      filePath: match.filePath,
      start: match.start,
      gridBpm: bpm / speed
    }
  )
  const incomingId = crypto.randomUUID()
  incoming.replacesTrackId = incomingId
  incoming.trackId = incomingId
  incoming.followOffsetSec = 0
  localPart.trackId = item.track.id
  localPart.followOffsetSec = roundSampleSec(local)
  const persisted: OrderClock = await window.electron.ipcRenderer.invoke(
    'mixtape:project:get-bpm-envelope',
    { playlistId: project }
  )
  if (stale() || mix.sampleClips.rawClips.value !== raw) return 'error'
  const { moving, boundary, preserveUntil } = plan
  const live = readMixtapeGlobalTempoSnapshot()
  const beats = resolveDynamicSourceBeatSpan(media.beatGridMap, media.durationSec)
  if (beats === null) return 'error'
  const delta = followingMashupShift(live, plan, start, beats, bpm)
  const candidateEnd = plan.oldEnd + delta
  const change: ArrangementChanges = {
    mashupTrack: {
      insert: true,
      id: incomingId,
      afterId: item.track.id,
      roster: layout.map((r) => ({ id: r.track.id, order: r.track.mixOrder })),
      media,
      title: match.title,
      artist: match.artist || '',
      key: match.key,
      pitch: match.shift,
      startSec: start,
      lane: incomingLane
    },
    mixOut: {
      id: item.track.id,
      before: item.track.mixOutSec ?? null,
      after: roundSampleSec(local + pair.mixed.duration)
    },
    positions: layout
      .filter((r) => moving.has(r.track.id) && (delta !== 0 || r.track.startSec === undefined))
      .map((r) => ({
        id: r.track.id,
        before: r.startSec,
        after: roundSampleSec(r.startSec + delta),
        ...(r.track.startSec === undefined && { beforeImplicit: true as const })
      })),
    transition: {
      layout: layout.map((r) => ({
        id: r.track.id,
        startSec: r.startSec,
        locks: r.track.positionLockIds ?? [],
        ...(r.track.startSec === undefined && { implicitStart: true as const })
      })),
      automation: []
    },
    samples: []
  }
  let end = Math.max(
    candidateEnd,
    preserveUntil,
    boundary + delta,
    ...rows.filter((r) => moving.has(r.id)).map((r) => r.end + delta)
  )
  for (const c of currentClips) {
    const follows = c.followOffsetSec !== undefined
    const shift = follows
      ? moving.has(c.trackId)
      : c.replacesTrackId
        ? moving.has(c.replacesTrackId)
        : c.startSec >= boundary
    const dest = roundSampleSec(c.startSec + (shift ? delta : 0))
    end = Math.max(end, dest + c.sourceEndSec - c.sourceStartSec)
    if (!follows && shift && delta) {
      const before = raw.find((r) => r.id === c.id)!
      change.samples.push({ id: c.id, before, after: { ...before, startSec: dest } })
    }
  }
  change.samples.push(...parts.map((after) => ({ id: after.id, before: null, after })))
  const source = mixtapeGlobalTempoSource.value
  const next = spliceMashupClock(live, preserveUntil, boundary, delta, roundSampleSec(end), bpm)
  change.orderClock = { before: persisted, after: next }
  const apply = async (batch: ArrangementChanges, undo = false) => {
    if (mix.mixtapePlaylistId.value !== project || mix.outputRunning.value) return false
    mix.handleTransportStop()
    const ok = await mix.sampleClips.apply(batch, () =>
      applyMixtapeGlobalTempoSnapshot({
        playlistId: project,
        snapshot: undo ? live : next,
        source: undo ? source : 'persisted'
      })
    )
    if (ok) {
      mix.clearTimelineLayoutCache()
      mix.updateTimelineWidth(false)
      mix.scheduleTimelineDraw()
      mix.scheduleFullPreRender()
    }
    return ok
  }
  if (!(await apply(change))) return 'error'
  record(
    () => apply(reverseArrangementChange(change), true),
    () => apply(change)
  )
  mix.transitionAudio.seek(start)
  return 'insertedAfter'
}
