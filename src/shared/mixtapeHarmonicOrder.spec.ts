import { describe, expect, it } from 'vitest'
import {
  defaultMixtapeOrderOptions,
  orderMixtapeGroups,
  orderTempoJoin,
  orderBpmTolerance
} from './mixtapeHarmonicOrder'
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
  it('separates tempo direction from energy and accepts both free endpoints', () => {
    const songs = groups([125, 132, 116, 127], Array(4).fill('8A'))
    const opts = { ...defaultMixtapeOrderOptions, keepFirst: false }
    const asc = orderMixtapeGroups(songs, 'steady', { ...opts, tempoDirection: 'ascending' })
    const desc = orderMixtapeGroups(songs, 'steady', { ...opts, tempoDirection: 'descending' })
    expect(asc.order).toEqual([2, 0, 3, 1])
    expect(desc.order).toEqual([1, 3, 0, 2])
    expect(asc.cost(asc.order)).toBeLessThan(asc.cost(desc.order))
  })
  it('keeps descending after a pinned opener below all remaining tempos', () => {
    const songs = groups([120, 132, 124], ['8A', '10A', '9A'])
    const result = orderMixtapeGroups(songs, 'steady', {
      ...defaultMixtapeOrderOptions,
      tempoDirection: 'descending',
      keyPriority: 0.15,
      harmony: 'mood'
    })
    expect(result.order).toEqual([0, 1, 2])
    const free = orderMixtapeGroups(songs, 'steady', {
      ...defaultMixtapeOrderOptions,
      keepFirst: false,
      tempoDirection: 'descending',
      keyPriority: 0.15
    })
    expect(free.order).toEqual([1, 2, 0])
  })
  it('accounts for the exit of a locked group, using the same grid bpm as the preview', () => {
    const [a, b, c, d] = groups([130, 110, 128, 108], Array(4).fill('8A'))
    const opts = {
      ...defaultMixtapeOrderOptions,
      tempoDirection: 'ascending' as const,
      keyPriority: 1
    }
    const linked = [a[0], { ...b[0], sourceBpm: 106 }]
    const plan = orderMixtapeGroups([linked, c, d], 'steady', opts)
    expect(plan.order).toEqual([0, 2, 1])
    expect(orderMixtapeGroups([linked, c, d], 'steady', { ...opts, keepLast: true }).order).toEqual(
      [0, 1, 2]
    )
  })
  it('treats a BPM target as an inclusive soft constraint and ignores missing tempos', () => {
    const opts = { ...defaultMixtapeOrderOptions, keyPriority: 0.15 }
    expect(orderBpmTolerance(0.5)).toBeUndefined()
    expect(orderBpmTolerance(opts.keyPriority)).toBe(4)
    expect(orderTempoJoin(undefined, 110, opts)).toBeUndefined()
    expect(orderTempoJoin(120, 124, opts)?.cost).toBe(0)
    expect(orderTempoJoin(120, 115, opts)?.excess).toBe(1)
    const songs = groups([120, 128, 124], Array(3).fill('8A'))
    expect(orderMixtapeGroups(songs, 'steady', opts).order).toEqual([0, 2, 1])
  })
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

  it('shapes energy into a center-late peak arch while honoring keepFirst and keepLast', () => {
    const songs = groups(
      [124, 124, 124, 124, 124],
      ['8A', '8A', '8A', '8A', '8A'],
      [2, 13, 6, 9, 3]
    )
    const plan = orderMixtapeGroups(songs, 'steady', {
      ...defaultMixtapeOrderOptions,
      keepFirst: true,
      keepLast: true,
      energyWeight: 1,
      keyPriority: 0,
      energyArc: 'peak'
    })
    expect(plan.order[0]).toBe(0)
    expect(plan.order.at(-1)).toBe(4)
    expect(plan.order.indexOf(1)).toBeGreaterThanOrEqual(2)
    expect(plan.order.indexOf(1)).toBeLessThanOrEqual(3)
  })
})
