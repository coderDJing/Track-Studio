import { describe, expect, it } from 'vitest'
import { defaultMixtapeOrderOptions, orderMixtapeGroups } from './mixtapeHarmonicOrder'
const groups = (bpms: number[], keys: string[], energies?: number[]) =>
  bpms.map((bpm, i) => [
    {
      id: String(i),
      setItemId: String(i),
      title: String(i),
      artist: '',
      genre: '',
      bpm,
      key: keys[i],
      energyScore: energies?.[i],
      energyAlgorithmVersion: 5
    }
  ])

function permutations(items: number[]): number[][] {
  if (!items.length) return [[]]
  return items.flatMap((item, i) =>
    permutations(items.filter((_, j) => i !== j)).map((tail) => [item, ...tail])
  )
}

describe('Mixtape auto-order options', () => {
  const tracks = groups(
    [128, 92, 110, 140, 132],
    ['8A', '2B', '4A', '8B', '8A'],
    [60, 95, 12, 30, 50]
  )
  for (const keepFirst of [false, true])
    for (const keepLast of [false, true]) {
      it(`minimizes full join and energy costs with keepFirst=${keepFirst}, keepLast=${keepLast}`, () => {
        const { original, order, cost } = orderMixtapeGroups(tracks, 'raise', {
          ...defaultMixtapeOrderOptions,
          keepFirst,
          keepLast
        })
        const legal = permutations(original).filter(
          (seq) => (!keepFirst || seq[0] === 0) && (!keepLast || seq.at(-1) === tracks.length - 1)
        )
        expect(legal).toContainEqual(order)
        expect(cost(order)).toBe(Math.min(...legal.map(cost)))
      })
    }
  it('changes the suggested joins with the key/tempo balance and ignores energy at zero', () => {
    const songs = groups([100, 101, 115, 116], ['8A', '3A', '8A', '3A'])
    const plan = (keyPriority: number) =>
      orderMixtapeGroups(songs, 'steady', {
        ...defaultMixtapeOrderOptions,
        keyPriority,
        energyWeight: 0
      }).order
    expect(plan(0)).toEqual([0, 1, 2, 3])
    expect(plan(1)[1]).toBe(2)
    const energy = groups(Array(5).fill(120), Array(5).fill('8A'), [60, 90, 10, 75, 25])
    const options = { ...defaultMixtapeOrderOptions, keepFirst: false, energyWeight: 0 }
    expect(orderMixtapeGroups(energy, 'raise', options).order).toEqual([0, 1, 2, 3, 4])
    expect(orderMixtapeGroups(energy, 'raise', { ...options, energyWeight: 1 }).order).toEqual([
      2, 4, 0, 3, 1
    ])
  })
  it('retains the locked last group and counts its incoming join on the large-set search path', () => {
    const songs = Array.from({ length: 27 }, (_, i) =>
      tracks[(i * 3) % 5].map((t) => ({ ...t, id: String(i), setItemId: String(i) }))
    )
    songs[26].push({ ...songs[26][0], id: 'closing', setItemId: 'closing' })
    for (const keepFirst of [false, true]) {
      const { order, original, cost } = orderMixtapeGroups(songs, 'raise', {
        ...defaultMixtapeOrderOptions,
        keepLast: true,
        keepFirst
      })
      expect(order.at(-1)).toBe(26)
      if (keepFirst) expect(order[0]).toBe(0)
      expect([...order].sort((a, b) => a - b)).toEqual(original)
      expect(cost(order)).toBeLessThanOrEqual(cost(original))
    }
  })
})
