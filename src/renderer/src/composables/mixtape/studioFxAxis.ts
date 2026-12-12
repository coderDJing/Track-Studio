import {
  STUDIO_FILTER_MIN_Q as lo,
  STUDIO_FILTER_MAX_Q as hi,
  STUDIO_FILTER_Q,
  type StudioTransitionEffect,
  type StudioFxPoint
} from '@shared/mixtapeStudioTransitionFx'
import { filterPosition } from './studioFilterMotion'

export type EditorPoint = StudioFxPoint & { level?: number }
export function secondaryValue(effect: StudioTransitionEffect, p: StudioFxPoint) {
  if (effect === 'pitch') return ((p.pitch ?? 7) + 12) / 24
  if (effect === 'filter') return ((p.q ?? STUDIO_FILTER_Q) - lo) / (hi - lo)
  if (effect === 'trans') return p.gateWidth ?? 0.5
  return p.feedbackScale ?? 1
}
export function secondaryPoints(
  effect: StudioTransitionEffect,
  curve: StudioFxPoint[]
): EditorPoint[] {
  return curve.map((p) => ({ ...p, level: p.amount, amount: secondaryValue(effect, p) }))
}
// Point time and selection are shared. Keep the primary level and its curvature
// while editing the linear secondary parameter on either surface.
export function commitSecondary(
  effect: StudioTransitionEffect,
  curve: EditorPoint[],
  before: StudioFxPoint[]
) {
  const fixed = (v: number) => Number(v.toFixed(5))
  return curve.map(({ level, ...p }) => {
    const amount = level ?? filterPosition(before, p.at).amount
    if (secondaryValue(effect, p) === p.amount) return { ...p, amount }
    return {
      ...p,
      amount,
      ...(effect === 'pitch'
        ? { pitch: fixed(24 * p.amount - 12) }
        : effect === 'filter'
          ? { q: fixed(lo + (hi - lo) * p.amount) }
          : effect === 'trans'
            ? { gateWidth: p.amount }
            : { feedbackScale: p.amount })
    }
  })
}
