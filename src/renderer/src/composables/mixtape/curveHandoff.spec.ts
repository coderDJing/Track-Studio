import { describe, expect, it } from 'vitest'
import { findCurveHandoffs, handoffEdgeBounds, moveLinkedFade } from './curveHandoff'
import type { TimelineTrackLayout } from './types'

const layout = (laneIndex: number, startSec: number, points: number[][]): TimelineTrackLayout => ({
  laneIndex,
  startSec,
  startX: startSec * 50,
  width: 800,
  track: {
    id: String(laneIndex),
    title: '',
    artist: '',
    duration: '00:16',
    filePath: '',
    originPath: '',
    mixOrder: laneIndex,
    lowEnvelope: points.map(([sec, gain]) => ({ sec, gain }))
  }
})
const outgoing = () =>
  layout(0, 0, [
    [0, 1],
    [8, 1],
    [8.3, 0.7],
    [9, 0.25],
    [16, 0.25]
  ])
const incoming = () =>
  layout(1, 6, [
    [0, 0.1],
    [2, 0.1],
    [2.6, 0.5],
    [3, 1],
    [16, 1]
  ])
const pairs = (...items: TimelineTrackLayout[]) => findCurveHandoffs('low', items, () => 16)

describe('linked EQ low fades', () => {
  it('translates both ramps, retaining their distinct internal timing and gains', () => {
    const [pair] = pairs(outgoing(), incoming())
    expect(pair.outgoing.time).toBe(8.5)
    expect(moveLinkedFade(pair.outgoing, 0.5)).toEqual(
      layout(0, 0, [
        [0, 1],
        [8.5, 1],
        [8.8, 0.7],
        [9.5, 0.25],
        [16, 0.25]
      ]).track.lowEnvelope
    )
    expect(moveLinkedFade(pair.incoming, 0.5)).toEqual(
      layout(1, 6, [
        [0, 0.1],
        [2.5, 0.1],
        [3.1, 0.5],
        [3.5, 1],
        [16, 1]
      ]).track.lowEnvelope
    )
  })
  it('ignores offset fades, different durations, cuts, flat envelopes, and ambiguous matches', () => {
    expect(pairs(outgoing(), { ...incoming(), startSec: 7 })).toEqual([])
    expect(
      pairs(
        outgoing(),
        layout(1, 6, [
          [0, 0.1],
          [2, 0.1],
          [4, 1],
          [16, 1]
        ])
      )
    ).toEqual([])
    expect(
      pairs(
        outgoing(),
        layout(1, 6, [
          [0, 0.1],
          [2, 0.1],
          [2, 1],
          [16, 1]
        ])
      )
    ).toEqual([])
    expect(
      pairs(
        outgoing(),
        layout(1, 6, [
          [0, 1],
          [16, 1]
        ])
      )
    ).toEqual([])
    expect(pairs(outgoing(), incoming(), { ...incoming(), laneIndex: 2 })).toEqual([])
  })
  it('keeps the opposite endpoint and scales the internal points with either edge', () => {
    const [pair] = pairs(outgoing(), incoming())
    expect(moveLinkedFade(pair.outgoing, 1, 'end')).toEqual([
      { sec: 0, gain: 1 },
      { sec: 8, gain: 1 },
      { sec: 8.6, gain: 0.7 },
      { sec: 10, gain: 0.25 },
      { sec: 16, gain: 0.25 }
    ])
    expect(moveLinkedFade(pair.incoming, 0.5, 'start')).toEqual([
      { sec: 0, gain: 0.1 },
      { sec: 2.5, gain: 0.1 },
      { sec: 2.8, gain: 0.5 },
      { sec: 3, gain: 1 },
      { sec: 16, gain: 1 }
    ])
  })
  it('keeps shared bounds at the track edges and leaves room for internal points', () => {
    const [pair] = pairs(outgoing(), incoming())
    const start = handoffEdgeBounds(pair, 'start')
    const end = handoffEdgeBounds(pair, 'end')
    expect(start.min).toBe(6)
    expect(end.max).toBe(16)
    expect(start.max).toBeLessThan(end.anchor)
    expect(end.min).toBeGreaterThan(start.anchor)
    const points = moveLinkedFade(pair.outgoing, start.max - start.anchor, 'start')
    expect(points[2].sec - points[1].sec).toBeGreaterThan(0.0001)
    expect(points[3].sec - points[2].sec).toBeGreaterThan(0.0001)
  })
  it('respects other automation and can translate a fade starting at a track boundary', () => {
    const a = layout(0, 0, [
      [0, 1],
      [8, 1],
      [9, 0.25],
      [11, 0.25],
      [12, 1],
      [16, 1]
    ])
    const b = layout(1, 8, [
      [0, 0.1],
      [1, 1],
      [16, 1]
    ])
    const [pair] = pairs(a, b)
    expect(pair.min).toBe(8.5)
    expect(pair.max).toBeLessThan(10.5)
    expect(moveLinkedFade(pair.incoming, 1)).toEqual(
      layout(1, 8, [
        [0, 0.1],
        [1, 0.1],
        [2, 1],
        [16, 1]
      ]).track.lowEnvelope
    )
    const movedA = { ...a, track: { ...a.track, lowEnvelope: moveLinkedFade(pair.outgoing, 1) } }
    const movedB = { ...b, track: { ...b.track, lowEnvelope: moveLinkedFade(pair.incoming, 1) } }
    const [movedPair] = pairs(movedA, movedB)
    expect(movedPair.min).toBe(pair.outgoing.time)
    expect(moveLinkedFade(movedPair.incoming, -1)).toEqual(b.track.lowEnvelope)
    expect(moveLinkedFade(pair.outgoing, 1).slice(-3)).toEqual(a.track.lowEnvelope!.slice(-3))
  })
})

it.each(['high', 'mid', 'volume'] as const)(
  'links matching %s fades independently from the low EQ',
  (param) => {
    const out = outgoing(),
      into = incoming()
    for (const item of [out, into]) {
      item.track[`${param}Envelope`] = item.track.lowEnvelope
      delete item.track.lowEnvelope
    }
    const pairs = findCurveHandoffs(param, [out, into], () => 16)
    expect(pairs).toHaveLength(1)
    expect(pairs[0].stem).toBe(param)
    expect(findCurveHandoffs('low', [out, into], () => 16)).toEqual([])
  }
)
