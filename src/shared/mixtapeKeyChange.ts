import { normalizeCamelotKey, getTransposedKey } from './keyDisplay'
import { arrangementKey } from './mixtapeTrackPitch'

export const keyGlides = [0, 0.5, 1, 2, 4, 8] as const
export type KeyChange = { pivot: number; glide: number } & (
  { mode: 'swap' } | { mode: 'manual'; out: number; into: number }
)
type Track = Parameters<typeof arrangementKey>[0]
export type KeyChanges = Record<string, KeyChange>
export type KeyEdit = {
  playlistId: string
  outgoingId: string
  incomingId: string
  before: KeyChange | null
  after: KeyChange | null
}

const isShift = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 6
export function readKeyChange(value: unknown): KeyChange | null {
  if (
    !value ||
    typeof value !== 'object' ||
    !('mode' in value) ||
    !('glide' in value) ||
    !('pivot' in value)
  )
    return null
  const { mode, glide, pivot } = value
  if (
    typeof pivot !== 'number' ||
    !Number.isFinite(pivot) ||
    pivot < 0 ||
    pivot > 1 ||
    typeof glide !== 'number' ||
    !keyGlides.some((x) => x === glide)
  )
    return null
  if (mode === 'swap') return { mode, glide, pivot }
  if (
    mode === 'manual' &&
    'out' in value &&
    isShift(value.out) &&
    'into' in value &&
    isShift(value.into)
  )
    return { mode, glide, pivot, out: value.out, into: value.into }
  return null
}

export function readKeyChanges(raw: unknown): KeyChanges {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return Object.fromEntries(
    Object.entries(raw).flatMap(([id, value]) => {
      const change = readKeyChange(value)
      return id && change ? [[id, change]] : []
    })
  )
}

export function pairKeys(a: Track, b: Track) {
  const first = normalizeCamelotKey(arrangementKey(a))
  const second = normalizeCamelotKey(arrangementKey(b))
  // A and B on the same Camelot spoke are relative keys. Preserve each mode
  // and take the shortest signed chromatic path between the two spokes.
  const steps = first && second ? (((parseInt(second) - parseInt(first)) * 7 + 126) % 12) - 6 : null
  return { first, second, steps }
}

export function keyTargets(keys: ReturnType<typeof pairKeys>, change: KeyChange) {
  const out = change.mode === 'swap' ? keys.steps : change.out
  const into = change.mode === 'swap' ? (keys.steps === null ? null : -keys.steps) : change.into
  if (out === null || into === null) return null
  return {
    out,
    into,
    after: getTransposedKey(keys.first, out, 'Camelot'),
    before: getTransposedKey(keys.second, into, 'Camelot')
  }
}

// The pivot is relative to the overlap in beats, while glide is an absolute
// musical length. Move a ramp back inside the overlap when the user resizes it.
export function keyRamp(change: KeyChange, beats: number) {
  const width = Math.min(1, change.glide / Math.max(0.000001, beats))
  const start = Math.max(0, Math.min(1 - width, change.pivot - width / 2))
  return { start, end: start + width }
}
