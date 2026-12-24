import { describe, expect, it } from 'vitest'
import { dbnBeatsFromLogits } from './dynamicBeatGridDbn'
import {
  analyzeDynamicBeatGridEvidence,
  createDynamicBeatGridWindowPlan
} from './dynamicBeatGridAnalysis'
import { BEAT_THIS_FRAME_RATE as FPS } from './dynamicBeatGridTypes'

// 120 → 150 BPM，前两拍是弱起。第 19 拍缺失，第 35 拍后有一个额外的半拍峰。
const fixture = (meter = 4) => {
  const frames = Array.from({ length: 96 }, (_, i) => (i < 48 ? 5 + i * 25 : 1205 + (i - 48) * 20))
  const beat = new Float64Array(44 * FPS).fill(-10)
  const downbeat = new Float64Array(beat.length).fill(-10)
  for (const [i, frame] of frames.entries()) {
    beat[frame] = 10
    if (i % meter === 2) downbeat[frame] = 8
  }
  beat[frames[19]] = -10
  beat[frames[35] + 12] = 3
  return { frames, beat, downbeat }
}

const input = (meter = 4) => {
  const { beat, downbeat } = fixture(meter)
  const durationAudioSec = beat.length / FPS
  const windows = createDynamicBeatGridWindowPlan(durationAudioSec).map((plan) => {
    const frameLogits = new Uint8Array(plan.durationSec * FPS * 2)
    const beatsAudioSec: number[] = []
    const downbeatsAudioSec: number[] = []
    for (let j = 0; j < frameLogits.length / 2; j++) {
      const i = plan.startAudioSec * FPS + j
      frameLogits[2 * j] = 128 + 8 * beat[i]
      frameLogits[2 * j + 1] = 128 + 8 * downbeat[i]
      if (beat[i] > 0) beatsAudioSec.push(i / FPS)
      if (downbeat[i] > 0) downbeatsAudioSec.push(i / FPS)
    }
    return {
      windowId: plan.windowId,
      startAudioSec: plan.startAudioSec,
      analyzedDurationSec: plan.durationSec,
      status: 'ok' as const,
      frameLogits,
      beatsAudioSec,
      downbeatsAudioSec
    }
  })
  return { durationAudioSec, windows, tracker: 'dbn' as const }
}

describe('Beat This DBN', () => {
  it.each([3, 4])('matches the upstream path across a tempo change in %i/4', (meter) => {
    const { beat, downbeat, frames } = fixture(meter)
    // audiorective f7f160c7, including the predicted frame before the absent peak.
    const expected = frames.map((frame, i) => (i === 19 ? 9.58 : frame / FPS))
    expect(dbnBeatsFromLogits(beat, downbeat)).toEqual({
      beatsPerBar: meter,
      beats: expected,
      downbeats: expected.filter((_, i) => i % meter === 2)
    })
  })

  it('returns no path for silence and rejects misaligned channels', () => {
    const silent = new Float64Array(200).fill(-12)
    expect(dbnBeatsFromLogits(silent, silent)).toEqual({ beatsPerBar: 0, beats: [], downbeats: [] })
    expect(() => dbnBeatsFromLogits(silent, silent.subarray(1))).toThrow(RangeError)
  })

  it('fits real peaks once across overlapping windows and counts the inferred beat separately', () => {
    const data = input()
    const result = analyzeDynamicBeatGridEvidence(data)
    if (result.status !== 'dynamic') throw new Error(JSON.stringify(result))
    expect(result.beatGridMap.clips.map((c) => c.bpm)).toEqual([120, 150])
    expect(result.beatGridMap.clips[0].downbeatBeatOffset).toBe(2)
    expect(result.metrics).toMatchObject({
      runtimeMatchedBeatCount: 95,
      inferredMissingBeatCount: 1,
      extraBeatCount: 1,
      runtimeDownbeatMismatchCount: 0,
      runtimeBoundaryMismatchCount: 0
    })
    expect(
      analyzeDynamicBeatGridEvidence({ ...data, windows: [...data.windows].reverse() })
    ).toEqual(result)
  })

  it('never converts a three-beat bar into a four-beat grid', () => {
    expect(analyzeDynamicBeatGridEvidence(input(3))).toEqual({
      status: 'unresolved',
      reason: 'dbn-meter:3'
    })
  })

  it('still requires complete frame evidence, window coverage and the requested BPM range', () => {
    const data = input()
    expect(analyzeDynamicBeatGridEvidence({ ...data, maxBpm: 130 }).status).toBe('unresolved')
    expect(
      analyzeDynamicBeatGridEvidence({ ...data, windows: data.windows.slice(0, 1) })
    ).toMatchObject({
      status: 'unresolved',
      reason: expect.stringMatching(/^insufficient-scanned/)
    })
    data.windows[0].frameLogits = new Uint8Array(3)
    expect(analyzeDynamicBeatGridEvidence(data).status).toBe('unresolved')
  })
})
