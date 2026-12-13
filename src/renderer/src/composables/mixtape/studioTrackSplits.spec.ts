import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import { expect, it } from 'vitest'
import { splitMap, splitSpan, resolveSplitRow } from './studioTrackSplits'
import type { TimelineTrackLayout } from './types'
function row(id = 'a', startSec = 0): TimelineTrackLayout {
  return {
    track: {
      beatGridMap: createSongBeatGridMapV2FromFixedGrid({
        bpm: 120,
        firstBeatMs: 0,
        downbeatBeatOffset: 0,
        source: 'analysis'
      })!,
      id,
      title: id,
      artist: '',
      filePath: id + '.wav',
      originPath: '',
      mixOrder: 1,
      startSec,
      bpm: 120,
      originalBpm: 120,
      duration: '02:00',
      durationSec: 120
    },
    startSec,
    laneIndex: 0,
    startX: 0,
    width: 1000
  }
}
it('snaps even at overview zoom and selects the two sides without shortening the music', () => {
  const item = row()
  const map = splitMap(item, 120)
  const a = map.snap(3.88)!,
    b = map.snap(8.57)!
  expect(a).toEqual({ sec: 4, point: { sourceSec: 4, pass: 0 } })
  expect(b.sec).toBe(8.5)
  item.track.studioSplitPoints = [a.point, b.point]
  const updated = splitMap(item, 120)
  expect(updated.duration).toBe(map.duration)
  const marks = updated.display(item.track.studioSplitPoints)
  expect(splitSpan(marks, 120, 1)).toEqual({ start: 0, end: 4 })
  expect(splitSpan(marks, 120, 4)).toEqual({ start: 4, end: 8.5 })
  expect(splitSpan(marks, 120, 8.5, true)).toEqual({ start: 4, end: 8.5 })
  expect(splitSpan(marks, 120, 8.5)).toEqual({ start: 8.5, end: 120 })
  expect(map.snap(0)).toBeUndefined()
  expect(map.snap(120)).toBeUndefined()
})
it('separates repeats of the same audio and projects after a gap or deleted range', () => {
  const item = row()
  item.track.loopSegments = [{ startSec: 2, endSec: 6, repeatCount: 2 }]
  const loop = splitMap(item, 120)
  const repeated = loop.snap(8.1)!
  expect(repeated).toEqual({ sec: 8, point: { sourceSec: 4, pass: 1 } })
  expect(loop.display([repeated.point])).toEqual([repeated])
  item.track.studioCuts = [{ startSec: 3, endSec: 3, gapSec: 2, gapAtSec: 3, pass: 0 }]
  const gap = splitMap(item, 120)
  expect(gap.snap(4)).toBeUndefined()
  expect(gap.display([repeated.point])[0].sec).toBe(10)
  item.track.studioCuts = [{ startSec: 3, endSec: 5, pass: 0 }]
  const cut = splitMap(item, 120)
  expect(cut.display([repeated.point, { pass: 0, sourceSec: 4 }])).toEqual([
    { point: repeated.point, sec: 6 }
  ])
})
it('requires one active selected track in overlaps and follows the playhead elsewhere', () => {
  const a = row(),
    b = row('b', 96)
  const at = (time: number, ...ids: string[]) =>
    resolveSplitRow([a, b], new Set(ids), time, () => 120)
  expect(at(0, 'b')).toBe(a)
  expect(at(96)).toBeUndefined()
  expect(at(96, 'a', 'b')).toBeUndefined()
  expect(at(110, 'b')).toBe(b)
  expect(at(120)).toBe(b)
  expect(at(220)).toBeUndefined()
})
it('supports free sub-beat split positioning when Alt bypasses beat snapping', () => {
  const item = row()
  const clock = splitMap(item, 120)
  const snapped = clock.snap(10.17, false)
  const free = clock.snap(10.17, true)
  expect(snapped?.sec).toBe(10)
  expect(free?.sec).toBe(10.17)
  expect(free?.point.sourceSec).toBe(10.17)
})
