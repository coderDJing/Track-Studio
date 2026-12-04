export const rhythmFields = ['pumpRanges', 'riserRanges'] as const
export type RhythmField = (typeof rhythmFields)[number]
export const rhythmShapes = {
  pumpRanges: ['steady', 'rise', 'fall'],
  riserRanges: ['rise', 'fall', 'swell']
} as const
export type RhythmShape = (typeof rhythmShapes)[RhythmField][number]
export type RhythmSide = 'outgoing' | 'incoming'
export type RhythmRange = { startSec: number; endSec: number; amount: number; shape?: RhythmShape }
export function supportsShape(field: RhythmField, shape: unknown): shape is RhythmShape {
  return rhythmShapes[field].some((s) => s === shape)
}

export function isRhythmField(field: string): field is RhythmField {
  return field === 'pumpRanges' || field === 'riserRanges'
}
export function validRhythmRanges(field: RhythmField, value: unknown): value is RhythmRange[] {
  if (!Array.isArray(value)) return false
  let end = 0
  return value.every((r) => {
    if (
      !r ||
      typeof r !== 'object' ||
      Object.keys(r).length !== (r.shape === undefined ? 3 : 4) ||
      (r.shape !== undefined && !supportsShape(field, r.shape)) ||
      !Number.isFinite(r.startSec) ||
      !Number.isFinite(r.endSec) ||
      !Number.isFinite(r.amount) ||
      r.startSec < end ||
      r.endSec <= r.startSec ||
      r.amount <= 0 ||
      r.amount > 1
    )
      return false
    end = r.endSec
    return true
  })
}
export function readRhythmRanges(field: RhythmField, value: unknown): RhythmRange[] {
  return validRhythmRanges(field, value) ? value.map((r) => ({ ...r })) : []
}
