import { expect, it } from 'vitest'
import {
  findTransitionLevelDrop,
  measureBeatLevels,
  transitionBeatIntervals
} from './transitionLevels'

const levels = (values: number[], first = -3) => values.map((db, i) => ({ db, beat: i + first }))

it('reports beats 5–8 when the mixed output dips for four beats', () => {
  expect(
    findTransitionLevelDrop(levels([...Array(8).fill(-12), ...Array(4).fill(-20), -12]))
  ).toEqual({ kind: 'drop', first: 5, last: 8 })
})

it('counts drops at the entrance against the pre-roll and ignores single-beat dips', () => {
  expect(findTransitionLevelDrop(levels([-10, -10, -10, -10, -25, -25]))).toEqual({
    kind: 'drop',
    first: 1,
    last: 2
  })
  expect(findTransitionLevelDrop(levels([-10, -10, -10, -10, -10, -25, -10]))).toEqual({
    kind: 'clear'
  })
})

it('distinguishes a steady mix, silence and a short overlap', () => {
  expect(findTransitionLevelDrop(levels(Array(8).fill(-12)))).toEqual({ kind: 'clear' })
  expect(findTransitionLevelDrop(levels(Array(8).fill(-120)))).toEqual({ kind: 'insufficient' })
  expect(findTransitionLevelDrop(levels([-12, -12, -12, -12, -22]))).toEqual({
    kind: 'insufficient'
  })
})

it('skips partial beats at either boundary and measures both channels before averaging', () => {
  const bins = transitionBeatIntervals((offset) => 2 + offset * 0.5, 1.2, 3.3)
  expect(bins.map((bin) => bin.beat)).toEqual([0, 1, 2])
  const audio = {
    length: 6,
    sampleRate: 4,
    numberOfChannels: 2,
    getChannelData: (ch: number) => new Float32Array(6).fill(ch ? -0.5 : 0.5)
  }
  const measured = measureBeatLevels(audio, 1.5, bins)
  for (const { db } of measured) expect(db).toBeCloseTo(-6.02, 2)
})
