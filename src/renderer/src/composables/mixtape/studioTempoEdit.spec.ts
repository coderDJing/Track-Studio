import { describe, it, expect } from 'vitest'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import {
  tempoEditDuration,
  insertTempoPoint,
  liftTempoSegment,
  moveTempoPoint,
  readTempoScale,
  setSongTempo,
  tempoPointPlan
} from './studioTempoEdit'
import type { MixtapeBpmPoint } from './types'

const scale = { minBpm: 100, maxBpm: 145 }
const points = [0, 24, 52, 80, 120].map((sec, i) => ({ sec, bpm: 110 + i * 5 }))
const clock = (p: MixtapeBpmPoint[]) =>
  createMixtapeMasterGrid({ points: p, fallbackBpm: 120, phaseOffsetSec: 0.115 })
describe('Studio tempo editing', () => {
  it('samples the line when inserting and ignores an existing anchor', () => {
    const next = insertTempoPoint(points, 12)
    expect(next[1]).toEqual({ sec: 12, bpm: 112.5, source: 'manual' })
    expect(insertTempoPoint(next, 12.0001)).toBe(next)
    expect(insertTempoPoint(next, 120)).toBe(next)
    expect(insertTempoPoint(next, 0)).toBe(next)
  })
  it('retains time boundaries and the order of internal points during a two-axis drag', () => {
    expect(moveTempoPoint(points, 0, 128, 22)[0].sec).toBe(0)
    expect(moveTempoPoint(points, 4, 128, 22)[4].sec).toBe(120)
    expect(moveTempoPoint(points, 2, 127.32, 12)[2]).toEqual({
      sec: 24.0002,
      bpm: 127.32,
      source: 'manual'
    })
    expect(moveTempoPoint(points, 2, 128, 109)[2].sec).toBe(79.9998)
  })
  it('moves both endpoints by equal amounts even when limited by the scale', () => {
    const next = liftTempoSegment(points, 1, 49, scale)
    expect(next.map((p) => p.bpm)).toEqual([110, 140, 145, 125, 130])
    expect(liftTempoSegment(points, 1, -39, scale).map((p) => p.bpm)).toEqual([
      110, 100, 105, 125, 130
    ])
    expect(next.map((p) => p.sec)).toEqual(points.map((p) => p.sec))
    expect(points[2].bpm).toBe(120)
  })
  it('preserves the adjoining automation while resetting a song', () => {
    const next = setSongTempo(points, 32, 64, 124)
    expect(next.map((p) => p.bpm)).toEqual([110, 115, 124, 124, 124, 125, 130])
    expect(next.map((p) => p.sec)).toEqual([0, 24, 32, 52, 64, 80, 120])
    const step = [...points.slice(0, 2), { sec: 24, bpm: 120 }, ...points.slice(2)]
    expect(setSongTempo(step, 24, 80, 129)[1]).toEqual(points[1])
  })
  it('keeps song starts and the end of the mix on their beats across a manual tempo edit', () => {
    const before = {
      snapshot: { bpmEnvelope: points, bpmEnvelopeDurationSec: 120, gridPhaseOffsetSec: 0.115 },
      entries: [0, 21, 60, 95].map((startSec, i) => ({ itemId: String(i), startSec }))
    }
    const result = tempoPointPlan(before, liftTempoSegment(points, 2, 10, scale), 120)
    const old = clock(points),
      edited = clock(result.snapshot.bpmEnvelope)
    for (const [i, e] of result.entries.entries())
      expect(edited.mapSecToBeats(e.startSec)).toBeCloseTo(
        old.mapSecToBeats(before.entries[i].startSec),
        3
      )
    expect(edited.mapSecToBeats(result.snapshot.bpmEnvelopeDurationSec)).toBeCloseTo(
      old.mapSecToBeats(120),
      3
    )
    expect(result.snapshot.studioTempo?.mode).toBe('manual')
  })
  it('retains phase and every anchor when the old penultimate node is beyond the faster mix end', () => {
    const before = {
      snapshot: { bpmEnvelope: points, bpmEnvelopeDurationSec: 120, gridPhaseOffsetSec: 0.115 },
      entries: [{ itemId: 'first', startSec: 0 }]
    }
    const plan = tempoPointPlan(
      before,
      points.map((p) => ({ ...p, bpm: 200 })),
      120
    )
    expect(plan.entries[0].startSec).toBe(0)
    expect(plan.snapshot.bpmEnvelope).toHaveLength(points.length)
    const after = createMixtapeMasterGrid({
      points: plan.snapshot.bpmEnvelope,
      fallbackBpm: 200,
      phaseOffsetSec: plan.snapshot.gridPhaseOffsetSec
    })
    expect(after.mapSecToBeats(plan.snapshot.bpmEnvelopeDurationSec)).toBeCloseTo(
      clock(points).mapSecToBeats(120),
      3
    )
  })
  it('does not add a phantom hold at a rounded timeline boundary', () => {
    expect(tempoEditDuration(points, 120.0002)).toBe(120)
    expect(tempoEditDuration(points, 119.9998)).toBe(120)
    expect(tempoEditDuration(points, 120.5)).toBe(120.5)
  })
  it('rejects non-finite, inverted and empty display ranges', () => {
    expect(readTempoScale(100, 145)).toEqual(scale)
    for (const args of [
      [NaN, 130],
      [152, 120],
      [102, 102],
      [0, 120],
      [100, Infinity]
    ])
      expect(readTempoScale(args[0], args[1])).toBeUndefined()
  })
})
