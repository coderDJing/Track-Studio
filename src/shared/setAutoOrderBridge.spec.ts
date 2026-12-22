// Run: pnpm exec vitest run src/shared/setAutoOrderBridge.spec.ts
import { describe, expect, it } from 'vitest'
import { buildSetBridge, replaceSetBridgeTrack, type SetBridgeOptions } from './setAutoOrderBridge'
import type { SetAutoOrderSong } from './setAutoOrder'

const song = (setItemId: string, key: string, bpm = 125): SetAutoOrderSong => ({
  setItemId,
  title: setItemId,
  artist: undefined,
  genre: undefined,
  key,
  bpm
})
const a = song('a', '8A')
const b = song('b', '11A', 129)
const x = song('x', '9A', 126)
const y = song('y', '10A', 128)
const options: SetBridgeOptions = {
  source: 'set',
  mode: 'steady',
  harmonyMode: 'fuzzy',
  limit: 2,
  preserveOrder: true,
  anchorIds: ['a', 'b']
}

describe('SET bridges', () => {
  it('connects distant tracks in preview order without dropping other SET entries', () => {
    const songs = [a, b, y, x, song('extra', '5B')]
    const plan = buildSetBridge({ songs, blocks: [], candidates: songs, options })
    expect(plan.orderedIds).toEqual(['extra', 'a', 'x', 'y', 'b'])
    expect(plan.slots.map((slot) => slot.id)).toEqual(['x', 'y'])
    expect(songs.map((s) => s.setItemId)).toEqual(['a', 'b', 'y', 'x', 'extra'])
  })

  it('does not force extra tracks when a direct mix is better or a single hop only moves the bad join', () => {
    const start = song('a', '8A')
    const end = song('b', '11A')
    const plan = buildSetBridge({
      songs: [start, end],
      blocks: [],
      candidates: [song('via', '9A')],
      options: { ...options, source: 'curated', limit: 1 }
    })
    expect(plan.slots).toEqual([])
    expect(plan.issue).toBe('noMatch')
    const close = buildSetBridge({
      songs: [start, song('b', '8A')],
      blocks: [],
      candidates: [x, y],
      options
    })
    expect(close.slots).toEqual([])
  })

  it('uses at most three gradual changes and does not let unknown keys hide dissonance', () => {
    const end = song('b', '12A')
    const candidates = [song('unknown', ''), song('1', '9A'), song('2', '10A'), song('3', '11A')]
    const input = { songs: [a, end], blocks: [], candidates }
    expect(buildSetBridge({ ...input, options }).slots).toEqual([])
    expect(buildSetBridge({ ...input, options: { ...options, limit: 3 } }).orderedIds).toEqual([
      'a',
      '1',
      '2',
      '3',
      'b'
    ])
  })

  it('suggests both neighbors of one must-play, respects pinned ends, and skips missing tracks', () => {
    const input = {
      songs: [a],
      blocks: [],
      candidates: [x, { ...x, setItemId: 'z' }, { ...a, setItemId: 'bad', fileMissing: true }],
      options: { ...options, source: 'curated' as const, anchorIds: ['a'] }
    }
    const both = buildSetBridge(input)
    expect(both.orderedIds).toEqual(['x', 'a', 'z'])
    const pinned = buildSetBridge({ ...input, options: { ...input.options, keepFirst: true } })
    expect(pinned.orderedIds).toEqual(['a', 'x'])
    expect(buildSetBridge({ ...input, candidates: [] }).issue).toBe('noMatch')
    expect(buildSetBridge({ ...input, candidates: [song('badKey', '3B')] }).issue).toBe('noMatch')
    expect(buildSetBridge({ ...input, songs: [{ ...a, fileMissing: true }] }).issue).toBe(
      'unavailable'
    )
  })

  it('uses block boundaries without breaking locks or taking pinned tracks', () => {
    const songs = [song('open', '9A'), song('intro', '3B'), a, b, x, y, song('close', '10A')]
    const plan = buildSetBridge({
      songs,
      blocks: [{ id: 'group', itemIds: ['intro', 'a'] }],
      candidates: songs,
      options: { ...options, anchorIds: ['intro', 'b'], keepFirst: true, keepLast: true }
    })
    expect(plan.orderedIds).toEqual(['open', 'intro', 'a', 'x', 'y', 'b', 'close'])
  })

  it('allows automatic must-play order and uses each bridge only once', () => {
    const songs = [a, b, song('c', '8A')]
    const plan = buildSetBridge({
      songs,
      blocks: [],
      candidates: [x, y],
      options: {
        ...options,
        keepFirst: true,
        preserveOrder: false,
        anchorIds: ['a', 'b', 'c']
      }
    })
    expect(plan.orderedIds).toEqual(['a', 'c', 'x', 'y', 'b'])
  })

  it('offers interchangeable tracks and swaps without duplicating SET rows', () => {
    const songs = [a, song('b', '10A'), x, song('z', '9A', 127)]
    const plan = buildSetBridge({ songs, blocks: [], candidates: songs, options })
    expect(plan.slots[0]).toEqual({ id: 'x', alternatives: ['z'] })
    expect(replaceSetBridgeTrack(plan.orderedIds, 'x', 'z')).toEqual(['a', 'z', 'b', 'x'])
    expect(replaceSetBridgeTrack(['a', 'x', 'b'], 'x', 'z')).toEqual(['a', 'z', 'b'])
  })

  it('searches thousands of candidates without allocating a library-sized pair matrix', () => {
    const candidates = Array.from({ length: 3000 }, (_, i) => song(String(i), '5B', 90 + (i % 30)))
    const plan = buildSetBridge({
      songs: [a, b],
      blocks: [],
      candidates: [...candidates, x, y],
      options
    })
    expect(plan.orderedIds).toEqual(['a', 'x', 'y', 'b'])
  })

  it('restores the other rows after cycling through two replacements', () => {
    const order = ['a', 'x', 'b', 'y', 'z']
    const one = replaceSetBridgeTrack(order, 'x', 'y', 'x')
    const two = replaceSetBridgeTrack(one, 'y', 'z', 'x')
    expect(two).toEqual(['a', 'z', 'b', 'y', 'x'])
    expect(replaceSetBridgeTrack(two, 'z', 'x', 'x')).toEqual(order)
  })

  it('never inserts inside a locked block or moves both pinned ends to fit a route', () => {
    const songs = [a, b]
    const input = { songs, candidates: [x, y], options }
    expect(buildSetBridge({ ...input, blocks: [{ id: 'block', itemIds: ['a', 'b'] }] }).issue).toBe(
      'locked'
    )
    expect(
      buildSetBridge({
        ...input,
        songs: [a, song('extra', '6B'), b],
        blocks: [],
        options: { ...options, keepFirst: true, keepLast: true }
      }).issue
    ).toBe('locked')
  })

  it('can bridge on tempo alone when key analysis is unavailable', () => {
    const plan = buildSetBridge({
      songs: [song('a', '', 116), song('b', '', 132)],
      blocks: [],
      candidates: [song('ramp', '', 124)],
      options
    })
    expect(plan.orderedIds).toEqual(['a', 'ramp', 'b'])
  })
})
