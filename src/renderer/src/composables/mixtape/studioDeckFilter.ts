import {
  STUDIO_FX_MAX_POINTS,
  STUDIO_FILTER_Q,
  type StudioFxPoint,
  type StudioTrackBlock
} from '@shared/mixtapeStudioTransitionFx'
import { fxAmount } from './studioFxBend'
import { defaultFxCurve } from './studioTransitionFxPlan'

function underHead(blocks: StudioTrackBlock[], beat: number) {
  let active: StudioTrackBlock | undefined
  for (const block of blocks) {
    if (
      block.effect === 'filter' &&
      beat >= block.startBeat &&
      beat < block.endBeat &&
      (!active || active.startBeat <= block.startBeat)
    )
      active = block
  }
  return active
}
function signedCurve(block: StudioTrackBlock) {
  const points = block.curve ?? defaultFxCurve('filter', block.endBeat - block.startBeat)
  return points.map((p) => ({ ...p, amount: p.amount * (block.mix ?? 1) }))
}
export function deckFilterValue(blocks: StudioTrackBlock[], beat: number) {
  const block = underHead(blocks, beat)
  if (!block) return 0.5
  const at = (beat - block.startBeat) / (block.endBeat - block.startBeat)
  const curve = signedCurve(block)
  const i = curve.findIndex((p) => p.at > at)
  const left = curve[i - 1],
    right = curve[i]
  if (!left || !right) return (1 + curve[curve.length - 1].amount) / 2
  return (1 + fxAmount(left, right, (at - left.at) / (right.at - left.at))) / 2
}
export function thinFilterCurve(curve: StudioFxPoint[]) {
  if (curve.length <= STUDIO_FX_MAX_POINTS) return
  let drop = 1,
    error = Infinity
  for (let i = 1; i < curve.length - 1; i++) {
    const a = curve[i - 1],
      b = curve[i],
      c = curve[i + 1]
    const area = Math.abs(
      (c.at - a.at) * (b.amount - a.amount) - (b.at - a.at) * (c.amount - a.amount)
    )
    const qArea = Math.abs(
      (c.at - a.at) * ((b.q ?? STUDIO_FILTER_Q) - (a.q ?? STUDIO_FILTER_Q)) -
        (b.at - a.at) * ((c.q ?? STUDIO_FILTER_Q) - (a.q ?? STUDIO_FILTER_Q))
    )
    const feedbackArea = Math.abs(
      (c.at - a.at) * ((b.feedbackScale ?? 1) - (a.feedbackScale ?? 1)) -
        (b.at - a.at) * ((c.feedbackScale ?? 1) - (a.feedbackScale ?? 1))
    )
    const widthArea = Math.abs(
      (c.at - a.at) * ((b.gateWidth ?? 0.5) - (a.gateWidth ?? 0.5)) -
        (b.at - a.at) * ((c.gateWidth ?? 0.5) - (a.gateWidth ?? 0.5))
    )
    const pitchArea =
      Math.abs(
        (c.at - a.at) * ((b.pitch ?? 7) - (a.pitch ?? 7)) -
          (b.at - a.at) * ((c.pitch ?? 7) - (a.pitch ?? 7))
      ) / 24
    const change = area + qArea * 0.5 + feedbackArea + widthArea + pitchArea
    if (change < error) {
      drop = i
      error = change
    }
  }
  curve.splice(drop, 1)
}
export function editDeckFilter(
  blocks: StudioTrackBlock[],
  beat: number,
  length: number,
  value: number
) {
  const active = underHead(blocks, beat)
  const amount = Number((2 * value - 1).toFixed(4))
  if (!active && amount === 0) return blocks
  const existing = active && signedCurve(active)
  if (!existing || existing.every((p) => p.amount === existing[0].amount)) {
    if (!amount && active) return blocks.filter((b) => b !== active)
    const block: StudioTrackBlock = {
      id: active?.id ?? crypto.randomUUID(),
      effect: 'filter',
      startBeat: active?.startBeat ?? 0,
      endBeat: active?.endBeat ?? length,
      curve: existing
        ? existing.map((p) => ({ ...p, amount }))
        : [
            { at: 0, amount },
            { at: 1, amount }
          ]
    }
    return active ? blocks.map((b) => (b === active ? block : b)) : [...blocks, block]
  }
  if (!active) return blocks
  const at = (beat - active.startBeat) / (active.endBeat - active.startBeat)
  const current = existing.find((p) => Math.abs(p.at - at) < 0.00001)
  if (current) current.amount = amount
  else {
    existing.splice(
      existing.findIndex((p) => p.at > at),
      0,
      { at, amount }
    )
    thinFilterCurve(existing)
  }
  return blocks.map((b) => (b === active ? { ...active, curve: existing, mix: undefined } : b))
}

export function recordDeckFilter(startBeat: number, length: number) {
  const points: StudioFxPoint[] = []
  function write(beat: number, value: number) {
    const point = {
      at: Math.min(length, Math.max(startBeat, beat)),
      amount: Number((value * 2 - 1).toFixed(4))
    }
    const prev = points.at(-1)
    if (prev && point.at - prev.at < 0.02) prev.amount = point.amount
    else {
      // A pause between gestures holds the previous value until the next movement.
      if (prev && point.at - prev.at > 0.35) {
        points.push({ at: point.at - 0.04, amount: prev.amount })
        thinFilterCurve(points)
      }
      points.push(point)
    }
    thinFilterCurve(points)
  }
  function finish(beat: number): StudioTrackBlock | undefined {
    if (!points.length) return
    const endBeat = Math.min(length, Math.max(beat, points.at(-1)!.at, startBeat + 0.0625))
    if (endBeat <= startBeat) return
    const curve = points.map((p) => ({
      at: (p.at - startBeat) / (endBeat - startBeat),
      amount: p.amount
    }))
    if (curve.at(-1)!.at < 1) curve.push({ at: 1, amount: curve.at(-1)!.amount })
    thinFilterCurve(curve)
    return { id: crypto.randomUUID(), effect: 'filter', startBeat, endBeat, curve }
  }
  return { write, finish }
}
