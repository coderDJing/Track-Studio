import { describe, expect, it, vi } from 'vitest'
import { readEchoOuts, echoTailEnd } from '@shared/mixtapeEchoOut'
import { validAutomation } from '@shared/mixtapeTransitionMove'
import { backingKeyShift } from '@shared/mixtapeLibraryMatch'
import { sampleFilterHz } from '@shared/mixtapeSampleVolume'
import { readMixtapeSampleClips } from '@shared/mixtapeSampleClips'
import { materializeExit } from './timelineExitRender'
import { echoEntries } from './timelineEchoOut'
import { vocalPhrases } from './vocalPlacements'
import { presetEnvelope } from './transitionPresets'
import { externalSampleAudio } from './externalSampleAudio'

class TestBuffer {
  numberOfChannels: number
  length: number
  sampleRate: number
  channels: Float32Array[]
  constructor(opts: { numberOfChannels: number; length: number; sampleRate: number }) {
    this.length = opts.length
    this.numberOfChannels = opts.numberOfChannels
    this.sampleRate = opts.sampleRate
    this.channels = Array.from(
      { length: this.numberOfChannels },
      () => new Float32Array(this.length)
    )
  }
  getChannelData(ch: number) {
    return this.channels[ch]
  }
}
describe('arranged exit effects', () => {
  it('round trips kinds through the same validation used to move saved transitions', () => {
    for (const kind of ['roll', 'vocalEcho', 'brake', 'reverb']) {
      const ranges = [{ startSec: 4, endSec: 6, beatSec: 0.5, kind }]
      expect(readEchoOuts(ranges)).toEqual(ranges)
      expect(validAutomation('echoOuts', ranges)).toBe(true)
    }
    expect(readEchoOuts([{ startSec: 4, endSec: 6, beatSec: 0.5, kind: 'bad' }])).toEqual([])
  })
  it('renders an accelerating roll, slowing brake, and decaying wet tail from the source beat', () => {
    vi.stubGlobal('AudioBuffer', TestBuffer)
    try {
      const source = externalSampleAudio(
        {
          id: 'i',
          trackId: '',
          kind: 'full',
          externalSource: { filePath: 'audio.wav', durationSec: 8 },
          sourceStartSec: 0,
          sourceEndSec: 8,
          startSec: 0,
          gainDb: 0
        },
        false,
        () => true
      )!.source
      const input = new TestBuffer({ numberOfChannels: 1, length: 8000, sampleRate: 1000 })
      const data = input.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = Math.sin((2 * Math.PI * 50 * i) / 1000)
      source.audioRef!.audioBuffer = input as unknown as AudioBuffer
      const audio = (kind: 'roll' | 'brake' | 'reverb') => {
        const ranges = [{ kind, startSec: 4, endSec: 6, beatSec: 0.5 }]
        const [entry] = echoEntries(source, 0, ranges)
        expect(entry.startSec + entry.duration).toBeCloseTo(echoTailEnd(ranges, 8))
        const rendered = materializeExit(entry)
        expect(rendered.tempoRatio).toBe(1)
        return rendered.audioRef!.audioBuffer!.getChannelData(0)
      }
      const roll = audio('roll')
      expect(roll.length).toBe(1000)
      for (const boundary of [250, 500, 625, 750, 875])
        expect(Math.abs(roll[boundary])).toBeLessThan(0.001)
      const brake = audio('brake')
      const crossings = (values: Float32Array) =>
        values.filter((v, i) => i && v > 0 && values[i - 1] <= 0).length
      expect(crossings(brake.slice(0, 200))).toBeGreaterThan(crossings(brake.slice(300)))
      const reverb = audio('reverb')
      const energy = (a: Float32Array) => a.reduce((n, v) => n + v * v, 0) / a.length
      expect(energy(reverb.slice(500, 700))).toBeGreaterThan(0.0001)
      expect(energy(reverb.slice(-200))).toBeLessThan(energy(reverb.slice(500, 700)) * 0.01)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
it('uses rests on both sides to find a complete sung phrase', () => {
  const peaks = Array.from({ length: 100 }, (_, i) => (i >= 12 && i < 54 ? 0.4 : 0))
  const phrases = vocalPhrases({ start: 4, end: 9, peaks }, 0.5)
  expect(phrases).toHaveLength(1)
  expect(phrases[0].start).toBeCloseTo(4.54)
  expect(vocalPhrases({ start: 4, end: 9, peaks: peaks.map(() => 1) }, 0.5)).toEqual([])
})
it('aligns the backing pitch against a vocal, including relative keys', () => {
  expect(backingKeyShift('Am', 'C')).toBe(0)
  expect(backingKeyShift('Am', 'Gm')).toBe(2)
  expect(backingKeyShift('Gm', 'Am')).toBe(-2)
  expect(backingKeyShift('?', 'Am')).toBeNull()
})
it('preserves independent sample filter automation through persistence', () => {
  const points = [
    { sec: 1, db: -24 },
    { sec: 3, db: 0 }
  ]
  const [clip] = readMixtapeSampleClips([
    {
      id: 'i',
      trackId: 't',
      kind: 'vocal',
      startSec: 0,
      sourceStartSec: 1,
      sourceEndSec: 3,
      gainDb: 0,
      filterPoints: points
    }
  ])
  expect(clip.filterPoints).toEqual(points)
  expect(sampleFilterHz(points[0].db)).toBeCloseTo(312.5)
  expect(sampleFilterHz(points[1].db)).toBe(20000)
})
it('can switch a muted lane to a two-bar handoff without writing the neighbouring lanes', () => {
  const target = {
    start: 2,
    end: 14,
    pivot: 8,
    fadeStart: 6,
    fadeEnd: 10,
    outgoing: 'a',
    incoming: 'b'
  }
  const curve = presetEnvelope(
    'crossfade',
    target,
    true,
    0,
    16,
    [
      { sec: 0, gain: 0.0001 },
      { sec: 16, gain: 0.0001 }
    ],
    'bass',
    'twoBars'
  )
  expect(curve).toContainEqual({ sec: 6, gain: 1 })
  expect(curve).toContainEqual({ sec: 10, gain: 0.0001 })
})
