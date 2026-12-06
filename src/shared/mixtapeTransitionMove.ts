import { rhythmFields, isRhythmField, validRhythmRanges } from './mixtapeRhythmFx'
import { isExitEffect } from './mixtapeEchoOut'
import { stemRangeFields } from './mixtapeVocalOnly'
import type { MixtapeEnvelopePoint } from './mixtapeEnvelopeBend'
export const eqMoveFields = ['lowEnvelope', 'midEnvelope', 'highEnvelope'] as const
export const stemMoveFields = [
  'vocalEnvelope',
  'drumsEnvelope',
  'instEnvelope',
  'bassEnvelope'
] as const
export const commonMoveFields = [
  'gainEnvelope',
  'volumeEnvelope',
  'volumeMuteSegments',
  ...rhythmFields,
  'filterOuts',
  'echoOuts',
  ...stemRangeFields
] as const
export const moveFields = [...eqMoveFields, ...stemMoveFields, ...commonMoveFields] as const
export type MoveField = (typeof moveFields)[number]
export type MoveRow =
  MixtapeEnvelopePoint | { startSec: number; endSec: number; cutSec?: number; beatSec?: number }
export type AutomationChange = { id: string; field: MoveField; before: MoveRow[]; after: MoveRow[] }
export interface TransitionMoveRequest {
  playlistId: string
  changes: AutomationChange[]
}

export function validAutomation(field: MoveField, value: unknown): value is MoveRow[] {
  if (isRhythmField(field)) return validRhythmRanges(field, value)
  if (!Array.isArray(value) || !value.length) return false
  let previous = -Infinity
  return value.every((p) => {
    if (!p || typeof p !== 'object') return false
    if (field.endsWith('Envelope')) {
      if (
        Object.keys(p).length !== (p.bend === undefined ? 2 : 3) ||
        (p.bend !== undefined && (!Number.isFinite(p.bend) || Math.abs(p.bend) > 1)) ||
        !Number.isFinite(p.sec) ||
        p.sec < 0 ||
        p.sec < previous ||
        !Number.isFinite(p.gain) ||
        p.gain <= 0
      )
        return false
      previous = p.sec
      return true
    }
    if (
      !Number.isFinite(p.startSec) ||
      !Number.isFinite(p.endSec) ||
      p.startSec < 0 ||
      p.startSec < previous ||
      p.endSec <= p.startSec
    )
      return false
    previous = p.endSec
    if (field === 'filterOuts')
      return (
        Object.keys(p).length === 3 &&
        Number.isFinite(p.cutSec) &&
        p.cutSec > p.startSec &&
        p.cutSec <= p.endSec
      )
    if (field === 'echoOuts')
      return (
        (Object.keys(p).length === 3 || (Object.keys(p).length === 4 && isExitEffect(p.kind))) &&
        Number.isFinite(p.beatSec) &&
        p.beatSec > 0 &&
        p.beatSec <= p.startSec + 0.0001
      )
    return Object.keys(p).length === 2
  })
}
