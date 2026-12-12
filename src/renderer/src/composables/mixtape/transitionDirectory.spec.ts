import { expect, it } from 'vitest'
import {
  indexTrackEntrances,
  indexOrderEntrances,
  listTransitionRanges,
  transitionAtTime
} from './transitionDirectory'
import type { TimelineTrackLayout } from './types'

function item(
  id: string,
  startSec: number,
  laneIndex: number,
  length: number,
  key = ''
): TimelineTrackLayout {
  return {
    track: {
      id,
      title: id,
      artist: '',
      filePath: id,
      originPath: '',
      duration: String(length),
      mixOrder: laneIndex,
      key,
      originalBpm: 123
    },
    startSec,
    laneIndex,
    startX: 0,
    width: 10
  }
}
it('lists each distinct overlap once in time order with its actual membership', () => {
  const rows = listTransitionRanges(
    [item('b', 4, 1, 12, '9A'), item('a', 0, 0, 12, '8A'), item('c', 8, 2, 2)],
    (track) => Number(track.duration)
  )
  expect(rows.map((row) => [row.start, row.end, row.items.map((item) => item.track.id)])).toEqual([
    [4, 8, ['a', 'b']],
    [8, 10, ['a', 'b', 'c']],
    [10, 12, ['a', 'b']]
  ])
  expect(rows[0].compatible).toBe(true)
  expect(rows[1].compatible).toBe(null)
  expect(rows[0].bpms).toEqual([123, 123])
})
it('omits clips on the same lane and treats clips that just touch as separate', () => {
  expect(
    listTransitionRanges([item('a', -2, 0, 4), item('b', -1, 0, 2), item('c', 2, 2, 4)], (track) =>
      Number(track.duration)
    )
  ).toEqual([])
})

it('links only real entrances and keeps the membership, effects, and locks of that interval', () => {
  const a = item('a', 0, 0, 20),
    b = item('b', 4, 1, 10),
    c = item('c', 8, 2, 2),
    d = item('d', 24, 1, 8)
  a.track.echoOuts = [{ kind: 'roll', startSec: 7, endSec: 8, beatSec: 0.5 }]
  a.track.filterOuts = [{ startSec: 8, cutSec: 9, endSec: 10 }]
  const ranges = listTransitionRanges([d, c, b, a], (t) => Number(t.duration))
  const coverLinks = indexTrackEntrances(ranges)
  expect([...coverLinks.keys()]).toEqual(['b', 'c'])
  expect(coverLinks.get('b')).toBe(ranges[0])
  expect(coverLinks.get('c')).toBe(ranges[1])
  const entrances = indexOrderEntrances(ranges, (sec) => sec * 2, [{ first: 'a', second: 'b' }])
  expect([...entrances.keys()]).toEqual(['b', 'c'])
  expect(entrances.get('b')).toMatchObject({
    range: { start: 4, end: 8 },
    beats: 8,
    ids: ['a', 'b'],
    effects: ['roll'],
    locked: true
  })
  expect(entrances.get('c')).toMatchObject({
    range: { start: 8, end: 10 },
    beats: 4,
    ids: ['a', 'b', 'c'],
    effects: ['filter'],
    locked: false
  })
})
it('handles simultaneous incoming songs and ignores touching and sub-millisecond overlaps', () => {
  const ranges = listTransitionRanges(
    [
      item('a', 0, 0, 10),
      item('b', 3, 1, 4),
      item('c', 3, 2, 4),
      item('d', 9.9999, 1, 3),
      item('e', 15, 0, 4),
      item('f', 19, 1, 4)
    ],
    (t) => Number(t.duration)
  )
  expect([...indexOrderEntrances(ranges, (sec) => sec, []).keys()]).toEqual(['b', 'c'])
})

it('measures tempo-dependent durations at the real placement of implicitly positioned songs', () => {
  const ranges = listTransitionRanges([item('a', -3, 0, 0), item('b', -1, 1, 0)], (track) =>
    track.startSec === -3 ? 4 : 1.5
  )
  const entrance = indexOrderEntrances(ranges, (sec) => sec * 2, []).get('b')
  expect(entrance).toMatchObject({
    beats: 3,
    range: { start: -1, end: 0.5 },
    previous: { id: 'a' }
  })
})

it('follows exact membership across adjacent ranges, gaps and backwards seeks', () => {
  const rows = listTransitionRanges(
    [
      item('a', -4, 0, 15),
      item('b', -2, 1, 4),
      item('c', -1, 2, 2),
      item('d', 0, 3, 1),
      item('e', 4, 1, 1)
    ],
    (track) => Number(track.duration)
  )
  const ids = (sec: number) => transitionAtTime(rows, sec)?.items.map((i) => i.track.id)
  expect(ids(-3)).toBeUndefined()
  expect(ids(-2)).toEqual(['a', 'b'])
  expect(ids(-1)).toEqual(['a', 'b', 'c'])
  expect(ids(0)).toEqual(['a', 'b', 'c', 'd'])
  expect(ids(1)).toEqual(['a', 'b'])
  expect(ids(2)).toBeUndefined()
  expect(ids(4)).toEqual(['a', 'e'])
  expect(ids(5)).toBeUndefined()
  expect(ids(-0.5)).toEqual(['a', 'b', 'c'])
})
