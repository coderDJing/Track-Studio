import {
  interpolateMixtapeEnvelopeGain,
  mixtapeEnvelopeBendThrough,
  normalizeMixtapeEnvelopeBend
} from '@shared/mixtapeEnvelopeBend'
import type { StudioFxPoint } from '@shared/mixtapeStudioTransitionFx'

export function fxAmount(a: StudioFxPoint, b: StudioFxPoint, t: number) {
  if (!a.bend) return a.amount + (b.amount - a.amount) * t
  return interpolateMixtapeEnvelopeGain(
    { sec: a.at, gain: a.amount, bend: a.bend },
    { sec: b.at, gain: b.amount },
    t
  )
}
// Keep just the two handles in the project. The SVG and DSP use identical subdivisions.
export function traceFxCurve(points: StudioFxPoint[]) {
  if (!points.some((p) => p.bend)) return points
  const out: StudioFxPoint[] = []
  for (const [i, p] of points.entries()) {
    out.push(p)
    const next = points[i + 1]
    if (!p.bend || !next || p.amount === next.amount) continue
    const count = 8 + Math.ceil(Math.abs(p.bend) * 24)
    for (let k = 1; k < count; k++) {
      const t = k / count
      const pitch = p.pitch ?? 7
      const width = p.gateWidth ?? 0.5
      const feedback = p.feedbackScale ?? 1
      out.push({
        at: p.at + (next.at - p.at) * t,
        amount: fxAmount(p, next, t),
        ...(p.pitch !== undefined || next.pitch !== undefined
          ? { pitch: pitch + ((next.pitch ?? 7) - pitch) * t }
          : {}),
        ...(p.gateWidth !== undefined || next.gateWidth !== undefined
          ? { gateWidth: width + ((next.gateWidth ?? 0.5) - width) * t }
          : {}),
        ...(p.feedbackScale !== undefined || next.feedbackScale !== undefined
          ? { feedbackScale: feedback + ((next.feedbackScale ?? 1) - feedback) * t }
          : {})
      })
    }
  }
  return out
}
export function startFxBend(
  list: StudioFxPoint[],
  at: number,
  y: number,
  height: number,
  fullRange = 1
) {
  const i = list.findIndex((p) => p.at > at) - 1
  if (i < 0 || height <= 0) return
  const a = list[i],
    b = list[i + 1]
  if (Math.abs(a.amount - b.amount) < 0.0001) return
  const initial = fxAmount(a, b, 0.5)
  return (nextY: number) => {
    const middle = initial + ((y - nextY) * fullRange) / height
    const next = list.slice()
    const bend = mixtapeEnvelopeBendThrough(a.amount, b.amount, middle)
    next[i] = { ...a, bend: normalizeMixtapeEnvelopeBend(bend).bend }
    return next
  }
}
// Adding a control point to a curved line preserves the two exponential segments.
export function splitFxBend(list: StudioFxPoint[], index: number, at: number) {
  const a = list[index - 1],
    b = list[index]
  if (!a?.bend || !b) return {}
  const t = (at - a.at) / (b.at - a.at)
  list[index - 1] = { ...a, bend: normalizeMixtapeEnvelopeBend(a.bend * t).bend }
  return normalizeMixtapeEnvelopeBend(a.bend * (1 - t))
}
