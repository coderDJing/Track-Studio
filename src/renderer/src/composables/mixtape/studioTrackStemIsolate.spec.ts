import { describe, expect, it } from 'vitest'
import type { MixtapeTrack } from './types'
import {
  buildPhraseStemIsolateChanges,
  buildTrackStemIsolateChanges,
  detectTrackStemIsolateMode
} from './studioTrackStemIsolate'
import { sampleMixEnvelopeAtSec } from './gainEnvelope'

function makeTrack(partial: Partial<MixtapeTrack> = {}): MixtapeTrack {
  return {
    id: 't1',
    title: 'Track 1',
    filePath: '/audio/t1.mp3',
    mixOrder: 1,
    bpm: 124,
    duration: '03:00',
    stemStatus: 'ready',
    ...partial
  } as MixtapeTrack
}

describe('studioTrackStemIsolate', () => {
  it('detects full mode by default and generates acapella / instrumental / noDrums changes', () => {
    const track = makeTrack()
    expect(detectTrackStemIsolateMode(track, 180)).toBe('full')

    const acapella = buildTrackStemIsolateChanges(track, 'acapella', 180)
    expect(acapella.map((c) => c.field)).toEqual(['drumsEnvelope', 'bassEnvelope', 'instEnvelope'])
    expect(acapella[0].after).toEqual([
      { sec: 0, gain: 0.0001 },
      { sec: 180, gain: 0.0001 }
    ])

    const acapellaTrack = makeTrack({
      drumsEnvelope: acapella[0].after as MixtapeTrack['drumsEnvelope'],
      bassEnvelope: acapella[1].after as MixtapeTrack['bassEnvelope'],
      instEnvelope: acapella[2].after as MixtapeTrack['instEnvelope']
    })
    expect(detectTrackStemIsolateMode(acapellaTrack, 180)).toBe('acapella')

    const restore = buildTrackStemIsolateChanges(acapellaTrack, 'full', 180)
    expect(restore).toHaveLength(3)
    expect(restore.every((c) => c.after.length === 0)).toBe(true)
  })

  it('detects instrumental and noDrums modes accurately', () => {
    const instTrack = makeTrack({
      vocalEnvelope: [
        { sec: 0, gain: 0.0001 },
        { sec: 180, gain: 0.0001 }
      ]
    })
    expect(detectTrackStemIsolateMode(instTrack, 180)).toBe('instrumental')

    const noDrumsTrack = makeTrack({
      drumsEnvelope: [
        { sec: 0, gain: 0.0001 },
        { sec: 180, gain: 0.0001 }
      ]
    })
    expect(detectTrackStemIsolateMode(noDrumsTrack, 180)).toBe('noDrums')
  })

  it('isolates stems only inside the selected phrase range while preserving outside audio', () => {
    const track = makeTrack()
    const changes = buildPhraseStemIsolateChanges(track, 'instrumental', 32, 64, 180)
    expect(changes).toHaveLength(1)
    expect(changes[0].field).toBe('vocalEnvelope')
    const after = changes[0].after as NonNullable<MixtapeTrack['vocalEnvelope']>
    expect(sampleMixEnvelopeAtSec('vocal', after, 10)).toBeCloseTo(1, 2)
    expect(sampleMixEnvelopeAtSec('vocal', after, 48)).toBeLessThan(0.01)
    expect(sampleMixEnvelopeAtSec('vocal', after, 90)).toBeCloseTo(1, 2)

    const restored = buildPhraseStemIsolateChanges(
      makeTrack({ vocalEnvelope: after }),
      'full',
      32,
      64,
      180
    )
    expect(restored).toHaveLength(1)
    expect(restored[0].after).toEqual([])
  })
})
