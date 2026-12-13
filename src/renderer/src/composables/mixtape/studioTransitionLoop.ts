import { GRID_DOWNBEAT_LINE_ZOOM } from './constants'
import {
  mapLoopedTrackLocalToBaseLocal,
  normalizeMixtapeTrackLoopSegments
} from './mixtapeTrackLoop'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeTrack, MixtapeTrackLoopSegment } from './types'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'

export type TransitionLoopSide = 'outgoing' | 'incoming'

const LOOP_EPSILON = 0.002
const roundSec = (value: number) => Number(value.toFixed(4))

export function findTransitionSideLoop(
  row: TransitionDirectoryRow,
  side: TransitionLoopSide,
  sourceDurationOf: (track: MixtapeTrack) => number
): MixtapeTrackLoopSegment | null {
  if (row.items.length !== 2) return null
  const item = side === 'outgoing' ? row.items[0] : row.items[1]
  const baseTrack: MixtapeTrack = {
    ...item.track,
    loopSegments: undefined,
    loopSegment: undefined
  }
  const baseDuration = buildTrackRuntimeTempoSnapshot({
    track: baseTrack,
    sourceDurationSec: sourceDurationOf(item.track),
    zoom: GRID_DOWNBEAT_LINE_ZOOM
  }).baseDurationSec
  const loops = normalizeMixtapeTrackLoopSegments(
    item.track.loopSegments ?? item.track.loopSegment,
    baseDuration > 0 ? baseDuration : undefined
  )
  if (!loops.length) return null
  const overlapLocalStart = Math.max(0, row.start - item.startSec)
  const overlapLocalEnd = Math.max(overlapLocalStart, row.end - item.startSec)
  const baseStart = mapLoopedTrackLocalToBaseLocal(
    overlapLocalStart,
    baseDuration,
    loops,
    item.track.studioCuts
  )
  const baseEnd = mapLoopedTrackLocalToBaseLocal(
    overlapLocalEnd,
    baseDuration,
    loops,
    item.track.studioCuts
  )
  return loops.find((seg) => seg.startSec < baseEnd + 1 && seg.endSec > baseStart - 1) ?? loops[0]
}

export function planTransitionLoopToggle(input: {
  row: TransitionDirectoryRow
  side: TransitionLoopSide
  bars?: number
  repeatCount?: number
  sourceDurationOf: (track: MixtapeTrack) => number
}): {
  trackId: string
  before: MixtapeTrackLoopSegment[]
  after: MixtapeTrackLoopSegment[]
  added: boolean
} | null {
  const { row, side, bars = 4, repeatCount = 1, sourceDurationOf } = input
  if (row.items.length !== 2 || !(bars > 0)) return null
  const item = side === 'outgoing' ? row.items[0] : row.items[1]
  const track = item.track
  const sourceDurationSec = sourceDurationOf(track)
  if (!(sourceDurationSec > 0)) return null

  const baseTrack: MixtapeTrack = {
    ...track,
    loopSegments: undefined,
    loopSegment: undefined
  }
  const snapshot = buildTrackRuntimeTempoSnapshot({
    track: baseTrack,
    sourceDurationSec,
    zoom: GRID_DOWNBEAT_LINE_ZOOM
  })
  const baseDuration = snapshot.baseDurationSec
  if (!(baseDuration > 0)) return null

  const before = normalizeMixtapeTrackLoopSegments(
    track.loopSegments ?? track.loopSegment,
    baseDuration
  )
  const existing = findTransitionSideLoop(row, side, sourceDurationOf)
  if (existing) {
    const after = before.filter(
      (seg) =>
        Math.abs(seg.startSec - existing.startSec) > LOOP_EPSILON ||
        Math.abs(seg.endSec - existing.endSec) > LOOP_EPSILON
    )
    return { trackId: track.id, before, after, added: false }
  }

  const downbeats = snapshot.visibleGridLines
    .filter((line) => line.level === 'downbeat')
    .map((line) => line.sec)
    .filter((sec) => Number.isFinite(sec) && sec >= 0 && sec <= baseDuration)
    .sort((a, b) => a - b)

  const targetLocal =
    side === 'outgoing'
      ? Math.max(0, Math.min(baseDuration, row.start - item.startSec))
      : Math.max(0, Math.min(baseDuration, row.start - item.startSec))

  let startSec: number
  let endSec: number
  if (downbeats.length > bars) {
    let bestIndex = 0
    let bestDist = Infinity
    const maxStartIndex = downbeats.length - 1 - bars
    for (let i = 0; i <= maxStartIndex; i++) {
      const dist = Math.abs(downbeats[i] - targetLocal)
      if (dist < bestDist) {
        bestDist = dist
        bestIndex = i
      }
    }
    startSec = roundSec(downbeats[bestIndex])
    endSec = roundSec(downbeats[bestIndex + bars])
  } else {
    const bpm = Number(track.originalBpm ?? track.bpm)
    if (!Number.isFinite(bpm) || bpm <= 0) return null
    const spanSec = (bars * 4 * 60) / bpm
    startSec = roundSec(Math.max(0, Math.min(baseDuration - spanSec, targetLocal)))
    endSec = roundSec(Math.min(baseDuration, startSec + spanSec))
  }

  if (!(endSec - startSec >= 0.25)) return null
  const collides = before.some(
    (seg) => startSec < seg.endSec - LOOP_EPSILON && endSec > seg.startSec + LOOP_EPSILON
  )
  if (collides) return null

  const nextSegment: MixtapeTrackLoopSegment = { startSec, endSec, repeatCount }
  const after = normalizeMixtapeTrackLoopSegments([...before, nextSegment], baseDuration)
  return { trackId: track.id, before, after, added: true }
}

export function planTrackQuickLoopAtLocalSec(input: {
  track: MixtapeTrack
  targetLocalSec: number
  bars: number
  repeatCount?: number
  sourceDurationSec: number
}): {
  trackId: string
  before: MixtapeTrackLoopSegment[]
  after: MixtapeTrackLoopSegment[]
} | null {
  const { track, targetLocalSec, bars, repeatCount = 1, sourceDurationSec } = input
  if (!(bars > 0) || !(sourceDurationSec > 0)) return null
  const baseTrack: MixtapeTrack = {
    ...track,
    loopSegments: undefined,
    loopSegment: undefined
  }
  const snapshot = buildTrackRuntimeTempoSnapshot({
    track: baseTrack,
    sourceDurationSec,
    zoom: GRID_DOWNBEAT_LINE_ZOOM
  })
  const baseDuration = snapshot.baseDurationSec
  if (!(baseDuration > 0)) return null
  const before = normalizeMixtapeTrackLoopSegments(
    track.loopSegments ?? track.loopSegment,
    baseDuration
  )
  const clampedLocal = Math.max(0, Math.min(baseDuration, targetLocalSec))
  const downbeats = snapshot.visibleGridLines
    .filter((line) => line.level === 'downbeat')
    .map((line) => line.sec)
    .filter((sec) => Number.isFinite(sec) && sec >= 0 && sec <= baseDuration)
    .sort((a, b) => a - b)

  let startSec: number
  let endSec: number
  if (downbeats.length > bars) {
    let bestIndex = 0
    let bestDist = Infinity
    const maxStartIndex = downbeats.length - 1 - bars
    for (let i = 0; i <= maxStartIndex; i += 1) {
      const dist = Math.abs(downbeats[i] - clampedLocal)
      if (dist < bestDist) {
        bestDist = dist
        bestIndex = i
      }
    }
    startSec = roundSec(downbeats[bestIndex])
    endSec = roundSec(downbeats[bestIndex + bars])
  } else {
    const bpm = Number(track.originalBpm ?? track.bpm)
    if (!Number.isFinite(bpm) || bpm <= 0) return null
    const spanSec = (bars * 4 * 60) / bpm
    startSec = roundSec(Math.max(0, Math.min(baseDuration - spanSec, clampedLocal)))
    endSec = roundSec(Math.min(baseDuration, startSec + spanSec))
  }
  if (!(endSec - startSec >= 0.25)) return null
  const collides = before.some(
    (seg) => startSec < seg.endSec - LOOP_EPSILON && endSec > seg.startSec + LOOP_EPSILON
  )
  if (collides) return null
  const after = normalizeMixtapeTrackLoopSegments(
    [...before, { startSec, endSec, repeatCount }],
    baseDuration
  )
  return { trackId: track.id, before, after }
}

export function createStudioTransitionLoopActions(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>
) {
  const applyTrackLoops = async (
    playlistId: string,
    trackId: string,
    loops: MixtapeTrackLoopSegment[]
  ) => {
    if (mix.mixtapePlaylistId.value !== playlistId || mix.outputRunning.value) return false
    const idx = mix.tracks.value.findIndex((t) => t.id === trackId)
    if (idx < 0) return false
    await window.electron.ipcRenderer.invoke('mixtape:update-track-loops', {
      entries: [
        {
          itemId: trackId,
          loopSegments: loops.map((s) => ({
            startSec: s.startSec,
            endSec: s.endSec,
            repeatCount: s.repeatCount
          }))
        }
      ]
    })
    if (mix.mixtapePlaylistId.value !== playlistId) return false
    const current = mix.tracks.value[idx]
    if (!current) return false
    mix.tracks.value.splice(idx, 1, {
      ...current,
      ...(loops.length
        ? { loopSegments: loops, loopSegment: loops[0] }
        : { loopSegments: undefined, loopSegment: undefined })
    })
    mix.clearTimelineLayoutCache()
    mix.updateTimelineWidth(false)
    mix.scheduleTimelineDraw()
    mix.scheduleFullPreRender()
    if (mix.transportPlaying.value || mix.transportDecoding.value) {
      void mix.startTransportFrom(mix.playheadSec.value)
    }
    return true
  }

  async function toggle(row: TransitionDirectoryRow, side: TransitionLoopSide, bars = 4) {
    if (mix.outputRunning.value || ui.projectGainBusy.value) return false
    const playlistId = mix.mixtapePlaylistId.value
    if (!playlistId) return false
    const plan = planTransitionLoopToggle({
      row,
      side,
      bars,
      sourceDurationOf: mix.resolveTrackSourceDurationSeconds
    })
    if (!plan) return false
    ui.projectGainBusy.value = true
    try {
      if (!(await applyTrackLoops(playlistId, plan.trackId, plan.after))) return false
      ui.envelopeEditor.pushExternalUndoStep(
        () => applyTrackLoops(playlistId, plan.trackId, plan.before),
        () => applyTrackLoops(playlistId, plan.trackId, plan.after)
      )
      return true
    } catch (error) {
      console.error('[mixtape] toggle transition loop failed', error)
      return false
    } finally {
      ui.projectGainBusy.value = false
    }
  }

  async function addQuickLoop(trackId: string, bars: number) {
    if (mix.outputRunning.value || ui.projectGainBusy.value) return false
    const playlistId = mix.mixtapePlaylistId.value
    if (!playlistId) return false
    const item = mix.laneTracks.value.flat().find((entry) => entry.track.id === trackId)
    if (!item || item.track.fileMissing) return false
    const localAtPlayhead = mix.playheadSec.value - item.startSec
    const duration = mix.resolveTrackDurationSeconds(item.track)
    const targetLocalSec = localAtPlayhead >= 0 && localAtPlayhead < duration ? localAtPlayhead : 0
    const plan = planTrackQuickLoopAtLocalSec({
      track: item.track,
      targetLocalSec,
      bars,
      sourceDurationSec: mix.resolveTrackSourceDurationSeconds(item.track)
    })
    if (!plan) return false
    ui.projectGainBusy.value = true
    try {
      if (!(await applyTrackLoops(playlistId, plan.trackId, plan.after))) return false
      ui.envelopeEditor.pushExternalUndoStep(
        () => applyTrackLoops(playlistId, plan.trackId, plan.before),
        () => applyTrackLoops(playlistId, plan.trackId, plan.after)
      )
      return true
    } catch (error) {
      console.error('[mixtape] add quick loop failed', error)
      return false
    } finally {
      ui.projectGainBusy.value = false
    }
  }

  async function clearTrackLoops(trackId: string) {
    if (mix.outputRunning.value || ui.projectGainBusy.value) return false
    const playlistId = mix.mixtapePlaylistId.value
    const track = mix.tracks.value.find((t) => t.id === trackId)
    if (!playlistId || !track) return false
    const before = normalizeMixtapeTrackLoopSegments(track.loopSegments ?? track.loopSegment)
    if (!before.length) return false
    ui.projectGainBusy.value = true
    try {
      if (!(await applyTrackLoops(playlistId, trackId, []))) return false
      ui.envelopeEditor.pushExternalUndoStep(
        () => applyTrackLoops(playlistId, trackId, before),
        () => applyTrackLoops(playlistId, trackId, [])
      )
      return true
    } catch (error) {
      console.error('[mixtape] clear track loops failed', error)
      return false
    } finally {
      ui.projectGainBusy.value = false
    }
  }

  return { toggle, addQuickLoop, clearTrackLoops }
}
