import { expect, it } from 'vitest'
import { compatibleKeys, harmonyMove, harmonyDistance } from './mixtapeHarmony'
import { orderMixtapeGroups, defaultMixtapeOrderOptions } from './mixtapeHarmonicOrder'
import { isHarmonicMixCompatible } from './keyDisplay'
it('compares all eight moves from an A minor source and preserves direction', () => {
  expect(compatibleKeys('Am', 'mood')).toEqual(['8A', '8B', '7A', '9A', '10A', '7B', '3A', '11B'])
  expect(harmonyMove('8A', '10A')).toBe('distant')
  expect(harmonyMove('8A', '10A', 'mood')).toBe('energy')
  expect(harmonyMove('10A', '8A', 'mood')).toBe('distant')
  expect(harmonyMove('8A', '7B', 'mood')).toBe('diagonal')
  expect(harmonyMove('11B', '8A', 'mood')).toBe('parallel')
  expect(harmonyMove('12A', '1A')).toBe('boost')
  expect(harmonyMove('1A', '12A')).toBe('drop')
  expect(harmonyMove('', '8A')).toBeUndefined()
})
it('safe matches agree with library compatibility, and reverse lookups are exact', () => {
  const wheel = Array.from({ length: 12 }, (_, i) => [i + 1 + 'A', i + 1 + 'B']).flat()
  for (const to of wheel) {
    const preceding = compatibleKeys(to, 'mood', true)
    for (const from of wheel) {
      expect(harmonyMove(from, to) !== 'distant').toEqual(isHarmonicMixCompatible(from, to))
      expect(preceding.includes(from)).toBe(harmonyDistance(from, to, 'mood') < 3)
    }
  }
})
it('prefers a two-step energy boost over a distant join when proposing an order', () => {
  const groups = ['8A', '4A', '10A'].map((key, i) => [
    { key, id: String(i), bpm: 120, setItemId: String(i), title: String(i), artist: '', genre: '' }
  ])
  const settings = {
    ...defaultMixtapeOrderOptions,
    keyPriority: 1,
    energyWeight: 0,
    harmony: 'mood' as const
  }
  const planned = orderMixtapeGroups(groups, 'steady', settings)
  expect(planned.order[0]).toBe(0)
  expect(planned.order[1]).toBe(2)
})
