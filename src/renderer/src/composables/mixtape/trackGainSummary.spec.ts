import { describe, expect, it } from 'vitest'
import type { MixtapeTrack } from './types'
import { summarizeTrackGainBadge } from './trackGainSummary'

function makeTrack(partial: Partial<MixtapeTrack> = {}): MixtapeTrack {
  return {
    id: 't1',
    title: 'Track 1',
    filePath: '/audio/t1.mp3',
    mixOrder: 1,
    bpm: 124,
    duration: '03:00',
    ...partial
  } as MixtapeTrack
}

describe('trackGainSummary', () => {
  it('returns null when track has unity gain', () => {
    expect(summarizeTrackGainBadge(makeTrack())).toBeNull()
    expect(
      summarizeTrackGainBadge(
        makeTrack({
          gainEnvelope: [
            { sec: 0, gain: 1 },
            { sec: 180, gain: 1 }
          ]
        })
      )
    ).toBeNull()
  })

  it('computes dB badge from gainEnvelope average gain', () => {
    const boosted = summarizeTrackGainBadge(
      makeTrack({
        gainEnvelope: [
          { sec: 0, gain: 1.4125 },
          { sec: 180, gain: 1.4125 }
        ]
      })
    )
    expect(boosted).toEqual({ db: 3, label: '+3.0 dB', positive: true })

    const attenuated = summarizeTrackGainBadge(
      makeTrack({
        gainEnvelope: [{ sec: 0, gain: 0.7079 }]
      })
    )
    expect(attenuated).toEqual({ db: -3, label: '-3.0 dB', positive: false })
  })
})
