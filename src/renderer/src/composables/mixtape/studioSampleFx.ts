import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import {
  studioTransitionEffects,
  type StudioFxRanges,
  type StudioFxRange,
  type StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'
import { insertFxEdge } from './studioFilterMotion'
import { defaultFxCurve, renderStudioFxWindow, withStudioFxTail } from './studioTransitionFxPlan'
import { masterClock } from './timelineBeatNavigation'
export function sampleFxScope(clip: MixtapeSampleClip, duration: number, bpm = 120) {
  const start = clip.startSec
  const rate = (bpm > 0 ? bpm : 120) / 60
  return {
    start,
    end: start + duration,
    trackId: 'sample:' + clip.id,
    clock: masterClock() ?? {
      beatAt: (sec: number) => (sec - start) * rate,
      timeAt: (beat: number) => start + beat / rate
    }
  }
}
export type SampleFxScope = ReturnType<typeof sampleFxScope>
export type SampleBlock = { id?: string; effect: StudioTransitionEffect; range: StudioFxRange }
export function visibleSampleBlocks(clip: MixtapeSampleClip, scope: SampleFxScope) {
  const result: SampleBlock[] = []
  const { clock, start, end } = scope
  const duration = end - start
  if (duration <= 0) return result
  const all: SampleBlock[] = studioTransitionEffects.flatMap((effect) => {
    const range = clip.studioFxRanges?.[effect]
    return range ? [{ effect, range }] : []
  })
  for (const { id, effect, range } of [...all, ...(clip.studioFxBlocks ?? [])]) {
    const left = range.start - clip.sourceStartSec,
      right = range.end - clip.sourceStartSec
    const a = Math.max(0, left),
      b = Math.min(duration, right)
    if (b - a < 1e-7) continue
    const base = clock.beatAt(start + left)
    const length = clock.beatAt(start + right) - base
    if (!(length > 0)) continue
    const from = Math.max(0, (clock.beatAt(start + a) - base) / length)
    const to = Math.min(1, (clock.beatAt(start + b) - base) / length)
    if (!(to > from)) continue
    const original = range.curve ?? defaultFxCurve(effect, length)
    let curve = original
    if (from !== 0 || to !== 1) {
      const cut = original.slice()
      const withQ = effect === 'filter' && original.some((p) => p.q !== undefined)
      insertFxEdge(cut, from, withQ)
      insertFxEdge(cut, to, withQ)
      curve = cut
        .filter((p) => p.at >= from && p.at <= to)
        .map((p) => ({ ...p, at: (p.at - from) / (to - from) }))
      delete curve.at(-1)!.bend
    }
    result.push({ id, effect, range: { ...range, start: a / duration, end: b / duration, curve } })
  }
  return result.sort((a, b) => a.range.start - b.range.start)
}
export function visibleSampleFx(clip: MixtapeSampleClip, scope: SampleFxScope) {
  const result: StudioFxRanges = {}
  for (const { effect, range } of visibleSampleBlocks(clip, scope)) result[effect] ??= range
  return result
}
function sampleFxWindows(scope: SampleFxScope, blocks: SampleBlock[]) {
  const { clock, start, end } = scope
  return blocks.map(({ id, effect, range }) => {
    const from = start + (end - start) * range.start
    const to = start + (end - start) * range.end
    const window = renderStudioFxWindow(clock, from, to, [effect], true, { [effect]: range })
    if (id) window.blockId = id
    return window
  })
}
export function sampleFxAudio(clip: MixtapeSampleClip, duration: number, bpm = 120) {
  if ((!clip.studioFxRanges && !clip.studioFxBlocks?.length) || !duration) return
  const scope = sampleFxScope(clip, duration, bpm)
  const studioFx = sampleFxWindows(scope, visibleSampleBlocks(clip, scope))
  return withStudioFxTail({ startSec: scope.start, duration, bpm, studioFx, effectTailSec: 0 })
}
