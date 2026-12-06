import { describe, expect, it } from 'vitest'
import {
  planStudioTransitionFx,
  studioEffectLane,
  withStudioFxTail
} from './studioTransitionFxPlan'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import type { MixtapeTrack } from './types'

describe('Studio transition effects', () => {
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
      planStudioTransitionFx(
        [outgoing, incoming],
        () => 16,
        () => 16,
        (item) => position(item) * 3
      ).size
    ).toBe(0)
  })
})
