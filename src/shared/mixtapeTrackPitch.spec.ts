import { describe, expect, it } from 'vitest'
import {
  arrangementKey,
  needsPitchProcessor,
  pickBestHarmonicPitchChoice,
  trackPitchMessage
} from './mixtapeTrackPitch'

describe('project track transposition', () => {
  it('preserves the source key and computes the key after a semitone shift', () => {
    const track = { originalKey: 'Am', key: 'Em' }
    expect(arrangementKey(track)).toBe('Am')
    expect(arrangementKey({ ...track, pitchSemitones: 1 })).toBe('3A')
    expect(arrangementKey({ ...track, pitchSemitones: -1 })).toBe('1A')
    expect(arrangementKey({ pitchSemitones: 1 })).toBe('')
  })

  it('keeps unshifted varispeed on its native playback path', () => {
    expect(needsPitchProcessor({ masterTempo: false })).toBe(false)
    expect(needsPitchProcessor({})).toBe(true)
    for (const masterTempo of [true, false]) {
      const track = { pitchSemitones: -2, masterTempo }
      expect(needsPitchProcessor(track)).toBe(true)
      expect(trackPitchMessage(track)).toEqual({
        type: 'pitch',
        value: 2 ** (-2 / 12),
        followTempo: !masterTempo
      })
    }
  })

  it('picks the closest clash-free harmonic pitch shift when current shift clashes', () => {
    const choices = [
      { shift: -2, key: '6A', matches: ['compatible', 'compatible'] },
      { shift: -1, key: '1A', matches: ['distant', 'distant'] },
      { shift: 0, key: '8A', matches: ['distant', 'compatible'] },
      { shift: 1, key: '3A', matches: ['same', 'compatible'] },
      { shift: 2, key: '10A', matches: ['same', 'same'] }
    ]
    // Current shift 0 has 1 clash -> shift 2 has 0 clashes and 2 'same' matches
    expect(pickBestHarmonicPitchChoice(choices, 0)?.shift).toBe(2)
    // Already clash-free -> returns null
    expect(pickBestHarmonicPitchChoice(choices, 1)).toBeNull()
  })
})
