import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import {
  readSampleStudioFxRanges,
  TRACK_BLOCK_LIMIT,
  type StudioFxRange,
  type StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'
import { defaultFxCurve } from './studioTransitionFxPlan'
import type { SampleBlock, SampleFxScope } from './studioSampleFx'

export function sampleBlockKey(block: SampleBlock) {
  return block.id ? 'block:' + block.id : 'main:' + block.effect
}

// Ranges in the editor are fractions of the audible clip. Only convert to
// source seconds at the point where the owning block is written.
export function editSampleBlock(
  clip: MixtapeSampleClip,
  grid: SampleFxScope,
  effect: StudioTransitionEffect,
  previous?: SampleBlock,
  draft?: StudioFxRange
) {
  const updated = { ...clip }
  const length = grid.end - grid.start
  const beat = (f: number) => grid.clock.beatAt(grid.start + length * f)
  const range =
    draft &&
    readSampleStudioFxRanges({
      [effect]: {
        ...draft,
        start: clip.sourceStartSec + draft.start * length,
        end: clip.sourceStartSec + draft.end * length,
        curve: draft.curve ?? defaultFxCurve(effect, beat(draft.end) - beat(draft.start))
      }
    })[effect]
  if (draft && !range) return
  const extra = clip.studioFxBlocks ?? []
  let id = previous?.id
  if (!previous && range && clip.studioFxRanges?.[effect]) {
    if (extra.length >= TRACK_BLOCK_LIMIT) return
    id = crypto.randomUUID()
    updated.studioFxBlocks = [...extra, { id, effect, range }]
  } else if (id) {
    const next = extra.flatMap((block) =>
      block.id !== id ? [block] : range ? [{ ...block, range }] : []
    )
    if (next.length) updated.studioFxBlocks = next
    else delete updated.studioFxBlocks
  } else {
    const next = { ...clip.studioFxRanges }
    if (range) next[effect] = range
    else delete next[effect]
    if (Object.keys(next).length) updated.studioFxRanges = next
    else delete updated.studioFxRanges
  }
  return { updated, key: range ? sampleBlockKey({ effect, id, range }) : '' }
}

// Same-effect regions share a lane. Snap to the next gap and shorten only
// at its right boundary. Different lanes can freely overlap each other.
export function sampleBlockGap(
  blocks: SampleBlock[],
  start: number,
  width: (at: number) => number,
  duration: number
) {
  const min = Math.min(0.05 / duration, 1)
  const gaps: { start: number; end: number }[] = []
  let left = 0
  for (const { range } of blocks) {
    if (range.start - left >= min) gaps.push({ start: left, end: range.start })
    left = Math.max(left, range.end)
  }
  if (1 - left >= min) gaps.push({ start: left, end: 1 })
  const gap = gaps.find((g) => g.end - Math.max(start, g.start) >= min) ?? gaps[0]
  if (!gap) return
  const at = gap.end - start >= min ? Math.max(gap.start, start) : gap.start
  return { start: at, end: Math.min(gap.end, at + Math.max(min, width(at))) }
}
export function boundSampleBlock(
  siblings: SampleBlock[],
  current: SampleBlock,
  range: StudioFxRange
) {
  const index = siblings.indexOf(current)
  const left = siblings[index - 1]?.range.end ?? 0
  const right = siblings[index + 1]?.range.start ?? 1
  const width = range.end - range.start
  const previous = current.range
  if (Math.abs(width - (previous.end - previous.start)) < 1e-8 && width <= right - left) {
    const start = Math.max(left, Math.min(right - width, range.start))
    return { ...range, start, end: start + width }
  }
  const start = Math.max(left, range.start)
  const end = Math.min(right, range.end)
  return end > start ? { ...range, start, end } : previous
}
