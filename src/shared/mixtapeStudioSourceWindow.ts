import { moveFields } from './mixtapeTransitionMove'
import {
  isStudioInitialEnvelopeField,
  readStudioInitialEnvelopeKeys,
  studioInitialEnvelopeKey
} from './mixtapeStudioInitialAutomation'

export type StudioSourceWindow = { startSec: number; endSec?: number }

export function readStudioSourceWindow(value: unknown): StudioSourceWindow | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('startSec' in value)) return
  const start = value.startSec
  const end = 'endSec' in value ? value.endSec : undefined
  if (typeof start !== 'number' || !Number.isFinite(start) || start < 0) return
  const startSec = Number(start.toFixed(4))
  if (end === undefined) return { startSec }
  if (typeof end !== 'number' || !Number.isFinite(end)) return
  const endSec = Number(end.toFixed(4))
  if (endSec <= startSec) return
  return { startSec, endSec }
}

export function resolveStudioSourceWindow(
  window: StudioSourceWindow | undefined,
  durationSec: number
) {
  const endSec = Math.min(window?.endSec ?? durationSec, durationSec)
  return window && window.startSec < endSec
    ? { startSec: window.startSec, endSec }
    : { startSec: 0, endSec: durationSec }
}

export function hasStudioSourceTailEdits(info: Record<string, unknown>) {
  const generated = readStudioInitialEnvelopeKeys(info.studioInitialEnvelopeKeys)
  return Boolean(
    info.mixOutSec ||
    info.loopSegment ||
    (typeof info.studioTransitionFx === 'object' &&
      info.studioTransitionFx !== null &&
      Object.keys(info.studioTransitionFx).length) ||
    [...moveFields, 'loopSegments', 'positionLockIds'].some((field) => {
      const value = info[field]
      if (isStudioInitialEnvelopeField(field) && generated[field] !== undefined) {
        return studioInitialEnvelopeKey(value) !== generated[field]
      }
      return Array.isArray(value) && value.length > 0
    })
  )
}
