// Run: pnpm exec vitest run src/shared/setAutoOrder.spec.ts
import { describe, expect, it } from 'vitest'
import {
  buildSetAutoOrder,
  buildSetAutoOrderPlans,
  buildSetRangeOrder,
  getSetOrderTempoHints,
  getSetRangeEligibility,
  SET_AUTO_ORDER_MODES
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
    expect(buildSetAutoOrder(songs, 'raise')).toEqual(['opening', 'warm', 'middle', 'peak'])
    expect(buildSetAutoOrder(songs, 'lower')).toEqual(['opening', 'peak', 'middle', 'warm'])
    expect(buildSetAutoOrder(songs, 'steady')[0]).toBe('opening')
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
    expect(buildSetAutoOrder(songs, 'raise')).toEqual(['opening', 'single-peak', 'driving'])
    expect(buildSetAutoOrder([songs[0], songs[2], songs[1]], 'lower')).toEqual([
      'opening',
      'driving',
      'single-peak'
    ])
    expect(buildSetAutoOrder(songs, 'steady')).toEqual(['opening', 'single-peak', 'driving'])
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
      expect(buildSetAutoOrder(songs, mode).slice(0, 2)).toEqual(['a', 'c'])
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
        const ids = buildSetAutoOrder(songs, mode)
        expect(ids[0]).toEqual('id-0')
        expect(new Set(ids)).toEqual(new Set(byId.keys()))
        expect(
          buildSetAutoOrder(
            ids.map((id) => byId.get(id)!),
            mode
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
        const result = buildSetAutoOrder(songs, mode)
        expect(new Set(result)).toEqual(new Set(songs.map((t) => t.setItemId)))
        expect(result[0]).toBe('id-0')
        expect(result[7]).toBe('id-7')
        if (n > 10) expect(result[10]).toBe('id-10')
        expect(
          buildSetAutoOrder(
            result.map((id) => songs.find((t) => t.setItemId === id)!),
            mode
          )
        ).toEqual(result)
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
    expect(getSetRangeEligibility(songs, blocks, selection)).toBe(reason)
    expect(buildSetRangeOrder(songs, 'steady', blocks, selection)).toEqual(ids)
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
    expect(buildSetRangeOrder(current, 'raise', [], ids.slice(0, 3))).toEqual([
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
        expect(buildSetRangeOrder(songs, mode, blocks, ids)).toEqual(
          buildSetAutoOrder(songs, mode, blocks)
        )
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
      const { orderedIds } = buildSetAutoOrderPlans(preview, blocks).modes[mode]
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
      const order = buildSetAutoOrder(songs, mode, blocks)
      expect(order[0]).toBe('opening')
      together(order, ['hi', 'lo'])
      expect(new Set(order)).toEqual(new Set(songs.map((song) => song.setItemId)))
      expect(
        buildSetAutoOrder(
          order.map((id) => songs.find((song) => song.setItemId === id)!),
          mode,
          blocks
        )
      ).toEqual(order)
    }
    const raised = buildSetAutoOrder(songs, 'raise', blocks)
    expect(raised.indexOf('hi')).toBeGreaterThan(1)
    expect(buildSetAutoOrder(songs, 'raise')).not.toEqual(raised)
  })

  it('does not reorder inside a block that contains the opener, and leaves that block at the start', () => {
    const songs = [
      track('opening', { energyScore: 40 }),
      track('second', { energyScore: 90 }),
      track('third', { energyScore: 50 })
    ]
    expect(buildSetAutoOrder(songs, 'raise')).toEqual(['opening', 'third', 'second'])
    expect(buildSetAutoOrder(songs, 'raise', [block('open', ['opening', 'second'])])).toEqual([
      'opening',
      'second',
      'third'
    ])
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
    const order = buildSetAutoOrder(songs, 'raise', [block('pair', ['hi', 'lo'])])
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
})
