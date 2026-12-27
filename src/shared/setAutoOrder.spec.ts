// Run: pnpm exec vitest run src/shared/setAutoOrder.spec.ts
import { describe, expect, it } from 'vitest'
import {
  buildSetAutoOrder,
  buildSetAutoOrderPlans,
  buildSetRangeOrder,
  getSetOrderTempoHints,
  getSetRangeEligibility,
  compareOrderPair,
  orderKeyDistance,
  readOrderTrack,
  resolveOrderTrackTempos,
  SET_AUTO_ORDER_MODES,
  SET_AUTO_ORDER_PRIORITIES
} from './setAutoOrder'

import { searchSetOrder } from './setAutoOrderSearch'

type Song = Parameters<typeof buildSetAutoOrder>[0][number]
const track = (setItemId: string, fields: Partial<Song> = {}): Song => ({
  setItemId,
  title: setItemId,
  energyAlgorithmVersion: 11,
  bpm: 125,
  key: '8A',
  artist: undefined,
  genre: undefined,
  ...fields
})

describe('buildSetAutoOrder', () => {
  it('keeps the opener and moves the higher-energy track later at the same tempo and key', () => {
    const songs = [
      track('opening', { energyScore: 45 }),
      track('peak', { energyScore: 85 }),
      track('warm', { energyScore: 50 })
    ]

    expect(buildSetAutoOrder(songs)).toEqual(['opening', 'warm', 'peak'])
    expect(songs.map((song) => song.setItemId)).toEqual(['opening', 'peak', 'warm'])
  })

  it('uses tempo and harmonic transitions when energy is unavailable', () => {
    expect(
      buildSetAutoOrder([
        track('opening', { bpm: 124 }),
        track('third', { bpm: 130, key: '10A' }),
        track('second', { bpm: 126, key: '9A' })
      ])
    ).toEqual(['opening', 'second', 'third'])
  })

  it('builds a different energy arc for building up and winding down', () => {
    const songs = [
      track('opening', { energyScore: 65 }),
      track('peak', { energyScore: 85 }),
      track('warm', { energyScore: 45 }),
      track('middle', { energyScore: 65 })
    ]
    expect(buildSetAutoOrder(songs, 'raise', [], { keepFirst: true })).toEqual([
      'opening',
      'warm',
      'middle',
      'peak'
    ])
    expect(buildSetAutoOrder(songs, 'lower', [], { keepFirst: true })).toEqual([
      'opening',
      'peak',
      'middle',
      'warm'
    ])
    expect(buildSetAutoOrder(songs, 'steady', [], { keepFirst: true })[0]).toBe('opening')
    // 默认不锁定开场曲时，算法可自由挑选最适合曲线起点的曲目作为开场
    expect(buildSetAutoOrder(songs, 'raise')[0]).toBe('warm')
    expect(buildSetAutoOrder(songs, 'lower')[0]).toBe('peak')
  })

  it('uses high-energy coverage and drive to separate otherwise equivalent tracks', () => {
    const songs = [
      track('opening', {
        energyScore: 70,
        energyAnalysis: { highEnergyCoverageScore: 40, drivingScore: 50 }
      }),
      track('driving', {
        energyScore: 70,
        energyAnalysis: { highEnergyCoverageScore: 75, drivingScore: 85 }
      }),
      track('single-peak', {
        energyScore: 70,
        energyAnalysis: { highEnergyCoverageScore: 35, drivingScore: 60 }
      })
    ]
    expect(buildSetAutoOrder(songs, 'raise', [], { keepFirst: true })).toEqual([
      'opening',
      'single-peak',
      'driving'
    ])
    expect(
      buildSetAutoOrder([songs[0], songs[2], songs[1]], 'lower', [], { keepFirst: true })
    ).toEqual(['opening', 'driving', 'single-peak'])
    expect(buildSetAutoOrder(songs, 'steady', [], { keepFirst: true })).toEqual([
      'opening',
      'single-peak',
      'driving'
    ])
  })

  it.each([
    { energyScore: 76 },
    { bpm: 145 },
    { key: '5B' },
    { energySourceGridSignature: 'stale' },
    { energyAnalysis: undefined }
  ])('keeps the base ranking when the comparison is unsuitable: %j', (overrides) => {
    const songs = [
      track('opening', { energyScore: 70 }),
      track('first', {
        energyScore: 70,
        energyAnalysis: { highEnergyCoverageScore: 90, drivingScore: 90 }
      }),
      track('second', {
        energyScore: 70,
        energyAnalysis: { highEnergyCoverageScore: 10, drivingScore: 10 },
        ...overrides
      })
    ]
    const scoresRemoved = songs.map((song) => ({ ...song, energyAnalysis: undefined }))
    expect(buildSetAutoOrder(songs, 'raise')).toEqual(buildSetAutoOrder(scoresRemoved, 'raise'))
  })

  it('uses genre and artist as light tie-breakers', () => {
    expect(
      buildSetAutoOrder([
        track('opening', { genre: 'Deep House', artist: 'Artist One' }),
        track('later', { genre: 'Techno', artist: 'Artist One' }),
        track('next', { genre: 'House; DEEP-HOUSE', artist: 'Artist Two' })
      ])
    ).toEqual(['opening', 'next', 'later'])
  })

  it('keeps unavailable and unclassified rows in place and retains every SET entry', () => {
    expect(
      buildSetAutoOrder([
        track('opening', { energyScore: 45 }),
        track('peak', { energyScore: 85 }),
        track('missing', { fileMissing: true }),
        track('warm', { energyScore: 50 }),
        track('pending', { neteasePendingDownload: true }),
        track('no-data', { bpm: undefined, key: undefined })
      ])
    ).toEqual(['opening', 'warm', 'missing', 'peak', 'pending', 'no-data'])
  })

  it('leaves ties stable and ignores energy from an outdated grid', () => {
    expect(
      buildSetAutoOrder([
        track('first'),
        track('second', { energyScore: 95, energySourceGridSignature: 'old' }),
        track('third', { energyScore: 30, energySourceGridSignature: 'old' })
      ])
    ).toEqual(['first', 'second', 'third'])
  })
})

describe('whole-SET search', () => {
  it('keeps the destination slot when caching directed transition costs', () => {
    const desired = [0, 3, 1, 2]
    const order = searchSetOrder(
      4,
      {
        edge: (from, to, slot) =>
          slot && desired[slot - 1] === from && desired[slot] === to ? 0 : 1,
        position: () => 0
      },
      []
    )
    expect(order).toEqual(desired)
  })

  it('matches exhaustive search including the movement tie-break for directed edges and slot costs', () => {
    const count = 7
    for (let seed = 1; seed <= 12; seed++) {
      let state = seed
      const next = () => {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0
        return state % 5
      }
      const matrix = () => Array.from({ length: count }, () => Array.from({ length: count }, next))
      const edges = matrix()
      const slots = matrix()
      const costs = {
        edge: (a: number, b: number) => edges[a][b],
        position: (a: number, i: number) => slots[a][i]
      }
      const score = (path: number[]) =>
        path.reduce(
          (sum, a, i) =>
            i === 0 ? sum : sum + count * (edges[path[i - 1]][a] + slots[a][i]) + Number(a !== i),
          0
        )
      let best = Infinity
      const visit = (path: number[], remaining: number[]) => {
        if (!remaining.length) best = Math.min(best, score(path))
        else
          for (const a of remaining)
            visit(
              [...path, a],
              remaining.filter((b) => a !== b)
            )
      }
      visit([0], [1, 2, 3, 4, 5, 6])
      expect(score(searchSetOrder(count, costs, []))).toBe(best)
    }
  })

  it('compares both energy cohorts without treating an algorithm offset as a musical change', () => {
    const songs = [
      track('A', { energyScore: 22 }),
      track('B', { energyScore: 19 }),
      track('C', { energyScore: 71, energyAlgorithmVersion: 10 }),
      track('D', { energyScore: 62, energyAlgorithmVersion: 10 }),
      track('E', { energyScore: 15 }),
      track('F', { energyScore: 35, energyAlgorithmVersion: undefined })
    ]
    const plans = buildSetAutoOrderPlans(songs)
    expect(plans.comparableEnergyCount).toBe(5)
    expect(
      buildSetAutoOrderPlans(
        songs.map((t) =>
          t.energyAlgorithmVersion === 10 ? { ...t, energyScore: t.energyScore! - 48 } : t
        )
      )
    ).toEqual(plans)
    expect(
      buildSetAutoOrderPlans(songs.map((t, i) => ({ ...t, energyAlgorithmVersion: i + 1 })))
        .comparableEnergyCount
    ).toBe(0)
  })

  it('does not extrapolate a narrow energy range over incompatible BPM groups', () => {
    const songs = [
      track('a', { bpm: 100, energyScore: 60 }),
      track('b', { bpm: 119, energyScore: 61 }),
      track('c', { bpm: 101, energyScore: 62 }),
      track('d', { bpm: 120, energyScore: 60 })
    ]
    for (const mode of SET_AUTO_ORDER_MODES) {
      expect(buildSetAutoOrder(songs, mode, [], { keepFirst: true }).slice(0, 2)).toEqual([
        'a',
        'c'
      ])
    }
  })

  it('flags an observable tempo jump between neighbors, excluding octave and dynamic estimates', () => {
    const from = track('from', { bpm: 126, energyScore: 50 })
    const to = track('to', { bpm: 138, energyScore: 70 })
    const plans = (a: Song, b: Song) => buildSetAutoOrderPlans([a, b])
    expect(plans(from, to).modes.steady.tempoHintBefore).toEqual(['to'])
    expect(plans(from, { ...to, bpm: 127, key: '3B' }).modes.steady.tempoHintBefore).toEqual([])
    expect(plans({ ...from, bpm: 70 }, { ...to, bpm: 140 }).modes.steady.tempoHintBefore).toEqual(
      []
    )
    const dynamic = { ...to, dynamicBpms: [100, 150] }
    expect(plans(from, dynamic)).toMatchObject({
      comparableEnergyCount: 0,
      modes: { steady: { tempoHintBefore: [] } }
    })
    expect(
      plans(from, { ...dynamic, beatGridMap: { signature: 'a' }, energySourceGridSignature: 'a' })
        .comparableEnergyCount
    ).toBe(2)
  })

  it('recomputes the three largest tempo gaps in manual order, ignoring octave and dynamic pairs', () => {
    const songs = [120, 130, 150, 120, 144, 72, 160, 120].map((bpm, i) =>
      track(String(i), { bpm, ...(i === 6 && { dynamicBpms: [130, 160] }) })
    )
    expect(getSetOrderTempoHints(songs)).toEqual(['3', '4', '2'])
    expect(getSetOrderTempoHints([songs[0], songs[3], songs[7]])).toEqual([])
    for (const plan of Object.values(buildSetAutoOrderPlans(songs).modes)) {
      const ordered = plan.orderedIds.map((id) => songs[Number(id)])
      expect(getSetOrderTempoHints(ordered)).toEqual(plan.tempoHintBefore)
    }
  })

  it('includes the exact eight percent boundary in both directions but excludes half-time matches', () => {
    const hints = (a: number, b: number) =>
      getSetOrderTempoHints([track('a', { bpm: a }), track('b', { bpm: b })])
    expect(hints(125, 135)).toEqual(['b'])
    expect(hints(135, 125)).toEqual(['b'])
    expect(hints(125, 134.99)).toEqual([])
    expect(hints(62.5, 135)).toEqual([])
    expect(hints(62.5, 135.01)).toEqual(['b'])
  })

  it.each([13, 14, 15, 16, 32, 64])(
    'retains a stable order with %i fully available tracks',
    (n) => {
      const songs = Array.from({ length: n }, (_, i) =>
        track('id-' + i, {
          key: 5 + ((i * 5) % 7) + 'A',
          bpm: 123 + ((i * 11) % 17),
          energyScore: 41 + ((i * 13) % 47),
          energyAnalysis: { drivingScore: (i * 23) % 100, highEnergyCoverageScore: (i * 17) % 100 }
        })
      )
      const byId = new Map(songs.map((song) => [song.setItemId, song]))
      for (const mode of SET_AUTO_ORDER_MODES) {
        const ids = buildSetAutoOrder(songs, mode, [], { keepFirst: true })
        expect(ids[0]).toEqual('id-0')
        expect(new Set(ids)).toEqual(new Set(byId.keys()))
        expect(
          buildSetAutoOrder(
            ids.map((id) => byId.get(id)!),
            mode,
            [],
            { keepFirst: true }
          )
        ).toEqual(ids)
      }
    }
  )

  it.each([8, 13, 14, 83])(
    'preserves all entries and settles after one application for %i rows',
    (n) => {
      const songs = Array.from({ length: n }, (_, i) =>
        track('id-' + i, {
          bpm: 110 + ((i * 17) % 37),
          key: String(((i * 7) % 12) + 1) + 'A',
          energyScore: (i * 37) % 100,
          fileMissing: i === 7,
          neteasePendingDownload: i === 10
        })
      )
      for (const mode of SET_AUTO_ORDER_MODES) {
        for (const keepFirst of [false, true]) {
          const options = { keepFirst }
          const result = buildSetAutoOrder(songs, mode, [], options)
          expect(new Set(result)).toEqual(new Set(songs.map((t) => t.setItemId)))
          if (keepFirst) expect(result[0]).toBe('id-0')
          expect(result[7]).toBe('id-7')
          if (n > 10) expect(result[10]).toBe('id-10')
          expect(
            buildSetAutoOrder(
              result.map((id) => songs.find((t) => t.setItemId === id)!),
              mode,
              [],
              options
            )
          ).toEqual(result)
        }
      }
    }
  )

  it('keeps the results for an empty or singleton SET', () => {
    expect(buildSetAutoOrderPlans([]).modes.steady).toEqual({ orderedIds: [], tempoHintBefore: [] })
    expect(buildSetAutoOrder([track('only')])).toEqual(['only'])
  })
})

const block = (id: string, itemIds: string[]) => ({ id, itemIds })
const together = (order: string[], itemIds: string[]) => {
  const indexes = itemIds.map((id) => order.indexOf(id))
  expect(indexes.every((index) => index >= 0)).toBe(true)
  const sorted = [...indexes].sort((a, b) => a - b)
  expect(sorted[sorted.length - 1] - sorted[0] + 1).toBe(itemIds.length)
  expect(itemIds.map((id) => order.indexOf(id))).toEqual(sorted)
}

describe('local SET ordering', () => {
  it.each([
    [[134, 145, 120, null, 145], 'BC', 'BCD', 'ACBDE'],
    [[120, null, 145, 120, 126], 'CD', 'BCD', 'ABDCE']
  ] as const)('scores past missing neighbors for %j', (tempos, short, long, expected) => {
    const songs = tempos.map((bpm, i) =>
      track(String.fromCharCode(65 + i), { bpm: bpm ?? undefined, fileMissing: bpm === null })
    )
    for (const ids of [short, long]) {
      expect(buildSetRangeOrder(songs, 'steady', [], [...ids]).join('')).toBe(expected)
    }
  })
  const songs = [
    track('opener', { bpm: 130 }),
    track('high', { bpm: 140 }),
    track('low', { bpm: 120 }),
    track('exit', { bpm: 140 }),
    track('closer', { bpm: 155 })
  ]
  const ids = songs.map((song) => song.setItemId)

  it.each([
    [[], 'select'],
    [['low', 'low'], 'select'],
    [['high', 'exit'], 'disjoint'],
    [['low', 'gone'], 'disjoint'],
    [['opener', 'high'], 'fixed'],
    [['high', 'low'], 'block'],
    [['low', 'exit', 'closer'], 'fixed']
  ] as const)('keeps the full order for an ineligible selection %j', (selection, reason) => {
    const blocks = [block('pinned', ['low', 'exit', 'closer'])]
    expect(getSetRangeEligibility(songs, blocks, selection, { keepFirst: true })).toBe(reason)
    expect(buildSetRangeOrder(songs, 'steady', blocks, selection, { keepFirst: true })).toEqual(ids)
  })

  it('honors the opener and closer switches only at the true SET boundaries', () => {
    const locked = { keepFirst: true, keepLast: true }
    expect(getSetRangeEligibility(songs, [], ids.slice(0, 2), locked)).toBe('fixed')
    expect(getSetRangeEligibility(songs, [], ids.slice(-2), locked)).toBe('fixed')
    expect(getSetRangeEligibility(songs, [], ids.slice(1, 3), locked)).toBe('ok')
    expect(getSetRangeEligibility(songs, [], ids.slice(0, 2))).toBe('ok')
    expect(getSetRangeEligibility(songs, [], ids.slice(-2))).toBe('ok')
  })

  it('scores both boundaries for two tracks, regardless of selection order', () => {
    const selected = ['low', 'high']
    const byBoundary = (left: number, right: number) => {
      const current = [track('opener', { bpm: left }), ...songs.slice(1)]
      current[3] = track('exit', { bpm: right })
      expect(getSetRangeEligibility(current, [], selected)).toBe('ok')
      return buildSetRangeOrder(current, 'steady', [], selected)
    }
    const swapped = ['opener', 'low', 'high', 'exit', 'closer']
    expect(byBoundary(130, 140)).toEqual(swapped)
    expect(byBoundary(130, 120)).toEqual(ids)
    expect(byBoundary(120, 130)).toEqual(swapped)
    expect(byBoundary(140, 130)).toEqual(ids)
    expect(byBoundary(130, 130)).toEqual(ids)
  })

  it('uses the stable exit and entry of dynamic tracks outside the selection', () => {
    const dynamic = (id: string, intro: number, outro: number) =>
      track(id, {
        bpm: undefined,
        dynamicBpms: [intro, outro],
        beatGridMap: {
          signature: id,
          clips: [
            { startSec: 0, bpm: intro },
            { startSec: 120, bpm: outro }
          ]
        }
      })
    const current = [dynamic('opener', 140, 120), songs[1], songs[2], dynamic('exit', 140, 120)]
    expect(buildSetRangeOrder(current, 'steady', [], ['high', 'low'])).toEqual([
      'opener',
      'low',
      'high',
      'exit'
    ])
  })

  it('does not invent an entrance or omit a track when all preceding rows are missing', () => {
    const current = [track('gone', { fileMissing: true }), songs[1], songs[2], songs[3]]
    expect(buildSetRangeOrder(current, 'steady', [], ['high', 'low'], { keepFirst: true })).toEqual(
      ['gone', 'low', 'high', 'exit']
    )
  })

  it('uses the preceding track to orient a selection at the end of the SET', () => {
    const end = [songs[0], track('left', { bpm: 120 }), songs[1], songs[2]]
    expect(buildSetRangeOrder(end, 'steady', [], ['high', 'low'])).toEqual([
      'opener',
      'left',
      'low',
      'high'
    ])
  })

  it('builds up or winds down inside the selection and preserves the true opener', () => {
    const current = [65, 85, 45, 65, 65].map((energyScore, i) => track(ids[i], { energyScore }))
    const selected = ['high', 'low', 'exit']
    expect(buildSetRangeOrder(current, 'raise', [], selected)).toEqual([
      'opener',
      'low',
      'exit',
      'high',
      'closer'
    ])
    expect(buildSetRangeOrder(current, 'lower', [], selected)).toEqual([
      'opener',
      'high',
      'exit',
      'low',
      'closer'
    ])
    expect(buildSetRangeOrder(current, 'raise', [], ids.slice(0, 3), { keepFirst: true })).toEqual([
      'opener',
      'low',
      'high',
      'exit',
      'closer'
    ])
    expect(current.map((song) => song.setItemId)).toEqual(ids)
  })

  it('can move a whole block to the exit and never touches adjacent locks outside the range', () => {
    const current = [120, 120, 145, 150, 121, 150, 150].map((bpm, i) => track(String(i), { bpm }))
    const blocks = [block('in', ['0', '1']), block('move', ['2', '3']), block('out', ['5', '6'])]
    const selected = ['2', '3', '4']
    expect(getSetRangeEligibility(current, blocks, selected)).toBe('ok')
    expect(buildSetRangeOrder(current, 'steady', blocks, selected)).toEqual([
      '0',
      '1',
      '4',
      '2',
      '3',
      '5',
      '6'
    ])
    expect(getSetRangeEligibility(current, blocks, ['1', ...selected])).toBe('block')
    expect(getSetRangeEligibility(current, blocks, [...selected, '5'])).toBe('block')
  })

  it('holds unavailable or unclassified slots and respects the widths on either side', () => {
    const current = [
      track('entry', { bpm: 120 }),
      songs[1],
      track('missing', { fileMissing: true }),
      track('pending', { neteasePendingDownload: true }),
      track('empty', { bpm: undefined, key: undefined }),
      songs[2],
      songs[3],
      songs[4]
    ]
    const selection = current.slice(1, -1).map((song) => song.setItemId)
    expect(buildSetRangeOrder(current, 'steady', [], selection)).toEqual([
      'entry',
      'low',
      'missing',
      'pending',
      'empty',
      'high',
      'exit',
      'closer'
    ])
    const unequal = [block('two', ['low', 'exit'])]
    expect(getSetRangeEligibility(current, unequal, selection)).toBe('fixed')
    const pinned = [block('bad', ['empty', 'low'])]
    const order = buildSetRangeOrder(current, 'steady', pinned, selection)
    expect(order.slice(2, 6)).toEqual(['missing', 'pending', 'empty', 'low'])
  })

  it('matches whole-SET ordering when every track is selected, including locked openers', () => {
    for (const mode of SET_AUTO_ORDER_MODES) {
      for (const blocks of [[], [block('intro', ['opener', 'high'])]]) {
        for (const options of [
          undefined,
          { keepFirst: true },
          { keepLast: true, priority: 'harmonic', harmonyMode: 'mood' }
        ] as const) {
          expect(buildSetRangeOrder(songs, mode, blocks, ids, options)).toEqual(
            buildSetAutoOrder(songs, mode, blocks, options)
          )
        }
      }
    }
  })
})

describe('order blocks', () => {
  it('uses playable members on both sides of a frozen block for the actual transitions', () => {
    const example = (tempos: (number | null)[]) =>
      tempos.map((bpm, i) =>
        track(String.fromCharCode(65 + i), { bpm: bpm ?? undefined, fileMissing: bpm === null })
      )
    const intro = example([125, null, 125, 145, 125])
    expect(buildSetAutoOrder(intro, 'steady', [block('intro', [...'ABC'])])).toEqual([...'ABCED'])
    const end = example([110, 145, 120, 145, null, 110])
    expect(buildSetRangeOrder(end, 'steady', [block('hold', [...'DE'])], [...'BCDE'])).toEqual([
      ...'ACBDEF'
    ])
    const middle = example([120, 150, 120, 120, null, 150, 120, 150, 120])
    const blocks = [block('middle', [...'DEF'])]
    const ids = buildSetAutoOrder(middle, 'steady', blocks)
    expect(ids.slice(3, 6)).toEqual([...'DEF'])
    expect(ids.slice(0, 3).map((id) => middle[id.charCodeAt(0) - 65].bpm)).toEqual([120, 120, 120])
    expect(ids.slice(6, 8).map((id) => middle[id.charCodeAt(0) - 65].bpm)).toEqual([150, 150])
  })
  it('keeps the preview opener and newly adjacent locked tracks across mode changes', () => {
    const original = [
      track('a', { energyScore: 50 }),
      track('b', { energyScore: 70 }),
      track('c', { energyScore: 60 }),
      track('d', { energyScore: 90 }),
      track('e', { energyScore: 40 })
    ]
    const blocks = [block('', ['d', 'b'])]
    let preview = [original[2], original[3], original[1], original[0], original[4]]
    for (const mode of ['raise', 'lower', 'steady'] as const) {
      const { orderedIds } = buildSetAutoOrderPlans(preview, blocks, { keepFirst: true }).modes[
        mode
      ]
      expect(orderedIds[0]).toBe('c')
      together(orderedIds, ['d', 'b'])
      preview = orderedIds.map((id) => original.find((song) => song.setItemId === id)!)
    }
    expect(original.map((song) => song.setItemId)).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('keeps a block together, preserves its internal order, and can move the whole block', () => {
    const songs = [
      track('opening', { bpm: 128, key: '8A', energyScore: 40 }),
      track('hi', { bpm: 140, key: '8A', energyScore: 92 }),
      track('lo', { bpm: 141, key: '9A', energyScore: 42 }),
      track('near', { bpm: 128, key: '8A', energyScore: 48 })
    ]
    const blocks = [block('pair', ['hi', 'lo'])]
    for (const mode of SET_AUTO_ORDER_MODES) {
      const order = buildSetAutoOrder(songs, mode, blocks, { keepFirst: true })
      expect(order[0]).toBe('opening')
      together(order, ['hi', 'lo'])
      expect(new Set(order)).toEqual(new Set(songs.map((song) => song.setItemId)))
      expect(
        buildSetAutoOrder(
          order.map((id) => songs.find((song) => song.setItemId === id)!),
          mode,
          blocks,
          { keepFirst: true }
        )
      ).toEqual(order)
    }
    const raised = buildSetAutoOrder(songs, 'raise', blocks, { keepFirst: true })
    expect(raised.indexOf('hi')).toBeGreaterThan(1)
    expect(buildSetAutoOrder(songs, 'raise', [], { keepFirst: true })).not.toEqual(raised)
  })

  it('does not reorder inside a block that contains the opener, and leaves that block at the start when keepFirst is enabled', () => {
    const songs = [
      track('opening', { energyScore: 40 }),
      track('second', { energyScore: 90 }),
      track('third', { energyScore: 50 })
    ]
    expect(buildSetAutoOrder(songs, 'raise', [], { keepFirst: true })).toEqual([
      'opening',
      'third',
      'second'
    ])
    expect(
      buildSetAutoOrder(songs, 'raise', [block('open', ['opening', 'second'])], {
        keepFirst: true
      })
    ).toEqual(['opening', 'second', 'third'])
    // 不锁开场曲时，开头块保持内部顺序但可整体移动
    const freeBlockOrder = buildSetAutoOrder(songs, 'raise', [block('open', ['opening', 'second'])])
    together(freeBlockOrder, ['opening', 'second'])
  })

  it('keeps several blocks intact and does not let another track land inside one', () => {
    const songs = [
      track('opening', { bpm: 120, energyScore: 30 }),
      track('a', { bpm: 128, energyScore: 70 }),
      track('b', { bpm: 129, energyScore: 40 }),
      track('c', { bpm: 140, energyScore: 80 }),
      track('d', { bpm: 141, energyScore: 45 }),
      track('e', { bpm: 121, energyScore: 55 })
    ]
    const blocks = [block('one', ['a', 'b']), block('two', ['c', 'd'])]
    const order = buildSetAutoOrder(songs, 'raise', blocks)
    together(order, ['a', 'b'])
    together(order, ['c', 'd'])
    expect(order.filter((id) => id === 'e' || id === 'opening')).toHaveLength(2)
  })

  it('moves a block across an immovable track without splitting it or moving that track', () => {
    const songs = [
      track('opening', { bpm: 128, energyScore: 40 }),
      track('hi', { bpm: 150, energyScore: 90 }),
      track('lo', { bpm: 151, energyScore: 42 }),
      track('missing', { fileMissing: true, bpm: undefined, key: undefined }),
      track('near', { bpm: 128, energyScore: 46 }),
      track('near2', { bpm: 129, energyScore: 50 })
    ]
    const order = buildSetAutoOrder(songs, 'raise', [block('pair', ['hi', 'lo'])], {
      keepFirst: true
    })
    expect(order[3]).toBe('missing')
    together(order, ['hi', 'lo'])
    expect(order.indexOf('hi')).toBeGreaterThan(3)
  })

  it('keeps a block that contains an immovable track where it is, instead of splitting it', () => {
    const songs = [
      track('opening', { energyScore: 40 }),
      track('before', { energyScore: 80 }),
      track('missing', { fileMissing: true, bpm: undefined, key: undefined }),
      track('after', { energyScore: 35 }),
      track('free', { energyScore: 60 })
    ]
    const order = buildSetAutoOrder(songs, 'raise', [block('held', ['before', 'missing', 'after'])])
    expect(order.slice(1, 4)).toEqual(['before', 'missing', 'after'])
  })

  it('ignores a block that is no longer contiguous or overlaps another block', () => {
    const songs = [
      track('opening', { energyScore: 45 }),
      track('peak', { energyScore: 85 }),
      track('warm', { energyScore: 50 })
    ]
    expect(buildSetAutoOrder(songs, 'raise', [block('gap', ['opening', 'warm'])])).toEqual(
      buildSetAutoOrder(songs, 'raise')
    )
    expect(
      buildSetAutoOrder(songs, 'raise', [
        block('first', ['peak', 'warm']),
        block('overlap', ['opening', 'peak'])
      ])
    ).toEqual(buildSetAutoOrder(songs, 'raise', [block('first', ['peak', 'warm'])]))
  })

  it('shares fuzzy and mood harmonic compatibility rules with Mixtape', () => {
    // 8A -> 10A is energy boost (+2 on Camelot wheel): distant in fuzzy, energy (cost 1) in mood
    expect(orderKeyDistance('8A', '10A', 'fuzzy')).toBe(3)
    expect(orderKeyDistance('8A', '10A', 'mood')).toBe(1)

    const songs = [
      track('opening', { bpm: 125, key: '8A', energyScore: 60 }),
      track('distant', { bpm: 125, key: '2B', energyScore: 60 }),
      track('energy-boost', { bpm: 125, key: '10A', energyScore: 60 })
    ]
    expect(buildSetAutoOrder(songs, 'steady', [], 'mood')).toEqual([
      'opening',
      'energy-boost',
      'distant'
    ])
  })
})

describe('SET auto-order golden vectors & Phase 2 upgrades', () => {
  it('shapes all 5 energy arcs (steady, raise, lower, peak, wave) deterministically from plain JSON vectors', () => {
    const rawVector: Song[] = JSON.parse(
      JSON.stringify([
        track('t-open', { bpm: 126, key: '8A', energyScore: 42, energyAlgorithmVersion: 18 }),
        track('t-94', { bpm: 126, key: '8A', energyScore: 94, energyAlgorithmVersion: 18 }),
        track('t-36', { bpm: 126, key: '8A', energyScore: 36, energyAlgorithmVersion: 18 }),
        track('t-86', { bpm: 126, key: '8A', energyScore: 86, energyAlgorithmVersion: 18 }),
        track('t-48', { bpm: 126, key: '8A', energyScore: 48, energyAlgorithmVersion: 18 }),
        track('t-78', { bpm: 126, key: '8A', energyScore: 78, energyAlgorithmVersion: 18 }),
        track('t-54', { bpm: 126, key: '8A', energyScore: 54, energyAlgorithmVersion: 18 }),
        track('t-72', { bpm: 126, key: '8A', energyScore: 72, energyAlgorithmVersion: 18 }),
        track('t-60', { bpm: 126, key: '8A', energyScore: 60, energyAlgorithmVersion: 18 }),
        track('t-66', { bpm: 126, key: '8A', energyScore: 66, energyAlgorithmVersion: 18 })
      ])
    )
    const energyById = new Map(rawVector.map((s) => [s.setItemId, s.energyScore!]))
    const plans = JSON.parse(
      JSON.stringify(buildSetAutoOrderPlans(rawVector, [], { keepFirst: true }))
    )

    expect(Object.keys(plans.modes).sort()).toEqual([...SET_AUTO_ORDER_MODES].sort())
    for (const mode of SET_AUTO_ORDER_MODES) {
      const ids: string[] = plans.modes[mode].orderedIds
      expect(ids[0]).toBe('t-open')
      expect(ids).toHaveLength(rawVector.length)
      // Strict idempotence on every mode
      const reordered = ids.map((id) => rawVector.find((s) => s.setItemId === id)!)
      expect(buildSetAutoOrder(reordered, mode, [], { keepFirst: true })).toEqual(ids)
    }

    // Exact golden outputs for cross-platform 1:1 portability verification
    expect(plans.modes.raise.orderedIds).toEqual([
      't-open',
      't-36',
      't-48',
      't-54',
      't-60',
      't-66',
      't-72',
      't-78',
      't-86',
      't-94'
    ])
    expect(plans.modes.peak.orderedIds).toEqual([
      't-open',
      't-36',
      't-54',
      't-60',
      't-78',
      't-86',
      't-94',
      't-72',
      't-66',
      't-48'
    ])
    expect(plans.modes.wave.orderedIds).toEqual([
      't-open',
      't-36',
      't-48',
      't-54',
      't-60',
      't-78',
      't-86',
      't-66',
      't-72',
      't-94'
    ])

    // lower descends from high body down to cool-down
    const lowerEnergies = plans.modes.lower.orderedIds
      .slice(1)
      .map((id: string) => energyById.get(id)!)
    expect(lowerEnergies[lowerEnergies.length - 1]).toBe(36)

    // wave creates an interior crest (86), a breathing valley (66), and a final surge (94)
    const waveEnergies = plans.modes.wave.orderedIds.map((id: string) => energyById.get(id)!)
    const firstCrestIdx = waveEnergies.indexOf(86)
    const valleyAfterCrest = Math.min(...waveEnergies.slice(firstCrestIdx + 1))
    const finalPeak = waveEnergies[waveEnergies.length - 1]
    expect(valleyAfterCrest).toBeLessThanOrEqual(86 - 15)
    expect(finalPeak).toBeGreaterThanOrEqual(valleyAfterCrest + 20)
  })

  it('locks the closer track or closing block with keepLast across exact and heuristic paths and optimizes its incoming join', () => {
    const exactSet = [
      track('open', { bpm: 124, key: '8A', energyScore: 45 }),
      track('mid-high', { bpm: 128, key: '10A', energyScore: 84 }),
      track('bridge-to-closer', { bpm: 132, key: '4A', energyScore: 68 }),
      track('warm', { bpm: 125, key: '9A', energyScore: 55 }),
      track('closer', { bpm: 133, key: '4A', energyScore: 62 })
    ]
    const lockedExact = buildSetAutoOrder(exactSet, 'peak', [], { keepFirst: true, keepLast: true })
    expect(lockedExact[0]).toBe('open')
    expect(lockedExact[lockedExact.length - 1]).toBe('closer')
    expect(lockedExact[lockedExact.length - 2]).toBe('bridge-to-closer')

    // Large-set heuristic path (N = 18 > 13) + opening block + closing block
    const largeSet = Array.from({ length: 18 }, (_, i) =>
      track(` item-${i}`, {
        setItemId: `t-${String(i).padStart(2, '0')}`,
        bpm: 122 + (i % 9),
        key: `${(i % 12) + 1}A`,
        energyScore: 38 + ((i * 13) % 55),
        energyAlgorithmVersion: 18
      })
    )
    const blocks = [
      block('open-pair', ['t-00', 't-01']),
      block('mid-pair', ['t-06', 't-07']),
      block('close-pair', ['t-16', 't-17'])
    ]
    const lockedLarge = buildSetAutoOrder(largeSet, 'peak', blocks, {
      keepFirst: true,
      keepLast: true,
      priority: 'balanced'
    })
    expect(lockedLarge.slice(0, 2)).toEqual(['t-00', 't-01'])
    expect(lockedLarge.slice(-2)).toEqual(['t-16', 't-17'])
    together(lockedLarge, ['t-06', 't-07'])
    const reorderedLarge = lockedLarge.map((id) => largeSet.find((s) => s.setItemId === id)!)
    expect(
      buildSetAutoOrder(reorderedLarge, 'peak', blocks, {
        keepFirst: true,
        keepLast: true,
        priority: 'balanced'
      })
    ).toEqual(lockedLarge)
  })

  it('bridges dynamic BPM transition tracks via beatGridMap entryBpm/exitBpm while filtering micro-pickup jitter', () => {
    const transitionSong = track('trans-128-to-100', {
      bpm: undefined,
      durationSec: 180,
      dynamicBpms: [100, 128],
      energySourceGridSignature: 'sig-trans',
      beatGridMap: {
        signature: 'sig-trans',
        clips: [
          { startSec: 0, bpm: 134 }, // 1.2s intro pickup jitter (< minStableSpanSec)
          { startSec: 1.2, bpm: 128 }, // stable 78.8s intro at 128 BPM
          { startSec: 80, bpm: 100 }, // stable 99s outro at 100 BPM
          { startSec: 179, bpm: 95 } // 1.0s tail jitter (< minStableSpanSec)
        ]
      },
      energyScore: 66
    })
    expect(resolveOrderTrackTempos(transitionSong)).toEqual({
      entryBpm: 128,
      exitBpm: 100,
      dynamic: true,
      exactEndpoints: true
    })

    const songs = [
      track('open-128', { bpm: 128, key: '8A', energyScore: 64 }),
      track('hiphop-100', { bpm: 100, key: '8A', energyScore: 68 }),
      transitionSong,
      track('outro-101', { bpm: 101, key: '8A', energyScore: 70 })
    ]
    const plan = buildSetAutoOrderPlans(songs).modes.raise
    expect(plan.orderedIds).toEqual(['open-128', 'trans-128-to-100', 'hiphop-100', 'outro-101'])
    // 128 -> (128..100) -> 100 -> 101 has zero abrupt tempo jumps
    expect(plan.tempoHintBefore).toEqual([])
  })

  it('uses energyCurve tail-to-head boundary smoothness as a fine tie-breaker when energy versions match', () => {
    const curvePoint = (timeMs: number, score: number) => ({
      timeMs,
      score,
      role: 'steady' as const
    })
    const songs = [
      track('opener', {
        bpm: 126,
        key: '8A',
        energyScore: 68,
        energyAlgorithmVersion: 18,
        energyAnalysis: {
          energyCurve: [curvePoint(0, 65), curvePoint(30000, 72), curvePoint(180000, 32)]
        }
      }),
      track('abrupt-intro', {
        bpm: 126,
        key: '8A',
        energyScore: 70,
        energyAlgorithmVersion: 18,
        energyAnalysis: {
          energyCurve: [curvePoint(0, 92), curvePoint(30000, 88), curvePoint(180000, 70)]
        }
      }),
      track('smooth-intro', {
        bpm: 126,
        key: '8A',
        energyScore: 70,
        energyAlgorithmVersion: 18,
        energyAnalysis: {
          energyCurve: [curvePoint(0, 34), curvePoint(30000, 38), curvePoint(180000, 88)]
        }
      })
    ]
    expect(buildSetAutoOrder(songs, 'steady', [], { keepFirst: true })).toEqual([
      'opener',
      'smooth-intro',
      'abrupt-intro'
    ])
  })

  it('escapes >25-slot 2-Swap local optima via global Relocate & controlled 2-opt on large playlists within lightweight runtime', () => {
    // 32-track chain with monotonically stepping BPM (110..141) & energy (30..92).
    // Move track #2 to slot #30 (distance 28 > old 25-slot cutoff! Any single 2-Swap with #30
    // would dump a 140 BPM / 90-energy track back into slot #2, incurring massive neighbor penalties,
    // whereas global Relocate extracts #2 from slot #30 and inserts it cleanly back at slot #2!)
    const ideal = Array.from({ length: 32 }, (_, i) =>
      track(`c-${String(i).padStart(2, '0')}`, {
        bpm: 110 + i,
        key: '8A',
        energyScore: 30 + i * 2,
        energyAlgorithmVersion: 18
      })
    )
    const displaced = [...ideal]
    const [movedTrack] = displaced.splice(2, 1)
    displaced.splice(30, 0, movedTrack)
    // Also reverse an interior 5-track sub-segment [10..14] to exercise 2-opt / Or-opt recovery
    const reversedSub = displaced.slice(10, 15).reverse()
    displaced.splice(10, 5, ...reversedSub)

    const recovered = buildSetAutoOrder(displaced, 'raise', [], { priority: 'tempoEnergy' })
    expect(recovered).toEqual(ideal.map((s) => s.setItemId))
    // Re-running on the optimal order moves 0 tracks (idempotent & fewest moves)
    expect(buildSetAutoOrder(ideal, 'raise', [], { priority: 'tempoEnergy' })).toEqual(
      ideal.map((s) => s.setItemId)
    )
  })

  it('applies directed mood harmony on rising slopes (asymmetric pair cost) and respects priority presets', () => {
    const from8A = readOrderTrack(track('a', { key: '8A', bpm: 126, energyScore: 60 }))
    const to10A = readOrderTrack(track('b', { key: '10A', bpm: 126, energyScore: 62 }))
    // Under directed mood rules: 8A -> 10A (+2 energy boost) costs less than 10A -> 8A (-2 distant)
    expect(compareOrderPair(from8A, to10A, 0.5, 0.5, 'mood').base).toBeLessThan(
      compareOrderPair(to10A, from8A, 0.5, 0.5, 'mood').base
    )

    // In default 'auto' harmony: 'raise' enables directed 'mood' (+2 boost 10A beats distant 6A),
    // whereas 'lower' uses symmetric 'fuzzy' (both 10A and 6A are distance 3)
    const risingCandidates = [
      track('open-8A', { bpm: 126, key: '8A', energyScore: 55 }),
      track('minus2-6A', { bpm: 126, key: '6A', energyScore: 65 }),
      track('plus2-10A', { bpm: 126, key: '10A', energyScore: 65 })
    ]
    expect(buildSetAutoOrder(risingCandidates, 'raise')[1]).toBe('plus2-10A')

    // Priority presets shift the trade-off between harmonic compatibility and BPM/energy continuity
    expect(SET_AUTO_ORDER_PRIORITIES).toEqual(['balanced', 'harmonic', 'tempoEnergy'])
    const tradeOffSet = [
      track('open', { bpm: 125, key: '8A', energyScore: 55 }),
      track('exact-tempo-clash-key', { bpm: 125, key: '2B', energyScore: 56 }),
      track('same-key-tempo-step', { bpm: 131, key: '8A', energyScore: 66 })
    ]
    expect(
      buildSetAutoOrder(tradeOffSet, 'steady', [], { priority: 'harmonic', keepFirst: true })[1]
    ).toBe('same-key-tempo-step')
    expect(
      buildSetAutoOrder(tradeOffSet, 'steady', [], { priority: 'tempoEnergy', keepFirst: true })[1]
    ).toBe('exact-tempo-clash-key')
  })
})
