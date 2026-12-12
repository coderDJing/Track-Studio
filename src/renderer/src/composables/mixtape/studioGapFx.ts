import { STUDIO_FX_MAX_POINTS, type StudioTrackBlock } from '@shared/mixtapeStudioTransitionFx'
import { insertFxEdge } from './studioFilterMotion'
import { thinFilterCurve } from './studioDeckFilter'

// Blocks are stored in local beats. Curve points use a fraction of the block.
// Hold the interpolated value through the silence instead of stretching the gesture.
export function shiftBlocksForGap(blocks: StudioTrackBlock[], pivot: number, beats: number) {
  return blocks.map((block) => {
    if (block.endBeat <= pivot) return block
    const endBeat = block.endBeat + beats
    if (block.startBeat >= pivot) return { ...block, startBeat: block.startBeat + beats, endBeat }
    if (!block.curve) return { ...block, endBeat }
    const span = block.endBeat - block.startBeat
    const fraction = (pivot - block.startBeat) / span
    const points = block.curve.map((p) => ({ ...p }))
    insertFxEdge(
      points,
      fraction,
      points.some((p) => p.q !== undefined)
    )
    const curve = points.flatMap((p) => {
      const left = (p.at * span) / (span + beats)
      const right = (p.at * span + beats) / (span + beats)
      if (p.at !== fraction) return [{ ...p, at: p.at < fraction ? left : right }]
      const hold = { ...p, at: left }
      delete hold.bend
      return [hold, { ...p, at: right }]
    })
    while (curve.length > STUDIO_FX_MAX_POINTS) thinFilterCurve(curve)
    return { ...block, endBeat, curve }
  })
}
