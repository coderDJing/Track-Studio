import {
  STUDIO_FILTER_Q,
  STUDIO_FX_MAX_POINTS,
  type StudioFxPoint
} from '@shared/mixtapeStudioTransitionFx'
import { fxAmount, splitFxBend } from './studioFxBend'
import { thinFilterCurve } from './studioDeckFilter'

export function filterPosition(points: StudioFxPoint[], at: number) {
  const i = points.findIndex((p) => p.at >= at)
  const right = points[i] ?? points.at(-1)!
  const left = points[i - 1] ?? right
  const fraction = left === right ? 0 : (at - left.at) / (right.at - left.at)
  const pitch = left.pitch ?? 7
  const width = left.gateWidth ?? 0.5
  const feedback = left.feedbackScale ?? 1
  const q = left.q ?? STUDIO_FILTER_Q
  return {
    at,
    amount: fxAmount(left, right, fraction),
    ...(left.pitch !== undefined || right.pitch !== undefined
      ? { pitch: pitch + ((right.pitch ?? 7) - pitch) * fraction }
      : {}),
    ...(left.gateWidth !== undefined || right.gateWidth !== undefined
      ? { gateWidth: width + ((right.gateWidth ?? 0.5) - width) * fraction }
      : {}),
    ...(left.feedbackScale !== undefined || right.feedbackScale !== undefined
      ? { feedbackScale: feedback + ((right.feedbackScale ?? 1) - feedback) * fraction }
      : {}),
    q: q + ((right.q ?? STUDIO_FILTER_Q) - q) * fraction
  }
}

export function insertFxEdge(list: StudioFxPoint[], at: number, withQ: boolean) {
  const index = list.findIndex((p) => p.at >= at)
  if (index <= 0 || list[index].at === at) return
  const { amount, q, pitch, gateWidth, feedbackScale } = filterPosition(list, at)
  list.splice(index, 0, {
    at,
    amount,
    ...splitFxBend(list, index, at),
    ...(pitch !== undefined && { pitch }),
    ...(gateWidth !== undefined && { gateWidth }),
    ...(feedbackScale !== undefined && { feedbackScale }),
    ...(withQ && { q })
  })
}

export function punchFilterMotion(
  before: StudioFxPoint[],
  motion: StudioFxPoint[],
  recorded = false,
  ramp = 0.001
) {
  if (!motion.length) return before
  const first = motion[0],
    last = motion.at(-1)!
  const guarded = before.slice()
  if (recorded) {
    for (const at of [first.at - ramp, last.at + ramp]) {
      if (at <= 0 || at >= 1 || before.some((p) => Math.abs(p.at - at) < 0.00001)) continue
      insertFxEdge(guarded, at, first.q !== undefined || before.some((p) => p.q !== undefined))
    }
  } else {
    insertFxEdge(guarded, first.at, false)
    insertFxEdge(guarded, last.at, false)
  }
  const result = [...guarded.filter((p) => p.at < first.at), ...motion]
  if (!recorded) {
    const bend = guarded.find((p) => p.at === last.at)?.bend
    if (bend) result[result.length - 1] = { ...last, bend }
  }
  result.push(...guarded.filter((p) => p.at > last.at))
  while (result.length > STUDIO_FX_MAX_POINTS) thinFilterCurve(result)
  return result
}

export function captureFilterPosition(motion: StudioFxPoint[], point: StudioFxPoint) {
  const last = motion.at(-1)
  if (last && point.at <= last.at + 0.0001) {
    motion[motion.length - 1] = { ...point, at: last.at }
    return
  }
  const prev = motion.at(-2)
  if (
    last &&
    prev &&
    point.amount === last.amount &&
    point.q === last.q &&
    point.pitch === last.pitch &&
    prev.pitch === last.pitch &&
    point.gateWidth === last.gateWidth &&
    prev.gateWidth === last.gateWidth &&
    point.feedbackScale === last.feedbackScale &&
    prev.feedbackScale === last.feedbackScale &&
    prev.amount === last.amount &&
    prev.q === last.q
  )
    motion.pop()
  motion.push(point)
  thinFilterCurve(motion)
}
