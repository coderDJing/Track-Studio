import type { ISongHotCue, ISongInfo, ISongMemoryCue } from '../types/globals'
import type { SongBeatGridMapV2 } from './songBeatGridMapV2'

export type EngineDjSetTrackInput = {
  id: string
  title: string
  artist?: string
  album?: string
  genre?: string
  label?: string
  bitrate?: number
  filePath: string
  durationSec: number
  bpm: number
  firstBeatMs?: number
  downbeatBeatOffset?: number
  beatGridMap?: SongBeatGridMapV2
  key?: string
  hotCues?: ISongHotCue[]
  memoryCues?: ISongMemoryCue[]
  mixInSec?: number
  mixOutSec?: number
  mixOutEndSec?: number
}

const ENGINE_MAX_PADS = 8
const ENGINE_MAX_LOOPS = 8
const MIX_CUE_DEDUPE_SEC = 0.15

function formatDurationClock(durationSec: number): string {
  const safe = Math.max(0, Math.round(Number(durationSec) || 0))
  const hours = Math.floor(safe / 3600)
  const mins = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function isValidCueTime(sec: unknown, isLoop?: boolean, loopEndSec?: unknown): sec is number {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return false
  if (isLoop) {
    return typeof loopEndSec === 'number' && Number.isFinite(loopEndSec) && loopEndSec > sec
  }
  return true
}

export function buildEngineDjSetTrackCues(track: EngineDjSetTrackInput): {
  hotCues: ISongHotCue[]
  memoryCues: ISongMemoryCue[]
} {
  const padBySlot = new Map<number, ISongHotCue>()
  const loops: Array<{ kind: 'hot'; cue: ISongHotCue } | { kind: 'memory'; cue: ISongMemoryCue }> =
    []

  for (const cue of track.hotCues ?? []) {
    if (!isValidCueTime(cue.sec, cue.isLoop, cue.loopEndSec)) continue
    if (cue.isLoop) {
      if (loops.length < ENGINE_MAX_LOOPS) loops.push({ kind: 'hot', cue: { ...cue } })
      continue
    }
    if (!Number.isInteger(cue.slot) || cue.slot < 0 || cue.slot >= ENGINE_MAX_PADS) continue
    if (padBySlot.has(cue.slot)) continue
    padBySlot.set(cue.slot, { ...cue })
  }

  const rawMemoryNonLoops: ISongMemoryCue[] = []
  for (const cue of track.memoryCues ?? []) {
    if (!isValidCueTime(cue.sec, cue.isLoop, cue.loopEndSec)) continue
    if (cue.isLoop) {
      if (loops.length < ENGINE_MAX_LOOPS) loops.push({ kind: 'memory', cue: { ...cue } })
      continue
    }
    rawMemoryNonLoops.push({ ...cue })
  }

  const mixMarkers: Array<{ sec: number; label: string; color: string }> = []
  if (
    typeof track.mixInSec === 'number' &&
    Number.isFinite(track.mixInSec) &&
    track.mixInSec >= 0
  ) {
    mixMarkers.push({ sec: Number(track.mixInSec.toFixed(3)), label: 'MIX-IN', color: '#28e214' })
  }
  if (
    typeof track.mixOutSec === 'number' &&
    Number.isFinite(track.mixOutSec) &&
    track.mixOutSec >= 0
  ) {
    mixMarkers.push({ sec: Number(track.mixOutSec.toFixed(3)), label: 'MIX-OUT', color: '#e62828' })
  }
  if (
    typeof track.mixOutEndSec === 'number' &&
    Number.isFinite(track.mixOutEndSec) &&
    track.mixOutEndSec > (track.mixOutSec ?? 0) + 0.5
  ) {
    mixMarkers.push({
      sec: Number(track.mixOutEndSec.toFixed(3)),
      label: 'OUT-END',
      color: '#f59e0b'
    })
  }

  if (
    rawMemoryNonLoops.length === 0 &&
    typeof track.mixInSec === 'number' &&
    Number.isFinite(track.mixInSec) &&
    track.mixInSec >= 0
  ) {
    rawMemoryNonLoops.push({
      sec: Number(track.mixInSec.toFixed(3)),
      comment: 'MIX-IN',
      color: '#28e214'
    })
  }

  // Prefer higher pad slots (5, 6, 7) for set transition markers so DJs keep slots 1-5 intact when free.
  const preferredOrder = [5, 6, 7, 4, 3, 2, 1, 0]
  for (const marker of mixMarkers) {
    const alreadyPresent = [...padBySlot.values()].some(
      (cue) => Math.abs(cue.sec - marker.sec) <= MIX_CUE_DEDUPE_SEC
    )
    if (alreadyPresent) continue
    const freeSlot = preferredOrder.find((slot) => !padBySlot.has(slot))
    if (freeSlot === undefined) break
    padBySlot.set(freeSlot, {
      slot: freeSlot,
      sec: marker.sec,
      label: marker.label,
      color: marker.color
    })
  }

  // Engine DJ stores 1 Main Cue + up to (8 - nonLoopHotCues) extra Memory Cues mapped into free pads.
  const maxExtraMemory = Math.max(0, ENGINE_MAX_PADS - padBySlot.size)
  const trimmedMemoryNonLoops =
    rawMemoryNonLoops.length <= 1
      ? rawMemoryNonLoops
      : rawMemoryNonLoops.slice(0, 1 + maxExtraMemory)

  const hotCues: ISongHotCue[] = [
    ...[...padBySlot.values()].sort((a, b) => a.slot - b.slot),
    ...loops.flatMap((entry) => (entry.kind === 'hot' ? [entry.cue] : []))
  ]
  const memoryCues: ISongMemoryCue[] = [
    ...trimmedMemoryNonLoops,
    ...loops.flatMap((entry) => (entry.kind === 'memory' ? [entry.cue] : []))
  ]
  return { hotCues, memoryCues }
}

export function buildEngineDjSetSongs(tracks: readonly EngineDjSetTrackInput[]): ISongInfo[] {
  return tracks
    .filter((track) => Boolean(track.filePath?.trim()))
    .map((track, idx) => {
      const normalizedPath = track.filePath.trim()
      const fileName = normalizedPath.split(/[\\/]/).pop() || normalizedPath
      const dotIdx = fileName.lastIndexOf('.')
      const ext = dotIdx >= 0 ? fileName.slice(dotIdx + 1).toUpperCase() : ''
      const { hotCues, memoryCues } = buildEngineDjSetTrackCues(track)
      return {
        filePath: normalizedPath,
        fileName,
        fileFormat: ext,
        cover: null,
        title: track.title || undefined,
        artist: track.artist || undefined,
        album: track.album || undefined,
        duration: formatDurationClock(track.durationSec),
        genre: track.genre || undefined,
        label: track.label || undefined,
        bitrate: track.bitrate,
        container: ext || undefined,
        key: track.key || undefined,
        bpm: Number.isFinite(track.bpm) && track.bpm > 0 ? Number(track.bpm.toFixed(2)) : undefined,
        firstBeatMs: track.firstBeatMs,
        downbeatBeatOffset: track.downbeatBeatOffset,
        beatGridMap: track.beatGridMap,
        playlistTrackNumber: idx + 1,
        hotCues,
        memoryCues
      }
    })
}
