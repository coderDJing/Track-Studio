import { generatedFx, applyInitialFx, type InitialFxPatch } from './mixtapeStudioInitialFx'
import { readStudioSourceWindow, type StudioSourceWindow } from './mixtapeStudioSourceWindow'
import {
  studioInitialEnvelopeFields,
  readStudioInitialEnvelopeKeys,
  studioInitialEnvelopeKey,
  type StudioInitialEnvelopeField
} from './mixtapeStudioInitialAutomation'
import type { MixtapeEnvelopePoint } from './mixtapeEnvelopeBend'

// Only machine-generated curves may travel with an automatic transition.
// Manual edits and locks are excluded by the planner and checked again on write.
export type OrderMixState = {
  window: StudioSourceWindow | null
  curves: Partial<Record<StudioInitialEnvelopeField, MixtapeEnvelopePoint[]>>
  fx: { incomingId: string; value: NonNullable<InitialFxPatch['after']> } | null
}
export function orderMixState(track: Record<string, unknown>): OrderMixState | undefined {
  const value = generatedFx(track)
  if (value === undefined) return
  const incomingId =
    Object.keys(track.studioTransitionFx ?? {})[0] ?? Object.keys(track.studioKeyChanges ?? {})[0]
  const keys = readStudioInitialEnvelopeKeys(track.studioInitialEnvelopeKeys)
  const curves: OrderMixState['curves'] = {}
  for (const field of studioInitialEnvelopeFields) {
    const points = track[field]
    if (!Array.isArray(points) || !points.length) continue
    if (keys[field] !== studioInitialEnvelopeKey(points)) return
    curves[field] = points.map((p) => ({ ...p }))
  }
  return {
    window: readStudioSourceWindow(track.studioSourceWindow) ?? null,
    curves,
    fx: value ? { incomingId, value } : null
  }
}
export function applyOrderMixState(
  track: Record<string, unknown>,
  state: OrderMixState,
  updatedAt?: number
) {
  if (state.window) track.studioSourceWindow = { ...state.window }
  else delete track.studioSourceWindow
  const keys = readStudioInitialEnvelopeKeys(undefined)
  for (const field of studioInitialEnvelopeFields) {
    const points = state.curves[field]
    if (updatedAt && studioInitialEnvelopeKey(track[field]) !== studioInitialEnvelopeKey(points))
      track[field + 'UpdatedAt'] = updatedAt
    if (points?.length) {
      track[field] = points.map((p) => ({ ...p }))
      keys[field] = studioInitialEnvelopeKey(points)
    } else delete track[field]
  }
  if (Object.keys(keys).length) track.studioInitialEnvelopeKeys = keys
  else delete track.studioInitialEnvelopeKeys
  applyInitialFx(track, {
    incomingId: state.fx?.incomingId ?? '',
    before: null,
    after: state.fx?.value ?? null
  })
}
