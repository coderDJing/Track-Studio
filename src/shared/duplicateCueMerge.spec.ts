import { describe, expect, it } from 'vitest'
import { normalizeSongHotCues } from './hotCues'
import { normalizeSongMemoryCues } from './memoryCues'
import { planDuplicateCues, type CueMember } from './duplicateCueMerge'

const member = (name: string, hot: unknown = [], memory: unknown = []): CueMember => ({
  filePath: name,
  fileName: name,
  cues: { hotCues: normalizeSongHotCues(hot), memoryCues: normalizeSongMemoryCues(memory) }
})

describe('duplicate cue decisions', () => {
  it('compares all cue data, combines identical copies and keeps loop metadata', () => {
    const different = { slot: 0, sec: 1, isLoop: true, loopEndSec: 4, color: '#ff0000' }
    const memory = { sec: 7, comment: 'drop' }
    const rows = [
      member('keeper', [{ ...different, color: '#ffffff' }]),
      member('source', [different], [memory]),
      member('again', [different], [memory])
    ]
    const plan = planDuplicateCues(rows)
    expect(plan.conflicts).toHaveLength(1)
    expect(plan.additions).toHaveLength(1)
    expect(plan.conflicts[0].currentPoint).toEqual({ member: 0, kind: 'hotCues', index: 0 })
    expect(plan.conflicts[0].incomingPoint).toEqual({ member: 1, kind: 'hotCues', index: 0 })
    expect(plan.additions[0].point).toEqual({ member: 1, kind: 'memoryCues', index: 0 })
    expect(plan.unresolved).toBe(true)
    const id = plan.conflicts[0].id
    expect(planDuplicateCues(rows, { [id]: 'keep' }).cues.hotCues[0].color).toBe('#ffffff')
    expect(planDuplicateCues(rows, { [id]: 'replace' }).cues.hotCues[0].color).toBe('#ff0000')
    const combined = planDuplicateCues(rows, { [id]: 'free' })
    expect(combined.cues.hotCues.map((c) => [c.slot, c.loopEndSec])).toEqual([
      [0, 4],
      [1, 4]
    ])
    expect(combined.cues.memoryCues).toHaveLength(1)
  })
  it('reserves slots used by later copies and flags memory metadata conflicts', () => {
    const rows = [
      member('k', [{ slot: 0, sec: 0 }], [{ sec: 2, comment: 'one' }]),
      member('s', [{ slot: 0, sec: 8 }], [{ sec: 2, comment: 'two' }]),
      member('later', [{ slot: 1, sec: 2 }])
    ]
    const [hot, memory] = planDuplicateCues(rows).conflicts
    expect(hot.free).toBe(2)
    expect(memory.free).toBeUndefined()
    expect(
      planDuplicateCues(rows, { [hot.id]: 'free', [memory.id]: 'replace' }).cues.memoryCues[0]
        .comment
    ).toBe('two')
  })

  it('asks which Engine cue to keep when both recordings use the same address', () => {
    const engineCue = { kind: 'main' }
    const rows = [
      member('keeper', [], [{ engineCue, sec: 1 }]),
      member(
        'copy',
        [],
        [
          { engineCue, sec: 2 },
          { sec: 1, comment: 'Independent cue' }
        ]
      )
    ]
    const plan = planDuplicateCues(rows)
    expect(plan.conflicts).toHaveLength(1)
    expect(plan.unresolved).toBe(true)
    expect(plan.additions.map(({ cue }) => cue.comment)).toEqual(['Independent cue'])
    const chosen = planDuplicateCues(rows, { [plan.conflicts[0].id]: 'replace' })
    expect(chosen.cues.memoryCues).toMatchObject([
      { sec: 1, comment: 'Independent cue' },
      { sec: 2, engineCue }
    ])
  })
})
