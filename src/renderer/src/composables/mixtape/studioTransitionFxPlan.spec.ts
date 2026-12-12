import { describe, expect, it } from 'vitest'
import {
  planStudioTransitionFx,
  renderFxCurve,
  studioEffectLane,
  withStudioFxTail
} from './studioTransitionFxPlan'
import { readStudioFxRanges, readSampleStudioFxRanges } from '@shared/mixtapeStudioTransitionFx'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import type { MixtapeTrack } from './types'

describe('Studio transition effects', () => {
  it('routes echo and scratch to different decks without losing track blocks or changing the scratch cue', () => {
    const ranges = readStudioFxRanges({
      echo: { start: 0.75, end: 1 },
      scratch: {
        start: 0.75,
        end: 1,
        scratchDeck: 'incoming',
        scratch: { pattern: 'EA.R<', easing: 0.5, incoming: false }
      }
    })
    expect(readSampleStudioFxRanges(ranges).scratch?.scratchDeck).toBeUndefined()
    const out: MixtapeTrack = {
      ...parseSnapshot({ id: 'first', filePath: '/first.wav' }, 0, ''),
      bpm: 120,
      studioTransitionFx: { next: ['echo', 'scratch'] },
      studioTransitionFxRanges: { next: ranges }
    }
    const next: MixtapeTrack = {
      ...parseSnapshot({ id: 'next', filePath: '/next.wav' }, 1, ''),
      bpm: 120,
      studioTrackBlocks: [{ id: 'fx', effect: 'pump', startBeat: 2, endBeat: 4 }]
    }
    for (const tracks of [
      [next, out],
      [out, next]
    ]) {
      const plan = planStudioTransitionFx(
        tracks,
        () => 16,
        () => 16,
        (t) => (t.id === 'first' ? 0 : 8)
      )
      expect(plan.get('first')?.map((w) => Object.keys(w.lanes))).toEqual([['echo']])
      expect(plan.get('next')).toMatchObject([
        { blockId: 'fx', start: 9, end: 10 },
        { start: 14, end: 16, scratch: { pattern: 'EA.R<', incoming: false } }
      ])
    }
    const override = {
      ...out,
      studioTransitionFxRanges: {
        next: {
          scratch: { start: 0.75, end: 1, scratch: { pattern: 'EA', incoming: true, easing: 0 } }
        }
      }
    }
    const plan = planStudioTransitionFx(
      [out, next],
      () => 16,
      () => 16,
      (t) => (t.id === 'first' ? 0 : 8),
      new Map([['first', override]])
    )
    expect(plan.get('first')?.some((w) => w.scratch?.incoming)).toBe(true)
    expect(plan.get('next')).toHaveLength(1)
  })
  it('positions two blocks on a single track without an overlap and retimes them with its start', () => {
    const track: MixtapeTrack = {
      ...parseSnapshot({ id: 'solo', filePath: '/solo.wav' }, 0, ''),
      bpm: 120,
      studioTrackBlocks: [
        { id: 'a', startBeat: 2, endBeat: 4, effect: 'pump', mix: 0.5 },
        { id: 'b', startBeat: 16, endBeat: 24, effect: 'pump' }
      ]
    }
    const plan = (sec: number) =>
      planStudioTransitionFx(
        [track],
        () => 16,
        () => 16,
        () => sec
      ).get('solo')!
    expect(plan(0).map((w) => [w.start, w.end, w.bounded])).toEqual([
      [1, 2, true],
      [8, 12, true]
    ])
    expect(plan(10).map((w) => [w.start, w.end])).toEqual([
      [11, 12],
      [18, 22]
    ])
    expect(plan(10)[0].lanes.pump?.at(-1)?.amount).toBeCloseTo(0.425)
  })
  it('lets reverb ring past the dry end but observes a hard mix out', () => {
    const entry = {
      startSec: 1,
      duration: 9,
      bpm: 120,
      studioFx: [
        {
          start: 5,
          end: 9,
          beats: [],
          lanes: {
            reverb: [
              { sec: 5, amount: 0.3 },
              { sec: 9, amount: 0 }
            ]
          }
        }
      ]
    }
    expect(withStudioFxTail(entry)).toHaveProperty('effectTailSec', 4.5)
    expect(withStudioFxTail(entry, 11)).toHaveProperty('effectTailSec', 1)
  })
  it('retimes custom points in beats and scales their mix from neutral', () => {
    const range = {
      start: 0,
      end: 1,
      curve: [
        { at: 0, amount: 0 },
        { at: 0.25, amount: 1 },
        { at: 1, amount: 0 }
      ],
      mix: 0.6
    }
    expect(renderFxCurve('pump', 16, range)).toEqual([
      [0, 0],
      [4, 0.6],
      [16, 0]
    ])
    expect(renderFxCurve('filter', 8, range)).toEqual([
      [0, 0.5],
      [2, 0.8],
      [8, 0.5]
    ])
    expect(renderFxCurve('echo', 8, { ...range, mix: 0 }).every(([, v]) => v === 0)).toBe(true)
    const echo = renderFxCurve('echo', 4, {
      ...range,
      curve: [
        { at: 0, amount: 1 },
        { at: 1, amount: 1 }
      ]
    })
    expect(echo[0]).toEqual([0, 0])
    expect(echo.at(-1)).toEqual([4, 0])
  })
  it('uses the upstream last-bar echo send, brake ramp, noise rise and pump depth', () => {
    expect(studioEffectLane('filter', 32)).toEqual([
      [0, 0.5],
      [32, 0.92]
    ])
    expect(studioEffectLane('echo', 32)).toEqual([
      [0, 0],
      [28, 0],
      [28.01, 0.8],
      [31.99, 0.8],
      [32, 0]
    ])
    expect(studioEffectLane('brake', 32)).toEqual([
      [0, 0],
      [28, 0],
      [32, 1]
    ])
    expect(studioEffectLane('noise', 32)).toEqual([
      [0, 0],
      [16, 0],
      [31.99, 1],
      [32, 0]
    ])
    expect(studioEffectLane('pump', 32)).toEqual([
      [0, 0],
      [32, 0.85]
    ])
  })

  it('scales each edited block inside the overlap, including audition overrides', () => {
    const out = {
      ...parseSnapshot({ id: 'out', filePath: '/out.wav' }, 0, ''),
      bpm: 120,
      studioTransitionFx: { in: ['filter', 'pump'] as ('filter' | 'pump')[] },
      studioTransitionFxRanges: { in: { filter: { start: 0.25, end: 0.5 } } }
    }
    const incoming = { ...out, id: 'in', studioTransitionFx: undefined }
    const plan = (offset: number) =>
      planStudioTransitionFx(
        [out, incoming],
        () => 16,
        () => 16,
        (t) => (t.id === 'out' ? 0 : offset)
      ).get('out')!
    expect(plan(8).map((w) => [w.start, w.end, Object.keys(w.lanes)])).toEqual([
      [8, 16, ['pump']],
      [10, 12, ['filter']]
    ])
    expect(plan(4)[1]).toMatchObject({ start: 7, end: 10, bounded: true })
    expect(plan(8)[1].lanes.filter?.map((p) => p.sec)).toEqual([10, 12])
    const dry = { ...out, studioTransitionFx: undefined }
    expect(
      planStudioTransitionFx(
        [dry, incoming],
        () => 16,
        () => 16,
        (track) => (track.id === 'out' ? 0 : 8),
        new Map([['out', out]])
      ).get('out')
    ).toEqual(plan(8))
  })

  it('moves the effects with the overlap and keeps the echo audible past the dry ending', () => {
    const outgoing: MixtapeTrack = {
      ...parseSnapshot({ id: 'out', filePath: '/out.wav' }, 0, ''),
      bpm: 120,
      studioTransitionFx: { in: ['echo', 'pump'] }
    }
    const incoming = { ...parseSnapshot({ id: 'in', filePath: '/in.wav' }, 1, ''), bpm: 120 }
    const position = (item: MixtapeTrack) => (item.id === 'out' ? 0 : 8)
    const effects = planStudioTransitionFx(
      [outgoing, incoming],
      () => 16,
      () => 16,
      position
    )
    const windows = effects.get('out')!
    expect(effects.has('in')).toBe(false)
    expect(windows[0]).toMatchObject({ start: 8, end: 16 })
    expect(windows[0].beats.slice(0, 3)).toEqual([8, 8.5, 9])
    expect(
      withStudioFxTail({ startSec: 0, duration: 16, bpm: 120, studioFx: windows })
    ).toHaveProperty('effectTailSec', expect.closeTo(2.05))
    expect(
      withStudioFxTail({ startSec: 0, duration: 16, bpm: 120, studioFx: windows }, 16)
    ).toHaveProperty('effectTailSec', 0)
    expect(
      planStudioTransitionFx(
        [outgoing, incoming],
        () => 16,
        () => 16,
        (item) => position(item) * 3
      ).size
    ).toBe(0)
  })
})
