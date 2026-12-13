import { describe, expect, it } from 'vitest'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeTrack } from './types'
import { buildTransitionCurveMirrorChanges } from './studioTransitionMirror'
import { sampleMixEnvelopeAtSec } from './gainEnvelope'

function makeTrack(id: string, volumeEnvelope?: MixtapeTrack['volumeEnvelope']): MixtapeTrack {
  return {
    id,
    title: id,
    filePath: `/audio/${id}.mp3`,
    mixOrder: 1,
    bpm: 120,
    duration: '01:00',
    volumeEnvelope
  } as MixtapeTrack
}

describe('studioTransitionMirror', () => {
  it('mirrors volume fade curves horizontally inside the transition window while preserving outside points', () => {
    const outTrack = makeTrack('out', [
      { sec: 0, gain: 1 },
      { sec: 44, gain: 1 },
      { sec: 60, gain: 0.0001 }
    ])
    const inTrack = makeTrack('in', [
      { sec: 0, gain: 0.0001 },
      { sec: 16, gain: 1 },
      { sec: 60, gain: 1 }
    ])
    const row = {
      id: 'tr-1',
      key: 'tr-1',
      index: 0,
      start: 44,
      end: 60,
      label: 'out → in',
      bpms: [120, 120],
      keys: ['8A', '8A'],
      items: [
        { track: outTrack, laneIndex: 0, startSec: 0, endSec: 60 },
        { track: inTrack, laneIndex: 1, startSec: 44, endSec: 104 }
      ]
    } as unknown as TransitionDirectoryRow

    const changes = buildTransitionCurveMirrorChanges(row, 'volume', () => 60)
    expect(changes).toHaveLength(2)

    const outAfter = changes[0].after as NonNullable<MixtapeTrack['volumeEnvelope']>
    // Inside [44, 60] fade-out (1 -> 0) becomes fade-in (0 -> 1); before 44 stays 1
    expect(sampleMixEnvelopeAtSec('volume', outAfter, 20)).toBeCloseTo(1, 2)
    expect(sampleMixEnvelopeAtSec('volume', outAfter, 45)).toBeLessThan(0.15)
    expect(sampleMixEnvelopeAtSec('volume', outAfter, 59)).toBeGreaterThan(0.85)

    const inAfter = changes[1].after as NonNullable<MixtapeTrack['volumeEnvelope']>
    // Inside [0, 16] fade-in (0 -> 1) becomes fade-out (1 -> 0); after 16 stays 1
    expect(sampleMixEnvelopeAtSec('volume', inAfter, 1)).toBeGreaterThan(0.85)
    expect(sampleMixEnvelopeAtSec('volume', inAfter, 15)).toBeLessThan(0.15)
    expect(sampleMixEnvelopeAtSec('volume', inAfter, 30)).toBeCloseTo(1, 2)
  })
})
