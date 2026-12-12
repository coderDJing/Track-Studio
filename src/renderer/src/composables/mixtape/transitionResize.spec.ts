import { describe, it, expect } from 'vitest'
import { resizeTrackAutomation, stretchOverlapBeats } from './transitionResize'
import { reverseArrangementChange } from './arrangementMove'
import type { MixtapeTrack } from './types'
import type { ArrangementChanges } from '@shared/mixtapeSampleClips'

const p = (sec: number, gain: number) => ({ sec, gain })
const at = (start: number, duration = 96) => ({ start, duration, base: duration })
const old = { start: 80, end: 96 },
  next = { start: 32, end: 96 }
describe('resizing the entire song overlap', () => {
  it('keeps a cut on the same musical fraction through a tempo glide', () => {
    const clock = { beatAt: (sec: number) => sec * sec, timeAt: Math.sqrt }
    const source = { start: 10, end: 20 },
      target = { start: 5, end: 20 }
    const half = Math.sqrt(250)
    const map = stretchOverlapBeats(source, target, clock)
    expect(clock.beatAt(map(half))).toBeCloseTo(212.5)
    const track = {
      id: 'a',
      lowEnvelope: [p(0, 1), p(half, 1), p(half, 0.0001), p(20, 0.0001)]
    } as MixtapeTrack
    const edits = resizeTrackAutomation(track, at(0, 20), at(0, 20), source, target, map)!
    expect(edits[0].after).toContainEqual(p(Number(Math.sqrt(212.5).toFixed(4)), 0.0001))
  })
  it('moves both edges of a hard cut together, independent of the eight-bar audition window', () => {
    const a = {
      id: 'a',
      lowEnvelope: [p(0, 1), p(80, 1), p(88, 1), p(88, 0.001), p(96, 0.001)],
      filterOuts: [{ startSec: 82, cutSec: 88, endSec: 96 }]
    } as MixtapeTrack
    const b = {
      id: 'b',
      bassEnvelope: [p(0, 0.001), p(8, 0.001), p(8, 1), p(16, 1), p(96, 1)]
    } as MixtapeTrack
    const edits = resizeTrackAutomation(a, at(0), at(0), old, next)!
    expect(edits[0].after).toEqual([p(0, 1), p(32, 1), p(64, 1), p(64, 0.001), p(96, 0.001)])
    expect(edits.find((e) => e.field === 'filterOuts')?.after).toEqual([
      { startSec: 40, cutSec: 64, endSec: 96 }
    ])
    expect(resizeTrackAutomation(b, at(80), at(32), old, next)![0].after).toEqual([
      p(0, 0.001),
      p(32, 0.001),
      p(32, 1),
      p(64, 1),
      p(96, 1)
    ])
  })
  it('keeps neighboring edits and interpolates where a slope crosses the overlap edge', () => {
    const track = {
      id: 'a',
      midEnvelope: [p(0, 1), p(8, 0.5), p(16, 1), p(96, 0.2)]
    } as MixtapeTrack
    expect(resizeTrackAutomation(track, at(0), at(0), old, next)![0].after).toEqual([
      p(0, 1),
      p(8, 0.5),
      p(16, 1),
      p(32, 0.36),
      p(96, 0.2)
    ])
  })
  it('retains endpoint order for repeated audio; incompatible source edits are unavailable', () => {
    const track = {
      id: 'a',
      loopSegments: [{ startSec: 4, endSec: 8, repeatCount: 1 }],
      drumsEnvelope: [p(0, 1), p(6, 0.2), p(12, 1)]
    } as MixtapeTrack
    const clock = { start: 0, base: 12, duration: 16 }
    expect(
      resizeTrackAutomation(track, clock, clock, { start: 8, end: 16 }, { start: 10, end: 16 })
    ).toBeNull()
    expect(
      resizeTrackAutomation(
        { ...track, drumsEnvelope: [p(0, 1), p(12, 1)] },
        clock,
        clock,
        { start: 8, end: 16 },
        { start: 10, end: 16 }
      )
    ).toEqual([])
  })
  it('retains the source time of automation hidden by an existing splice', () => {
    const clock = { start: 0, base: 20, duration: 16, cuts: [{ startSec: 4, endSec: 8, pass: 0 }] }
    const track = {
      id: 'a',
      lowEnvelope: [p(0, 1), p(6, 0.6), p(12, 0.8), p(20, 1)]
    } as MixtapeTrack
    const edits = resizeTrackAutomation(
      track,
      clock,
      clock,
      { start: 8, end: 16 },
      { start: 8, end: 12 }
    )
    expect(edits?.[0].after).toContainEqual(p(6, 0.6))
  })
  it('reverses layout guards as well as positions and automation', () => {
    const before = [p(0, 1), p(10, 0.1)],
      after = [p(0, 1), p(20, 0.1)]
    const change: ArrangementChanges = {
      positions: [{ id: 'b', before: 80, after: 32 }],
      samples: [],
      transition: {
        layout: [
          { id: 'a', startSec: 0, locks: [] },
          { id: 'b', startSec: 80, locks: ['bc'] }
        ],
        automation: [{ id: 'b', field: 'lowEnvelope', before, after }]
      }
    }
    const reverse = reverseArrangementChange(change)
    expect(reverse.transition!.layout[1]).toEqual({ id: 'b', startSec: 32, locks: ['bc'] })
    expect(reverse.transition!.automation[0].before).toEqual(after)
    expect(reverseArrangementChange(reverse)).toEqual(change)
  })
})
