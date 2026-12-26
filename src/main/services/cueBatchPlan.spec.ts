// pnpm exec vitest run src/main/services/cueBatchPlan.spec.ts
import { describe, expect, it } from 'vitest'
import type { ISongInfo } from '../../types/globals'
import type { CueMode } from '../../shared/cueBatch'
import { generateCues } from '../../shared/cueGenerator'
import {
  cuePair,
  isAdditiveCueChange,
  isUneditedTemplateCue,
  sameCues,
  tagCueOwnership
} from '../../shared/cueOwnership'
import {
  BUILTIN_CUE_TEMPLATES,
  createCuePosition,
  createCueRule,
  createCueTemplate,
  type CueRule,
  type CueTemplate
} from '../../shared/cueTemplates'
import { planCueBatch } from './cueBatchPlan'

const track: ISongInfo = {
  filePath: 'fixture.wav',
  fileName: 'fixture.wav',
  fileFormat: 'wav',
  cover: null,
  title: undefined,
  artist: undefined,
  album: undefined,
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined,
  duration: '05:20',
  bpm: 120,
  firstBeatMs: 0,
  downbeatBeatOffset: 0
}

function bar(offset: number, loopBeats?: number): CueRule {
  return {
    ...createCueRule(),
    position: { ...createCuePosition('start'), offset },
    loopBeats
  }
}

function template(shift = 0): CueTemplate {
  const preset = createCueTemplate('test', 'Test')
  preset.hot[0] = bar(4 + shift)
  preset.hot[1] = bar(8 + shift, 8)
  preset.memory = [bar(4 + shift), bar(10 + shift, 16)]
  return preset
}

function plan(
  song: ISongInfo = track,
  mode: CueMode = 'fill',
  preset = template(),
  identity = 'version-1'
) {
  return planCueBatch(song, identity, { template: preset, mode })
}

describe('template Cue ownership', () => {
  it('only marks newly generated points, preserving imported and manually entered data', () => {
    const original = cuePair({
      hotCues: [{ slot: 0, sec: 55, source: 'rekordbox', color: '#aabbcc', comment: 'custom' }],
      memoryCues: [{ sec: 14, comment: 'manual' }]
    })
    const song = { ...track, ...original }
    const before = structuredClone(song)
    const generated = generateCues({ song, template: template() })
    const tagged = cuePair(tagCueOwnership(generated))
    expect(song).toEqual(before)
    expect(tagged.hotCues.map(isUneditedTemplateCue)).toEqual([false, true])
    expect(tagged.memoryCues.map(isUneditedTemplateCue)).toEqual([true, false, true])
    expect(tagged.hotCues[0]).toEqual(original.hotCues[0])
    expect(tagged.memoryCues[1]).toEqual(original.memoryCues[0])
    expect(isAdditiveCueChange(original, tagged)).toBe(true)
    expect(isAdditiveCueChange(original, cuePair(generated))).toBe(false)
    expect(isAdditiveCueChange(original, { ...tagged, hotCues: tagged.hotCues.slice(1) })).toBe(
      false
    )
    expect(isAdditiveCueChange(original, { ...tagged, memoryCues: [] })).toBe(false)
  })

  it('checks original normalized values after reload, including comments and native loop metadata', () => {
    const { next } = plan()
    const saved = cuePair(JSON.parse(JSON.stringify(next)))
    expect(sameCues(saved, next)).toBe(true)
    expect(saved.hotCues.every(isUneditedTemplateCue)).toBe(true)
    expect(saved.memoryCues.every(isUneditedTemplateCue)).toBe(true)
    const [hot, loop] = saved.hotCues
    const [memory, memoryLoop] = saved.memoryCues
    for (const edited of [
      { ...hot, sec: 12 },
      { ...hot, slot: 7 },
      { ...hot, label: 'Custom' },
      { ...hot, source: 'rekordbox' },
      { ...hot, color: '#123456' },
      { ...loop, loopEndSec: 30 },
      { ...loop, loopNumerator: 16 },
      { ...memory, comment: 'Keep' },
      { ...memoryLoop, activeLoop: true },
      { ...memoryLoop, isLoop: false }
    ]) {
      expect(isUneditedTemplateCue(edited)).toBe(false)
    }
    expect(isAdditiveCueChange(cuePair(), { ...saved, hotCues: [{ ...hot, sec: 12 }] })).toBe(false)
  })
})

describe('batch Cue plans', () => {
  it('is deterministic for a song, and bound to the audio identity, original points and SET item', () => {
    const song = { ...track, setItemId: 'one' }
    const first = plan(song)
    expect(first.preview).toMatchObject({
      status: 'ready',
      added: 4,
      removed: 0,
      fallback: 0,
      missing: [],
      points: [
        { name: 'A', sec: 8 },
        { name: 'B', sec: 16, end: 20 },
        { name: 'M', sec: 8 },
        { name: 'M', sec: 20, end: 28 }
      ]
    })
    expect(first.preview.signature).toBeTruthy()
    expect(plan(song)).toEqual(first)
    for (const other of [
      plan({ ...song, setItemId: 'two' }),
      plan(track),
      plan({ ...song, filePath: 'other.wav' }),
      plan({ ...song, memoryCues: [{ sec: 64 }] }),
      plan(song, 'fill', template(1)),
      plan(song, 'fill', template(), 'version-2')
    ])
      expect(other.preview.signature).not.toBe(first.preview.signature)
  })

  it('does not duplicate points when repeated, in any mode', () => {
    const { next } = plan()
    for (const mode of ['skip', 'fill', 'update'] as const) {
      const second = plan({ ...track, ...next }, mode)
      expect(second.preview).toMatchObject({ status: 'unchanged', added: 0, removed: 0 })
      expect(second.preview.signature).toBeUndefined()
      expect(second.next).toEqual(next)
    }
  })

  it('skips a whole song with existing cues if requested, otherwise fills only available targets', () => {
    const song = {
      ...track,
      hotCues: [{ slot: 1, sec: 48, source: 'rekordbox', isLoop: true, loopEndSec: 64 }]
    }
    const skipped = plan(song, 'skip')
    expect(skipped.preview).toMatchObject({ status: 'unchanged', reasons: ['occupied'] })
    expect(skipped.next).toEqual(cuePair(song))
    expect(plan({ ...track, memoryCues: [{ sec: 1 }] }, 'skip').preview.signature).toBeUndefined()
    for (const mode of ['fill', 'update'] as const) {
      const result = plan(song, mode)
      expect(result.preview).toMatchObject({
        status: 'partial',
        added: 3,
        removed: 0,
        reasons: ['occupied']
      })
      expect(result.next.hotCues[1]).toMatchObject(song.hotCues[0])
      expect(isAdditiveCueChange(cuePair(song), result.next)).toBe(true)
    }
  })

  it('updates untouched template slots and Loops while retaining manual changes to both Cue types', () => {
    const before = plan().next
    before.hotCues[0].sec = 9
    before.memoryCues[0].comment = 'keep this'
    const song = { ...track, ...before }
    const result = plan(song, 'update', template(1))
    expect(result.preview).toMatchObject({
      status: 'partial',
      added: 3,
      removed: 2,
      reasons: ['occupied']
    })
    expect(result.next.hotCues[0]).toEqual(before.hotCues[0])
    expect(result.next.hotCues[1]).toMatchObject({ slot: 1, sec: 18, loopEndSec: 22 })
    expect(result.next.memoryCues[0]).toEqual(before.memoryCues[0])
    expect(result.next.memoryCues[1]).toMatchObject({ sec: 10, isLoop: false })
    expect(result.next.memoryCues[2]).toMatchObject({ sec: 22, loopEndSec: 30 })
    expect(isAdditiveCueChange(before, result.next)).toBe(false)
  })

  it('keeps disabled slots and unrelated Memory points during a Hot-only update', () => {
    const before = plan().next
    const preset = template(1)
    preset.hot[1].enabled = false
    preset.memory = []
    const result = plan({ ...track, ...before }, 'update', preset)
    expect(result.preview).toMatchObject({ status: 'ready', added: 1, removed: 1 })
    expect(result.next.hotCues[1]).toEqual(before.hotCues[1])
    expect(result.next.memoryCues).toEqual(before.memoryCues)
  })

  it('avoids accumulating old Memory points when only some rules can be updated', () => {
    const preset = createCueTemplate('mixed', 'Mixed')
    preset.memory = [bar(4), createCueRule()]
    const before = plan(track, 'update', preset).next
    expect(before.memoryCues.map((cue) => cue.sec)).toEqual([8])
    for (const offset of [6, 8]) {
      preset.memory[0] = bar(offset)
      const result = plan({ ...track, ...before }, 'update', preset)
      expect(result.preview).toMatchObject({
        status: 'missing',
        memoryPreserved: true,
        points: [],
        added: 0,
        removed: 0,
        missing: ['structure']
      })
      expect(result.preview.signature).toBeUndefined()
      expect(result.next).toEqual(before)
    }
    preset.memory[1] = bar(10)
    const complete = plan({ ...track, ...before }, 'update', preset)
    expect(complete.preview).toMatchObject({ status: 'ready', added: 2, removed: 1 })
    expect(complete.preview.memoryPreserved).toBeUndefined()
    expect(complete.next.memoryCues.map((cue) => cue.sec)).toEqual([16, 20])
  })

  it('previews only changed Hot pads when a partial Memory update is held', () => {
    const before = plan().next
    const preset = template(1)
    preset.memory[0] = { ...createCueRule(), fallback: bar(6).position }
    preset.memory[1] = createCueRule()
    const result = plan({ ...track, ...before }, 'update', preset)
    expect(result.preview).toMatchObject({
      status: 'partial',
      memoryPreserved: true,
      added: 2,
      removed: 2,
      fallback: 0,
      points: [
        { name: 'A', sec: 10 },
        { name: 'B', sec: 18, end: 22 }
      ]
    })
    expect(result.preview.signature).toBeTruthy()
    expect(result.next.memoryCues).toEqual(before.memoryCues)
    expect(result.next.hotCues.map((cue) => cue.sec)).toEqual([10, 18])
  })

  it('keeps unresolved Hot and Memory points and distinguishes missing analysis from unavailable references', () => {
    const before = plan().next
    const preset = template(1)
    preset.hot[1] = createCueRule()
    preset.memory = [createCueRule()]
    const unresolved = plan({ ...track, ...before }, 'update', preset)
    expect(unresolved.preview).toMatchObject({
      status: 'partial',
      added: 1,
      removed: 1,
      reasons: ['structure'],
      missing: ['structure']
    })
    expect(unresolved.next.hotCues[1]).toEqual(before.hotCues[1])
    expect(unresolved.next.memoryCues).toEqual(before.memoryCues)
    const missing = plan({ ...track, firstBeatMs: undefined }, 'fill', BUILTIN_CUE_TEMPLATES[0])
    expect(missing.preview).toMatchObject({
      status: 'missing',
      added: 0,
      missing: ['grid', 'structure']
    })
    expect(missing.preview.signature).toBeUndefined()
    const alternate = plan(track, 'fill', BUILTIN_CUE_TEMPLATES[0])
    expect(alternate.preview).toMatchObject({
      status: 'partial',
      added: 2,
      fallback: 1,
      missing: ['structure']
    })
    expect(alternate.next.hotCues.at(-1)).toMatchObject({ slot: 7, sec: 256 })
  })

  it('does not collide with an old slot retained because the replacement lacked a reference', () => {
    const before = plan().next
    const preset = template()
    preset.hot[0] = bar(8)
    preset.hot[1] = createCueRule()
    preset.memory = []
    const result = plan({ ...track, ...before }, 'update', preset)
    expect(result.preview.signature).toBeUndefined()
    expect(result.next).toEqual(before)
  })
})
