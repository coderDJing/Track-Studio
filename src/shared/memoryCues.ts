import type { EngineMemoryCueAddress, ISongMemoryCue } from '../types/globals'
import { normalizePioneerUsbLoopBeatFields } from './pioneerUsbLoopBeats'

const REKORDBOX_DEFAULT_MEMORY_CUE_COLOR = '#df4d4d'

const clampNumber = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const MEMORY_CUE_EPSILON_SEC = 0.0001
const normalizeCueText = (value: unknown) => {
  const text = String(value || '').trim()
  return text || undefined
}
const normalizeCueOrder = (value: unknown) => {
  const numeric = Number(value)
  return Number.isInteger(numeric) && numeric >= 0 ? numeric : undefined
}

export const normalizeSongMemoryCueSec = (value: unknown, durationSec?: number) => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric < 0) return null
  const bounded =
    Number.isFinite(Number(durationSec)) && Number(durationSec) > 0
      ? clampNumber(numeric, 0, Number(durationSec))
      : Math.max(0, numeric)
  return Number(bounded.toFixed(3))
}

export const resolveSongMemoryCueDisplayColor = (cue: ISongMemoryCue) =>
  normalizeCueText(cue?.color) ||
  (normalizeCueText(cue?.source) === 'rekordbox'
    ? REKORDBOX_DEFAULT_MEMORY_CUE_COLOR
    : REKORDBOX_DEFAULT_MEMORY_CUE_COLOR)

export function isEngineMemoryCueAddress(value: unknown): value is EngineMemoryCueAddress {
  if (!value || typeof value !== 'object' || !('kind' in value)) return false
  if (value.kind === 'main') return !('slot' in value)
  return (
    value.kind === 'saved-loop' &&
    'slot' in value &&
    typeof value.slot === 'number' &&
    Number.isInteger(value.slot) &&
    value.slot >= 0 &&
    value.slot < 8
  )
}

export function sameEngineMemoryCueAddress(
  left?: EngineMemoryCueAddress,
  right?: EngineMemoryCueAddress
) {
  if (left?.kind === 'saved-loop') return right?.kind === 'saved-loop' && left.slot === right.slot
  return left?.kind === right?.kind
}

export function engineMemoryCueLabel(address?: EngineMemoryCueAddress) {
  if (!address) return ''
  return address.kind === 'main'
    ? 'Main Cue'
    : 'Saved Loop ' + String.fromCharCode(65 + address.slot)
}

export const songMemoryCueKey = (cue: ISongMemoryCue) =>
  engineMemoryCueLabel(cue.engineCue) || `${cue.sec.toFixed(3)}/${cue.loopEndSec?.toFixed(3) ?? ''}`

const buildNormalizedSongMemoryCue = (
  value: unknown,
  durationSec?: number
): ISongMemoryCue | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const item = value as {
    sec?: unknown
    engineCue?: unknown
    order?: unknown
    comment?: unknown
    colorIndex?: unknown
    colorName?: unknown
    color?: unknown
    isLoop?: unknown
    loopEndSec?: unknown
    loopNumerator?: unknown
    loopDenominator?: unknown
    activeLoop?: unknown
    source?: unknown
  }
  const sec = normalizeSongMemoryCueSec(item.sec, durationSec)
  if (sec === null) return null
  const loopEndSec = normalizeSongMemoryCueSec(item.loopEndSec, durationSec)
  const isLoop =
    Boolean(item.isLoop) && loopEndSec !== null && loopEndSec > sec + MEMORY_CUE_EPSILON_SEC
  // Build a plain address so render requests can cross the waveform worker boundary.
  const address = item.engineCue
  const engineCue: EngineMemoryCueAddress | undefined = isEngineMemoryCueAddress(address)
    ? address.kind === 'main'
      ? { kind: 'main' }
      : { kind: 'saved-loop', slot: address.slot }
    : undefined
  return {
    sec,
    ...(engineCue ? { engineCue } : {}),
    order: normalizeCueOrder(item.order),
    comment: normalizeCueText(item.comment),
    colorIndex: normalizeCueOrder(item.colorIndex),
    colorName: normalizeCueText(item.colorName),
    color: normalizeCueText(item.color),
    isLoop,
    loopEndSec: isLoop ? (loopEndSec ?? undefined) : undefined,
    ...normalizePioneerUsbLoopBeatFields(item, isLoop),
    activeLoop: typeof item.activeLoop === 'boolean' ? isLoop && item.activeLoop : undefined,
    source: normalizeCueText(item.source)
  }
}

export type MemoryCueIdentity = {
  isLoop?: boolean
  loopEndSec?: number
  engineCue?: EngineMemoryCueAddress
}

export const isSameMemoryCueIdentity = (left: ISongMemoryCue, right: ISongMemoryCue) => {
  if (left.engineCue || right.engineCue) {
    return sameEngineMemoryCueAddress(left.engineCue, right.engineCue)
  }
  const leftIsLoop =
    Boolean(left.isLoop) && Number(left.loopEndSec) > left.sec + MEMORY_CUE_EPSILON_SEC
  const rightIsLoop =
    Boolean(right.isLoop) && Number(right.loopEndSec) > right.sec + MEMORY_CUE_EPSILON_SEC
  if (leftIsLoop !== rightIsLoop) return false
  const leftLoopEndSec = leftIsLoop ? left.loopEndSec || 0 : 0
  const rightLoopEndSec = rightIsLoop ? right.loopEndSec || 0 : 0
  return (
    Math.abs(left.sec - right.sec) <= MEMORY_CUE_EPSILON_SEC &&
    Math.abs(leftLoopEndSec - rightLoopEndSec) <= MEMORY_CUE_EPSILON_SEC
  )
}

const compareMemoryCue = (left: ISongMemoryCue, right: ISongMemoryCue) => {
  const leftOrder = normalizeCueOrder(left.order)
  const rightOrder = normalizeCueOrder(right.order)
  if (leftOrder !== undefined || rightOrder !== undefined) {
    if (leftOrder === undefined) return 1
    if (rightOrder === undefined) return -1
    if (leftOrder !== rightOrder) return leftOrder - rightOrder
  }
  return left.sec - right.sec
}

export const normalizeSongMemoryCues = (value: unknown, durationSec?: number): ISongMemoryCue[] => {
  if (!Array.isArray(value)) return []
  const normalized: ISongMemoryCue[] = []
  for (const item of value) {
    const nextCue = buildNormalizedSongMemoryCue(item, durationSec)
    if (!nextCue) continue
    if (normalized.some((entry) => isSameMemoryCueIdentity(entry, nextCue))) continue
    normalized.push(nextCue)
  }
  return normalized.sort(compareMemoryCue)
}

export const upsertSongMemoryCue = (value: unknown, sec: number, durationSec?: number) => {
  const normalizedSec = normalizeSongMemoryCueSec(sec, durationSec)
  if (normalizedSec === null) return normalizeSongMemoryCues(value, durationSec)
  const next = normalizeSongMemoryCues(value, durationSec)
  const candidate: ISongMemoryCue = { sec: normalizedSec, isLoop: false }
  if (next.some((item) => isSameMemoryCueIdentity(item, candidate))) {
    return next
  }
  next.push({ sec: normalizedSec })
  return next.sort(compareMemoryCue)
}

export const upsertSongMemoryCueDefinition = (
  value: unknown,
  input: Partial<ISongMemoryCue> & { sec?: unknown },
  durationSec?: number
) => {
  const next = normalizeSongMemoryCues(value, durationSec)
  const nextCue = buildNormalizedSongMemoryCue(input, durationSec)
  if (!nextCue) return next
  const matchingIndex = next.findIndex((item) => isSameMemoryCueIdentity(item, nextCue))
  if (matchingIndex >= 0) {
    const previous = next[matchingIndex]
    if (nextCue.engineCue) {
      next[matchingIndex] = buildNormalizedSongMemoryCue({ ...previous, ...input }, durationSec)!
      return next.sort(compareMemoryCue)
    }
    if (nextCue.activeLoop !== undefined || nextCue.loopNumerator !== undefined)
      next[matchingIndex] = {
        ...previous,
        ...(nextCue.activeLoop === undefined ? {} : { activeLoop: nextCue.activeLoop }),
        ...normalizePioneerUsbLoopBeatFields(nextCue, Boolean(nextCue.isLoop))
      }
    return next
  }
  next.push(nextCue)
  return next.sort(compareMemoryCue)
}

export const removeSongMemoryCue = (
  value: unknown,
  sec: number,
  durationSec?: number,
  identity?: MemoryCueIdentity
) => {
  const normalizedSec = normalizeSongMemoryCueSec(sec, durationSec)
  if (normalizedSec === null) return normalizeSongMemoryCues(value, durationSec)
  const normalized = normalizeSongMemoryCues(value, durationSec)
  const hasIdentity =
    identity !== undefined &&
    (identity.engineCue !== undefined ||
      identity.isLoop !== undefined ||
      identity.loopEndSec !== undefined)
  if (!hasIdentity) {
    return normalized.filter((item) => Math.abs(item.sec - normalizedSec) > MEMORY_CUE_EPSILON_SEC)
  }
  const target = buildNormalizedSongMemoryCue(
    {
      sec: normalizedSec,
      isLoop: identity.isLoop,
      loopEndSec: identity.loopEndSec,
      engineCue: identity.engineCue
    },
    durationSec
  )
  if (!target) return normalized
  return normalized.filter((item) => !isSameMemoryCueIdentity(item, target))
}

export const areSongMemoryCuesEqual = (left: unknown, right: unknown, durationSec?: number) => {
  const normalizedLeft = normalizeSongMemoryCues(left, durationSec)
  const normalizedRight = normalizeSongMemoryCues(right, durationSec)
  if (normalizedLeft.length !== normalizedRight.length) return false
  return normalizedLeft.every((item, index) => {
    const next = normalizedRight[index]
    return (
      !!next &&
      sameEngineMemoryCueAddress(item.engineCue, next.engineCue) &&
      Math.abs(next.sec - item.sec) <= MEMORY_CUE_EPSILON_SEC &&
      Math.abs((next.loopEndSec || 0) - (item.loopEndSec || 0)) <= MEMORY_CUE_EPSILON_SEC &&
      Boolean(next.isLoop) === Boolean(item.isLoop) &&
      next.activeLoop === item.activeLoop &&
      next.loopNumerator === item.loopNumerator &&
      next.loopDenominator === item.loopDenominator &&
      Number(next.order ?? -1) === Number(item.order ?? -1) &&
      (next.comment || '') === (item.comment || '') &&
      (next.color || '') === (item.color || '') &&
      (next.colorName || '') === (item.colorName || '') &&
      Number(next.colorIndex ?? -1) === Number(item.colorIndex ?? -1) &&
      (next.source || '') === (item.source || '')
    )
  })
}

export const formatSongMemoryCueTime = (value: unknown) => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric < 0) return '--:--.---'
  const totalMs = Math.round(numeric * 1000)
  const hours = Math.floor(totalMs / 3_600_000)
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000)
  const seconds = Math.floor((totalMs % 60_000) / 1000)
  const milliseconds = totalMs % 1000
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`
}
