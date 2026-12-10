import { expect, it } from 'vitest'
import { analysisBaseline, mergeSetAnalysis } from './analysisMerge'

const cue = (slot: number, sec: number) => ({ slot, sec })
const base = { bpm: 120, hotCues: [cue(0, 16)], memoryCues: [] }
const merge = (local: object, cloud: object) =>
  mergeSetAnalysis(analysisBaseline(base), { ...base, ...local }, { ...base, ...cloud })

it('keeps the office Cue with an independent home analysis or offline pad edit', () => {
  expect(merge({ bpm: 121 }, { hotCues: [cue(0, 32)] })).toMatchObject({
    data: { bpm: 121, hotCues: [cue(0, 32)] },
    conflicts: []
  })
  expect(merge({ hotCues: [cue(0, 16), cue(3, 60)] }, { hotCues: [cue(0, 32)] })).toMatchObject({
    data: { hotCues: [cue(0, 32), cue(3, 60)] },
    conflicts: []
  })
})

it('preserves a clear, distinguishes absent cues, and detects clear versus a new slot', () => {
  expect(merge({ bpm: 121 }, { hotCues: [] }).data.hotCues).toEqual([])
  expect(merge({ hotCues: undefined }, { hotCues: [cue(0, 32)] }).data.hotCues).toEqual([
    cue(0, 32)
  ])
  expect(
    merge({ hotCues: [] }, { hotCues: [cue(0, 16), cue(3, 60)] }).conflicts.map((c) => c.field)
  ).toEqual(['hotCue.3'])
})

it('ignores legacy pad defaults introduced by editing a different slot', () => {
  const result = merge(
    { hotCues: [{ ...cue(0, 16), label: 'A', isLoop: false }, cue(3, 60)] },
    { hotCues: [cue(0, 32)] }
  )
  expect(result.conflicts).toEqual([])
  expect(result.data.hotCues).toEqual([cue(0, 32), cue(3, 60)])
})

it('distinguishes removing the last pad from replacing the entire layout', () => {
  const addition = { hotCues: [cue(0, 16), cue(3, 60)], setSyncHotCueEdit: 'slots' }
  expect(merge({ hotCues: [], setSyncHotCueEdit: 'slots' }, addition)).toMatchObject({
    data: { hotCues: [cue(3, 60)] },
    conflicts: []
  })
  expect(
    merge({ hotCues: [cue(1, 20)], setSyncHotCueEdit: 'replacement' }, addition).conflicts.map(
      (c) => c.field
    )
  ).toEqual(['hotCue.3'])
})

it('asks only about the divergent slot, preserving other edits with either decision', () => {
  const local = { ...base, hotCues: [cue(0, 24), cue(3, 60)] }
  const cloud = { ...base, hotCues: [cue(0, 32)], memoryCues: [{ sec: 40 }] }
  for (const choice of ['local', 'cloud'] as const) {
    const result = mergeSetAnalysis(analysisBaseline(base), local, cloud, () => choice)
    expect(result.conflicts.map((c) => c.field)).toEqual(['hotCue.0'])
    expect(result.data).toMatchObject({
      hotCues: [cue(0, choice === 'local' ? 24 : 32), cue(3, 60)],
      memoryCues: [{ sec: 40 }]
    })
  }
})
