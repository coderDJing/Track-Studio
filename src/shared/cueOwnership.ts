import type { ISongHotCue, ISongMemoryCue } from '../types/globals'
import { normalizeSongHotCues } from './hotCues'
import { normalizeSongMemoryCues } from './memoryCues'
import type { CueGenerationResult } from './cueGenerator'

export type CuePair = { hotCues: ISongHotCue[]; memoryCues: ISongMemoryCue[] }
export const cuePair = (value?: Partial<CuePair> | null): CuePair => ({
  hotCues: normalizeSongHotCues(value?.hotCues),
  memoryCues: normalizeSongMemoryCues(value?.memoryCues)
})

type Cue = ISongHotCue | ISongMemoryCue

// Keep the original normalized values with the point. Even editors that preserve source
// when moving a point cannot accidentally make a user edit eligible for replacement.
const stamp = (cue: Cue) => {
  const [point] = 'slot' in cue ? normalizeSongHotCues([cue]) : normalizeSongMemoryCues([cue])
  if (!point) return ''
  return 'frkb-template:v1:' + JSON.stringify({ ...point, source: undefined })
}

export const isUneditedTemplateCue = (cue: Cue) =>
  !!cue.source && cue.source.startsWith('frkb-template:v1:') && cue.source === stamp(cue)

export function tagCueOwnership(result: CueGenerationResult): CuePair {
  const additions = result.rows.filter((row) => row.status === 'ready')
  const hotSlots = new Set(additions.map((row) => row.hotCue?.slot))
  const memory = new Set(additions.flatMap((row) => (row.memoryCue ? [stamp(row.memoryCue)] : [])))
  return {
    hotCues: result.hotCues.map((cue) =>
      cue.source === 'frkb-template' && hotSlots.has(cue.slot)
        ? { ...cue, source: stamp(cue) }
        : cue
    ),
    memoryCues: result.memoryCues.map((cue) =>
      cue.source === 'frkb-template' && memory.has(stamp(cue))
        ? { ...cue, source: stamp(cue) }
        : cue
    )
  }
}

export const sameCues = (a: CuePair, b: CuePair) =>
  JSON.stringify(cuePair(a)) === JSON.stringify(cuePair(b))

// A deck may only append generated points. Batch replacement and undo are computed
// from a fresh read in the main process, never from renderer-supplied replacement data.
export const isAdditiveCueChange = (before: CuePair, after: CuePair) => {
  function valid(original: Cue[], changed: Cue[]) {
    const keys = new Set(original.map((cue) => JSON.stringify(cue)))
    for (const cue of changed) {
      if (!keys.delete(JSON.stringify(cue)) && !isUneditedTemplateCue(cue)) return false
    }
    return keys.size === 0
  }
  return valid(before.hotCues, after.hotCues) && valid(before.memoryCues, after.memoryCues)
}
