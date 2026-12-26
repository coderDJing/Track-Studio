import type { ISongHotCue, ISongMemoryCue } from '../types/globals'
import { HOT_CUE_SLOT_COUNT, normalizeSongHotCues } from './hotCues'
import { normalizeSongMemoryCues, songMemoryCueKey } from './memoryCues'

import type { WaveformListPreviewData } from './waveformSurfaceCache'

export type CueSet = { hotCues: ISongHotCue[]; memoryCues: ISongMemoryCue[] }
export type CueMember = {
  filePath: string
  fileName: string
  /** Mapped to the keeper's timeline when alignment succeeds. */
  cues: CueSet | null
  /** Same point indices as cues, before audio and codec-origin adjustments. */
  originalCues?: CueSet
  /** Offset of this file's deck timeline from decoded audio, in seconds. */
  timeBasisSec?: number
  /** Positive when the keeper's audio starts later. Excludes codec priming. */
  shiftMs?: number
  alignmentError?: 'uncertain' | 'outOfRange' | 'unreadable'
}
export type CuePreview = {
  groupId: string
  token: string
  members: CueMember[] // keeper first
  aligned: boolean
}
export function cueAudioPosition(cue: ISongHotCue | ISongMemoryCue, timeBasisSec = 0) {
  const offset = cue.source?.toLowerCase() === 'rekordbox' ? 0 : timeBasisSec
  return {
    sec: Math.max(0, cue.sec - offset),
    loopEndSec: cue.loopEndSec === undefined ? undefined : Math.max(0, cue.loopEndSec - offset)
  }
}
export type CuePointRef = { member: number; kind: keyof CueSet; index: number }
export type CueAuditionRequest = {
  groupId: string
  token: string
  point: CuePointRef
  onKeeper: boolean
}
export type CueAuditionClip = {
  wav: Uint8Array
  waveform: WaveformListPreviewData
  start: number
  duration: number
  cueSec: number
  loopEnd?: number
}
export type CueChoices = Record<string, 'keep' | 'replace' | 'free'>
export type CueConflict = {
  id: string
  current: ISongHotCue | ISongMemoryCue
  incoming: ISongHotCue | ISongMemoryCue
  source: string
  currentPoint: CuePointRef
  incomingPoint: CuePointRef
  currentSource: string
  free: number | undefined
}

export function planDuplicateCues(members: CueMember[], choices: CueChoices = {}) {
  const keeper = members[0]
  const copies = members.slice(1)
  const sourceLabel = (m: CueMember) =>
    members.some((other) => other !== m && other.fileName === m.fileName) ? m.filePath : m.fileName
  const hotCues = normalizeSongHotCues(keeper?.cues?.hotCues)
  const memoryCues = normalizeSongMemoryCues(keeper?.cues?.memoryCues)
  const occupied = new Set(members.flatMap((m) => m.cues?.hotCues.map((c) => c.slot) ?? []))
  const origins = new Map<object, CuePointRef>()
  hotCues.forEach((c, index) => origins.set(c, { member: 0, kind: 'hotCues', index }))
  memoryCues.forEach((c, index) => origins.set(c, { member: 0, kind: 'memoryCues', index }))
  const conflicts: CueConflict[] = []
  const additions: { point: CuePointRef; source: string; cue: ISongHotCue | ISongMemoryCue }[] = []
  const seen = new Set<string>()
  let unresolved = false
  for (const [i, member] of copies.entries()) {
    if (!member.cues) continue
    const entries = [
      ...member.cues.hotCues.map((cue, index) => ({
        cue,
        point: { member: i + 1, kind: 'hotCues' as const, index }
      })),
      ...member.cues.memoryCues.map((cue, index) => ({
        cue,
        point: { member: i + 1, kind: 'memoryCues' as const, index }
      }))
    ]
    for (const { cue, point } of entries) {
      const signature = JSON.stringify(cue)
      if (seen.has(signature)) continue
      seen.add(signature)
      const hot = 'slot' in cue
      const existing = hot
        ? hotCues.find((c) => c.slot === cue.slot)
        : memoryCues.find((c) => songMemoryCueKey(c) === songMemoryCueKey(cue))
      if (existing && JSON.stringify(existing) === signature) continue
      const id = i + ':' + signature + ':' + JSON.stringify(existing)
      let free: number | undefined
      if (existing) {
        if (hot)
          free = Array.from({ length: HOT_CUE_SLOT_COUNT }, (_, slot) => slot).find(
            (slot) => !occupied.has(slot)
          )
        const currentPoint = origins.get(existing)!
        conflicts.push({
          currentPoint,
          incomingPoint: point,
          id,
          current: existing,
          incoming: cue,
          source: sourceLabel(member),
          currentSource: sourceLabel(members[currentPoint.member]),
          free
        })
        const choice = choices[id]
        if (choice === 'keep') continue
        if (choice !== 'replace' && !(choice === 'free' && free !== undefined)) {
          unresolved = true
          continue
        }
        if (choice === 'replace') {
          const previous = additions.findIndex((a) => a.cue === existing)
          if (previous >= 0) additions.splice(previous, 1)
          if ('slot' in existing) hotCues.splice(hotCues.indexOf(existing), 1)
          else memoryCues.splice(memoryCues.indexOf(existing), 1)
        }
      }
      if (hot) {
        const slot = choices[id] === 'free' && existing && free !== undefined ? free : cue.slot
        occupied.add(slot)
        const copy = { ...cue, slot }
        hotCues.push(copy)
        origins.set(copy, point)
        additions.push({ point, source: sourceLabel(member), cue: copy })
      } else {
        memoryCues.push(cue)
        origins.set(cue, point)
        additions.push({ point, source: sourceLabel(member), cue })
      }
    }
  }
  return {
    cues: {
      hotCues: normalizeSongHotCues(hotCues),
      memoryCues: normalizeSongMemoryCues(memoryCues)
    },
    conflicts,
    additions,
    unresolved,
    unreadable: members.some((member) => !member.cues)
  }
}

export const cuePreviewBlocked = (preview: CuePreview) =>
  !preview.aligned || preview.members.some((m) => m.cues === null)

export const hasCueShifts = (preview: CuePreview) => preview.members.some((m) => !!m.shiftMs)
