import { describe, expect, it } from 'vitest'
import {
  analyzeDynamicBeatGridEvidence,
  createDynamicBeatGridWindowPlan
} from './dynamicBeatGridAnalysis'
import { createSongBeatGridRuntimeV2 } from './songBeatGridMapV2'
import { type DynamicBeatWindowEvidence, BEAT_THIS_FRAME_RATE as FPS } from './dynamicBeatGridTypes'

const durationAudioSec = 180
const fixture = (strength: (ordinal: number) => number, period = 0.5) => {
  const windows: DynamicBeatWindowEvidence[] = createDynamicBeatGridWindowPlan(
    durationAudioSec
  ).map((plan) => {
    const beatsAudioSec: number[] = []
    const downbeatsAudioSec: number[] = []
    const frames = new Uint8Array(plan.durationSec * FPS * 2).fill(16)
    for (let ordinal = 0; ordinal * period < durationAudioSec; ordinal++) {
      const t = Number((0.12 + ordinal * period).toFixed(6))
      const i = Math.round((t - plan.startAudioSec) * FPS)
      if (i < 0 || i >= frames.length / 2) continue
      beatsAudioSec.push(t)
      // 离散标记始终是第一拍与第三拍平票。改变原始曲线，验证决策来自逐帧数据。
      if (ordinal % 2 === 0) downbeatsAudioSec.push(t)
      frames[2 * i] = 208
      frames[2 * i + 1] = 128 + 8 * strength(ordinal)
    }
    return {
      windowId: plan.windowId,
      startAudioSec: plan.startAudioSec,
      analyzedDurationSec: plan.durationSec,
      status: 'ok',
      beatsAudioSec,
      downbeatsAudioSec,
      frameLogits: frames
    }
  })
  return { durationAudioSec, windows }
}

describe('Dynamic beat and downbeat frame evidence', () => {
  it('uses relative strength even when the discrete peaks tie and windows arrive out of order', () => {
    const input = fixture((i) => (i % 4 === 2 ? 7 : i % 4 === 0 ? 1 : -4))
    const unchanged = structuredClone(input)
    expect(analyzeDynamicBeatGridEvidence({ ...input, tracker: 'peaks' }).status).toBe('unresolved')
    const result = analyzeDynamicBeatGridEvidence(input)
    expect(result.status).toBe('fixed')
    if (result.status !== 'fixed') throw new Error('expected fixed grid')
    expect(result.beatGridMap.clips[0].downbeatBeatOffset).toBe(2)
    expect(result.metrics.runtimeMatchedBeatCount).toBe(360)
    expect(result.metrics.runtimeDownbeatMismatchCount).toBe(0)
    expect(
      analyzeDynamicBeatGridEvidence({ ...input, windows: [...input.windows].reverse() })
    ).toEqual(result)
    expect(input).toEqual(unchanged)
  })

  it('represents a sustained first-beat change with continuous beat times and the same speed', () => {
    const input = fixture((i) => (i % 4 === (i < 160 ? 0 : 2) ? 8 : i % 2 === 0 ? 1 : -4))
    const result = analyzeDynamicBeatGridEvidence(input)
    if (result.status !== 'dynamic') throw new Error('expected two phases')
    expect(result.beatGridMap.clips.map((c) => c.bpm)).toEqual([120, 120])
    expect(result.beatGridMap.clips.map((c) => c.downbeatBeatOffset)).toEqual([0, 2])
    const runtime = createSongBeatGridRuntimeV2(result.beatGridMap, durationAudioSec)
    expect(runtime?.lines.length).toBe(360)
    runtime?.lines.forEach((line, i) => {
      expect(line.sec).toBeCloseTo(0.12 + i * 0.5, 5)
      expect(line.level === 'downbeat').toBe(i % 4 === (i < 160 ? 0 : 2))
    })
  })

  it('leaves equal frame strengths and absent evidence unresolved', () => {
    const input = fixture((i) => (i % 2 === 0 ? 5 : -4))
    expect(analyzeDynamicBeatGridEvidence(input).status).toBe('unresolved')
    const partial = fixture((i) => (i % 4 === 0 ? 8 : -4))
    delete partial.windows[1].frameLogits
    expect(analyzeDynamicBeatGridEvidence(partial).status).toBe('unresolved')
    partial.windows[1].frameLogits = new Uint8Array(7)
    expect(analyzeDynamicBeatGridEvidence(partial).status).toBe('unresolved')
  })

  it('does not turn a one-bar accent into a phase change', () => {
    const result = analyzeDynamicBeatGridEvidence(
      fixture((i) => (i % 4 === (i >= 80 && i < 84 ? 2 : 0) ? 7 : -3))
    )
    expect(result.status).toBe('fixed')
    if (result.status === 'fixed') expect(result.metrics.runtimeDownbeatMismatchCount).toBe(2)
  })

  it('respects a selected BPM range outside the default preset', () => {
    const input = fixture((i) => (i % 4 === 0 ? 7 : -4), 0.3)
    const result = analyzeDynamicBeatGridEvidence({ ...input, minBpm: 128, maxBpm: 255 })
    expect(result.status).toBe('fixed')
    if (result.status === 'fixed') expect(result.beatGridMap.clips[0].bpm).toBeCloseTo(200)
    expect(analyzeDynamicBeatGridEvidence({ ...input, minBpm: 70, maxBpm: 120 }).status).toBe(
      'unresolved'
    )
  })

  it('keeps a competing pulse if strong peaks move together for several bars', () => {
    const input = fixture((i) => (i % 4 === 0 ? 7 : -4))
    for (const w of input.windows) {
      const f = w.frameLogits!
      for (let i = 0; i + 10 < f.length / 2; i++) {
        const t = w.startAudioSec + i / FPS
        if (t < 60 || t >= 68 || f[i * 2] < 128) continue
        f.copyWithin((i + 10) * 2, i * 2, i * 2 + 2)
        f.fill(16, i * 2, i * 2 + 2)
        i += 10
      }
    }
    expect(analyzeDynamicBeatGridEvidence(input).status).toBe('unresolved')
  })
})
