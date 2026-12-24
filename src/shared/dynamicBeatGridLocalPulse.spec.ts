import { describe, expect, it } from 'vitest'
import {
  analyzeDynamicBeatGridEvidence,
  createDynamicBeatGridWindowPlan
} from './dynamicBeatGridAnalysis'
import {
  BEAT_THIS_FRAME_RATE as FPS,
  DYNAMIC_BEAT_GRID_POLICY as policy,
  type DynamicBeatWindowEvidence
} from './dynamicBeatGridTypes'
import { createSongBeatGridRuntimeV2 } from './songBeatGridMapV2'
import { localPulseFromLogits } from './dynamicBeatGridLocalPulse'
import { hasLocalPulseConflict } from './dynamicBeatGridFrames'

const makeInput = (steps: number[], meter = 4, absent = new Set<number>()) => {
  const frames: number[] = []
  let frame = 5
  for (const step of steps) {
    frames.push(Math.round(frame))
    frame += step
  }
  const values = new Float64Array(Math.round(frame)).fill(-10)
  frames.forEach((frame, i) => {
    if (!absent.has(i)) values[frame] = 8
  })
  const durationAudioSec = values.length / FPS
  const windows: DynamicBeatWindowEvidence[] = createDynamicBeatGridWindowPlan(
    durationAudioSec
  ).map((plan) => {
    const start = Math.round(plan.startAudioSec * FPS)
    const count = Math.round(plan.durationSec * FPS)
    const frameLogits = new Uint8Array(2 * count).fill(48)
    const beatsAudioSec: number[] = []
    const downbeatsAudioSec: number[] = []
    frames.forEach((f, i) => {
      if (f < start || f >= start + count || absent.has(i)) return
      frameLogits[2 * (f - start)] = 192
      beatsAudioSec.push(f / FPS)
      if (meter && i % meter === 2) {
        frameLogits[2 * (f - start) + 1] = 192
        downbeatsAudioSec.push(f / FPS)
      }
    })
    return {
      windowId: plan.windowId,
      startAudioSec: plan.startAudioSec,
      analyzedDurationSec: plan.durationSec,
      status: 'ok' as const,
      beatsAudioSec,
      downbeatsAudioSec,
      frameLogits
    }
  })
  return { values, frames, input: { windows, durationAudioSec, tracker: 'plp' as const } }
}

const plateau = (length: number, step: number) => Array<number>(length).fill(step)

const disputedBars = (alternateStrength: number) => {
  const { input, frames } = makeInput(plateau(160, 25))
  for (const window of input.windows) {
    const logits = window.frameLogits!
    const start = Math.round(window.startAudioSec * FPS)
    window.downbeatsAudioSec = []
    for (const [i, frame] of frames.entries()) {
      const offset = (frame - start) * 2 + 1
      if (offset < 0 || offset >= logits.length) continue
      const alternate = Math.floor(i / 4) % 4 === 0
      const downbeat = i % 4 === (alternate ? 1 : 2)
      if (downbeat) window.downbeatsAudioSec.push(frame / FPS)
      logits[offset] = downbeat ? 128 + 8 * (alternate ? alternateStrength : 3) : 48
    }
  }
  return { ...input, tracker: 'continuous' as const }
}

describe('dynamic grid local pulse tracking', () => {
  it('keeps real beat positions, chooses the strongest accumulated bar evidence and flags review', () => {
    // 十个小节各有 12 分，超过另外三十个小节的 90 分。
    const input = disputedBars(12)
    const result = analyzeDynamicBeatGridEvidence(input)
    if (result.status !== 'fixed') throw Error(JSON.stringify(result))
    expect(result.quality).toMatchObject({ status: 'unsure', reason: 'downbeat' })
    expect(result.metrics.downbeatConflictCount).toBe(30)
    expect(result.metrics.runtimeDownbeatMismatchCount).toBe(60)
    expect(result.metrics.runtimeMatchedBeatCount).toBe(160)
    const runtime = createSongBeatGridRuntimeV2(result.beatGridMap, input.durationAudioSec)
    expect(runtime?.lines.map((l) => l.sec)).toEqual(
      Array.from({ length: 160 }, (_, i) => 0.1 + i / 2)
    )
    expect(runtime?.lines.filter((l) => l.level === 'downbeat').map((l) => l.sec)).toEqual(
      Array.from({ length: 40 }, (_, i) => 0.6 + i * 2)
    )
    expect(
      analyzeDynamicBeatGridEvidence({ ...input, windows: [...input.windows].reverse() })
    ).toEqual(result)
  })

  it('does not invent a bar position on a tie, in silence or without downbeats', () => {
    expect(analyzeDynamicBeatGridEvidence(disputedBars(9)).status).toBe('unresolved')
    const { input } = makeInput(plateau(160, 25), 0)
    const run = () => analyzeDynamicBeatGridEvidence({ ...input, tracker: 'continuous' })
    expect(run().status).toBe('unresolved')
    for (const w of input.windows) w.frameLogits!.fill(48)
    expect(run().status).toBe('unresolved')
  })

  it('respects two sustained bar positions separated by a pickup with missing beats', () => {
    const { input, frames } = makeInput(plateau(160, 25), 4, new Set([79, 80]))
    for (const window of input.windows) {
      const start = Math.round(window.startAudioSec * FPS)
      const logits = window.frameLogits!
      window.downbeatsAudioSec = window.downbeatsAudioSec.filter((t) => t < frames[80] / FPS)
      for (let i = 81; i < frames.length; i++) {
        const offset = (frames[i] - start) * 2 + 1
        if (offset < 0 || offset >= logits.length) continue
        logits[offset] = i % 4 === 1 ? 192 : 48
        if (i % 4 === 1) window.downbeatsAudioSec.push(frames[i] / FPS)
      }
    }
    const result = analyzeDynamicBeatGridEvidence({ ...input, tracker: 'continuous' })
    if (result.status !== 'dynamic') throw Error(JSON.stringify(result))
    expect(result.quality?.reason).toBe('downbeat')
    const runtime = createSongBeatGridRuntimeV2(result.beatGridMap, input.durationAudioSec)
    expect(runtime?.lines.map((l) => l.sec)).toEqual(frames.map((f) => f / FPS))
    expect(runtime?.lines.map((l) => l.level === 'downbeat')).toEqual(
      frames.map((_, i) => i % 4 === (i < 81 ? 2 : 1))
    )
    expect(result.metrics.runtimeBoundaryMismatchCount).toBe(0)
  })

  it('keeps a short gap supported on both sides for review and refuses long missing sections', () => {
    const withGap = (count: number) => {
      const absent = new Set(Array.from({ length: count }, (_, i) => 100 + i))
      const { input } = makeInput(plateau(320, 25), 4, absent)
      return analyzeDynamicBeatGridEvidence({ ...input, tracker: 'continuous' })
    }
    expect(withGap(10)).toMatchObject({
      status: 'fixed',
      quality: { status: 'unsure', reason: 'pulse' },
      metrics: { inferredMissingBeatCount: 10, runtimeMatchedBeatCount: 310 }
    })
    expect(withGap(2 * policy.maxInferredGapBeats)).toMatchObject({ status: 'unresolved' })
  })

  it('retains a tracked break only when the original audio supports the pulse', () => {
    const absent = new Set(Array.from({ length: 24 }, (_, i) => i + 100))
    const { input, frames } = makeInput(plateau(320, 25), 4, absent)
    const run = () => analyzeDynamicBeatGridEvidence({ ...input, tracker: 'complete' })
    for (const w of input.windows) {
      for (const index of absent) {
        const localFrame = frames[index] - Math.round(w.startAudioSec * FPS)
        if (localFrame >= 0 && 2 * localFrame < w.frameLogits!.length)
          w.frameLogits![2 * localFrame] = 136
      }
    }
    expect(run().status).toBe('unresolved')
    for (const w of input.windows)
      w.onsetStrength = new Float32Array(Math.round(w.analyzedDurationSec * 200))
    expect(run().status).toBe('unresolved')
    for (const w of input.windows) {
      const onsets = w.onsetStrength!
      for (const frame of frames) {
        const i = Math.round((frame / FPS - w.startAudioSec) * 200)
        if (i >= 0 && i < onsets.length) onsets[i] = 1
      }
    }
    expect(analyzeDynamicBeatGridEvidence({ ...input, tracker: 'continuous' }).status).toBe(
      'unresolved'
    )
    expect(run()).toMatchObject({
      status: 'fixed',
      quality: { reason: 'pulse' },
      metrics: {
        runtimeLineCount: 320,
        runtimeMatchedBeatCount: 296,
        inferredMissingBeatCount: 24
      }
    })
    expect(
      analyzeDynamicBeatGridEvidence({ ...input, tracker: 'complete', maxBpm: 100 }).status
    ).toBe('unresolved')
  })

  it('extends only a bounded outro while keeping head and tail extrapolation counts', () => {
    const withEdge = (count: number, head = false) => {
      const absent = new Set(Array.from({ length: count }, (_, i) => (head ? i : 319 - i)))
      const { input } = makeInput(plateau(320, 25), 4, absent)
      for (const w of input.windows)
        w.onsetStrength = new Float32Array(Math.round(w.analyzedDurationSec * 200))
      return analyzeDynamicBeatGridEvidence({ ...input, tracker: 'complete' })
    }
    expect(withEdge(39)).toMatchObject({
      status: 'fixed',
      quality: { status: 'unsure', reason: 'pulse' },
      metrics: { runtimeTailExtrapolatedLineCount: 39 }
    })
    expect(withEdge(39, true).status).toBe('unresolved')
    expect(withEdge(49).status).toBe('unresolved')
  })

  it('keeps a short change on the global four-beat phase after a missing beat', () => {
    const { input, frames } = makeInput(
      [...plateau(65, 25), ...plateau(7, 22), ...plateau(80, 25)],
      4,
      new Set([64])
    )
    const frameCache = {}
    const run = (data: typeof input) =>
      analyzeDynamicBeatGridEvidence({
        ...data,
        tracker: 'continuous',
        frameCache
      })
    const result = run(input)
    if (result.status !== 'dynamic') throw new Error(JSON.stringify(result))
    const runtime = createSongBeatGridRuntimeV2(result.beatGridMap, input.durationAudioSec)
    expect(runtime?.lines.map((l) => l.sec)).toEqual(frames.map((f) => f / FPS))
    expect(runtime?.lines.map((l) => l.level === 'downbeat')).toEqual(
      frames.map((_, i) => i % 4 === 2)
    )
    expect(result.metrics).toMatchObject({
      clipCount: 3,
      inferredMissingBeatCount: 1,
      runtimeBoundaryMismatchCount: 0,
      runtimeDownbeatMismatchCount: 0
    })
    expect(run({ ...input, windows: [...input.windows].reverse() })).toEqual(result)
    const different = makeInput(plateau(152, 25), 3)
    expect(run(different.input)).toMatchObject({ status: 'unresolved', reason: 'dbn-meter:3' })
  })

  it('recognizes a local tempo change and return without resetting the pickup', () => {
    const { input, frames } = makeInput([
      ...plateau(80, 25),
      ...plateau(80, 20),
      ...plateau(80, 25)
    ])
    const result = analyzeDynamicBeatGridEvidence(input)
    if (result.status !== 'dynamic') throw new Error(JSON.stringify(result))
    expect(result.beatGridMap.clips.map((c) => c.bpm)).toEqual([120, 150, 120])
    const runtime = createSongBeatGridRuntimeV2(result.beatGridMap, input.durationAudioSec)
    expect(runtime?.lines.map((l) => l.sec)).toEqual(frames.map((f) => f / FPS))
    expect(runtime?.lines.map((l) => l.level === 'downbeat')).toEqual(
      frames.map((_, i) => i % 4 === 2)
    )
    expect(result.metrics.runtimeLineCount).toBe(240)
    expect(result.metrics.runtimeBoundaryMismatchCount).toBe(0)
    expect(result.metrics.runtimeDownbeatMismatchCount).toBe(0)
    expect(
      analyzeDynamicBeatGridEvidence({ ...input, windows: [...input.windows].reverse() })
    ).toEqual(result)
    expect(analyzeDynamicBeatGridEvidence({ ...input, maxBpm: 130 }).status).toBe('unresolved')
  })

  it('follows individual beats inside a gradual change, independently of the grid fit', () => {
    const ramp = Array.from({ length: 32 }, (_, i) => 3000 / (120 + (30 * i) / 32))
    const { values, frames } = makeInput([...plateau(64, 25), ...ramp, ...plateau(64, 20)])
    const times = localPulseFromLogits(values, 70, 180)
    const matched = frames
      .slice(64, 96)
      .filter((f) => times.some((t) => Math.abs(t * FPS - f) <= 2.00001))
    expect(matched.length).toBeGreaterThanOrEqual(30)
    expect(times.every((t, i) => i === 0 || t > times[i - 1])).toBe(true)
  })

  it('limits the distance between real observations inside a long track', () => {
    const absent = new Set(Array.from({ length: policy.maxInferredGapBeats }, (_, i) => 100 + i))
    const missing = makeInput(plateau(400, 25), 4, absent)
    expect(analyzeDynamicBeatGridEvidence(missing.input)).toMatchObject({
      status: 'unresolved',
      reason: 'plp-unobserved-gap'
    })
    absent.delete(100)
    const supported = makeInput(plateau(400, 25), 4, absent)
    expect(analyzeDynamicBeatGridEvidence(supported.input).status).toBe('fixed')
  })

  it('never promotes missing bar evidence, a conflicting meter or silence', () => {
    expect(localPulseFromLogits(new Float64Array(2000).fill(-16), 70, 180)).toEqual([])
    for (const meter of [0, 3]) {
      const { input } = makeInput(plateau(120, 25), meter)
      expect(analyzeDynamicBeatGridEvidence(input).status).toBe('unresolved')
    }
    const { input } = makeInput(plateau(120, 25))
    delete input.windows[0].frameLogits
    expect(analyzeDynamicBeatGridEvidence(input).status).toBe('unresolved')
  })

  it('rejects a short competing section even if the rest of the song is aligned', () => {
    const lines = Array.from({ length: 1000 }, (_, i) => ({ sec: i / 2 }))
    const peaks = lines.map(({ sec }, i) => ({
      timeSec: sec + (i >= 400 && i < 415 ? 0.12 : 0),
      beat: 6,
      downbeat: -3,
      confirmed: true
    }))
    expect(hasLocalPulseConflict(peaks, lines, policy)).toBe(true)
    expect(hasLocalPulseConflict(peaks, lines, policy, 'review')).toBe(true)
    const isolated = peaks.map((p, i) =>
      i === 400 || i === 411 ? p : { ...p, timeSec: lines[i].sec }
    )
    expect(hasLocalPulseConflict(isolated, lines, policy)).toBe(true)
    expect(hasLocalPulseConflict(isolated, lines, policy, 'review')).toBe(false)
    expect(hasLocalPulseConflict(peaks.slice(415), lines, policy)).toBe(false)
  })
})
