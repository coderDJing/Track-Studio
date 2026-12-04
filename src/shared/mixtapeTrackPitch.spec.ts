import { describe, expect, it } from 'vitest'
import { arrangementKey, needsPitchProcessor, trackPitchMessage } from './mixtapeTrackPitch'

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
})
