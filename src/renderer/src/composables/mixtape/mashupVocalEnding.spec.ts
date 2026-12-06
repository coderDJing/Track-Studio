import { describe, expect, it } from 'vitest'
import { readMixtapeSampleClips } from '@shared/mixtapeSampleClips'
import { blendVocalEnding, vocalEndingTiming } from './mashupVocalEnding'

describe('a phrase ending on the performed beat grid', () => {
  const clock = { beatAt: (sec: number) => sec * sec, timeAt: Math.sqrt }
  it('leaves the lead vocal intact, then brings both stereo channels of the matched vocal in on the last beat during a tempo ramp', () => {
    const start = 2,
      duration = 3,
      rate = 1000
    const timing = vocalEndingTiming(clock, start, duration)
    expect(timing.fade).toBeCloseTo(Math.sqrt(21) - start)
    expect(timing.entry).toBeCloseTo(Math.sqrt(24) - start)
    const frames = rate * duration,
      entry = Math.round(timing.entry * rate)
    const original = [0.5, -0.2].map((v) => new Float32Array(frames).fill(v))
    const incoming = [-0.75, 0.375].map((v) => new Float32Array(frames - entry).fill(v))
    const result = original.map(() => new Float32Array(frames))
    blendVocalEnding(original, incoming, result, rate, timing)
    for (let frame = 0; frame < frames; frame += 13) {
      const remaining = 25 - (2 + frame / rate) ** 2
      for (const ch of [0, 1]) {
        const expected =
          original[ch][frame] * Math.min(1, remaining / 4) +
          (frame < entry ? 0 : incoming[ch][frame - entry] * Math.max(0, 1 - remaining))
        expect(result[ch][frame]).toBeCloseTo(expected, 6)
      }
    }
  })
  it('shortens the outgoing fade for a fractional phrase and plays the incoming vocal from the start of a sub-beat selection', () => {
    const clock = { beatAt: (s: number) => 2 * s, timeAt: (b: number) => b / 2 }
    const short = vocalEndingTiming(clock, 2.25, 2.75)
    expect(short.fade).toBe(2.0625)
    expect(short.entry).toBe(2.25)
    const tiny = vocalEndingTiming(clock, 2.25, 0.25)
    expect(tiny.entry).toBe(0)
    expect(tiny.fade).toBe(0.1875)
  })
  it('restores the selected vocal and preserves both alternatives through arrangement parsing and clip trims', () => {
    const clip = {
      id: 'v',
      trackId: '',
      kind: 'full',
      sourceStartSec: 0.15,
      sourceEndSec: 3.1,
      startSec: 2.6,
      gainDb: -2
    }
    const paths = { originalPath: '/music/source.wav', joinedPath: '/music/joined.wav' }
    for (const enabled of [true, false]) {
      const media = {
        filePath: enabled ? paths.joinedPath : paths.originalPath,
        durationSec: 3.7,
        vocalEnding: { ...paths, enabled }
      }
      expect(
        readMixtapeSampleClips([{ ...clip, externalSource: media }])[0].externalSource
      ).toEqual(media)
    }
    const newMedia = { filePath: '/music/replacement.wav', durationSec: 3.7 }
    expect(
      readMixtapeSampleClips([
        { ...clip, externalSource: { ...newMedia, vocalEnding: { ...paths, enabled: true } } }
      ])[0].externalSource
    ).toEqual(newMedia)
  })
})
