import { resampleTonalAudio } from '@shared/mixtapeTonalResample'
import { describe, expect, it, vi } from 'vitest'
import { mashupBarFit, barChroma, type TonalAudio } from '@shared/mixtapePhraseHarmony'
import { stemBusLevels, type StemBusId } from './timelineStemResidual'
import { createLaneMonitor } from './mixtapeLaneMonitor'

const tone = (notes: number[]) => ({
  rate: 8000,
  samples: Float32Array.from(
    { length: notes.length * 8000 },
    (_, i) => Math.sin((2 * Math.PI * (i % 8000) * notes[Math.floor(i / 8000)]) / 8000) * 0.2
  )
})
function fitAudio(a: TonalAudio, b: TonalAudio, duration: number, starts: number[]) {
  const rows = (audio: TonalAudio) =>
    starts.map((s, i) => barChroma(audio, s, starts[i + 1] ?? duration))
  return mashupBarFit(rows(a), rows(b))
}
describe('mashup bar audition', () => {
  it('distinguishes a sung major seventh from a minor ninth over the same root', () => {
    const scores = fitAudio(tone([493.88, 277.18]), tone([261.63, 261.63]), 2, [0, 1])
    expect(scores[0]!).toBeGreaterThan(scores[1]! + 0.3)
  })
  it('scores the last bar of a 32-bar phrase at its own offset', () => {
    const notes = Array<number>(32).fill(440)
    const scores = fitAudio(
      tone(notes),
      tone([...notes.slice(0, 31), 466.16]),
      32,
      notes.map((_, i) => i)
    )
    expect(scores).toHaveLength(32)
    expect(scores[30]!).toBeGreaterThan(scores[31]! + 0.2)
  })
  it('chooses unison over a semitone clash and leaves silent bars unscored', () => {
    const scores = fitAudio(
      tone([440, 440, 0, 440]),
      tone([440, 466.16, 440, 440]),
      4,
      [0, 1, 2, 3]
    )
    expect(scores[0]!).toBeGreaterThan(scores[1]! + 0.2)
    expect(scores[2]).toBeNull()
    expect(scores[0]).toBeCloseTo(scores[3]!, 6)
  })
})
it('plays the original at unity and removes its contribution when isolating stems', () => {
  const ids: StemBusId[] = ['original', 'drums', 'bass', 'inst', 'vocal']
  expect(stemBusLevels(ids, () => 1)).toEqual([1, 0, 0, 0, 0])
  expect(stemBusLevels(ids, (id) => (id === 'vocal' ? 1 : 0))).toEqual([0, 0, 0, 0, 1])
  expect(stemBusLevels(ids, (id) => (id === 'vocal' ? 0.25 : 0.75))).toEqual([
    0.25, 0.5, 0.5, 0.5, 0
  ])
  expect(stemBusLevels(['vocal'], () => 1)).toEqual([1])
})
it('keeps mute selections on all four lanes when solo is released', () => {
  const monitor = createLaneMonitor()
  monitor.setRoutes(
    new Map([
      ['a', 0],
      ['sameLane', 0],
      ['sample:b', 3]
    ])
  )
  const ctx = {
    currentTime: 0,
    createGain() {
      return {
        context: ctx,
        gain: {
          value: 1,
          setTargetAtTime(v: number) {
            this.value = v
          }
        },
        connect: vi.fn(),
        disconnect: vi.fn()
      }
    }
  }
  const a = monitor.output('a', ctx as unknown as AudioContext, {} as AudioNode)
  const b = monitor.output('sample:b', ctx as unknown as AudioContext, {} as AudioNode)
  const same = monitor.output('sameLane', ctx as unknown as AudioContext, {} as AudioNode)
  monitor.toggleTrackMute('a')
  expect([a.gain.value, same.gain.value, b.gain.value]).toEqual([0, 1, 1])
  monitor.selectTrack('a', true)
  expect(a.gain.value).toBe(1)
  monitor.selectTrack(null)
  expect(a.gain.value).toBe(0)
  monitor.toggleTrackMute('a')
  monitor.selectTrack('a', true)
  expect([a.gain.value, same.gain.value, b.gain.value]).toEqual([1, 0, 0])
  monitor.select(0)
  expect(monitor.trackSolo.value).toBeNull()
  expect([a.gain.value, same.gain.value, b.gain.value]).toEqual([1, 1, 0])
  monitor.selectTrack('sameLane')
  expect(monitor.solo.value).toBeNull()
  expect([a.gain.value, same.gain.value, b.gain.value]).toEqual([0, 1, 0])
  monitor.toggleMute(3)
  expect(monitor.trackSolo.value).toBeNull()
  expect(b.gain.value).toBe(0)
  monitor.select(3)
  expect([a.gain.value, b.gain.value]).toEqual([0, 1])
  monitor.select(null)
  expect([a.gain.value, b.gain.value]).toEqual([1, 0])
  monitor.reset()
  expect(b.gain.value).toBe(1)
})

it('keeps the EQ of visible lanes across transport restarts and lane count changes', () => {
  const monitor = createLaneMonitor()
  monitor.setEq(0, 'low', -1)
  monitor.setEq(3, 'high', 2)
  monitor.disconnect()
  expect(monitor.settings(0).low).toBe(0)
  expect(monitor.settings(3).high).toBe(1)
  monitor.reset(2)
  expect(monitor.settings(3).high).toBe(0.5)
  expect(monitor.settings(0).low).toBe(0)
  monitor.setEq(0, 'low', Number.NaN)
  expect(monitor.settings(0).low).toBe(0)
  monitor.reset()
  expect(monitor.settings(0).low).toBe(0.5)
})

it('applies Studio sample mutes to the mix and keeps solo independent', () => {
  const monitor = createLaneMonitor(true)
  monitor.setRoutes(
    new Map([
      ['song:a', 0],
      ['sample:first', 2],
      ['sample:second', 3]
    ])
  )
  monitor.select(2)
  expect(monitor.isLaneAudible(0)).toBe(false)
  expect(monitor.isLaneAudible(2)).toBe(true)
  expect(monitor.isSampleMuted('sample:second')).toBe(false)
  monitor.setSampleMutes([0])
  expect(monitor.isSampleMuted('sample:first')).toBe(true)
  expect(monitor.isLaneAudible(2)).toBe(false)
  monitor.select(null)
  expect(monitor.isLaneAudible(0)).toBe(true)
  expect(monitor.isLaneAudible(3)).toBe(true)
  expect(monitor.isSampleMuted('song:a')).toBe(false)
})

it('rejects high frequencies which would alias to a sung A, while preserving a sung note on the other channel at common audio rates', async () => {
  for (const rate of [44100, 48000]) {
    const samples = Float32Array.from(
      { length: rate },
      (_, i) => 0.5 * Math.sin((2 * Math.PI * 7560 * i) / rate)
    )
    const voice = Float32Array.from(
      samples,
      (_, i) => 0.2 * Math.sin((2 * Math.PI * 440 * i) / rate)
    )
    const converted = await resampleTonalAudio({ samples, right: voice, rate }, () => false)
    const rms = (x: Float32Array) =>
      Math.sqrt(x.slice(100, -100).reduce((a, b) => a + b * b, 0) / (x.length - 200))
    expect(rms(converted.samples)).toBeLessThan(0.00005)
    expect(rms(converted.right!)).toBeCloseTo(0.2 / Math.sqrt(2), 3)
  }
})
