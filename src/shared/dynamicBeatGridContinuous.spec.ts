// pnpm exec vitest run src/shared/dynamicBeatGridContinuous.spec.ts
import { describe, expect, it } from 'vitest'
import { fitContinuousPulse } from './dynamicBeatGridContinuous'
import { hasUnsupportedBeatGap } from './dynamicBeatGridFrames'
import { measureStereoOnsets, onsetAnchorTimes, ONSET_RATE } from './dynamicBeatGridOnsets'
import { auditDynamicBeatGridRuntime } from './dynamicBeatGridRuntimeAudit'
import { DYNAMIC_BEAT_GRID_POLICY as policy } from './dynamicBeatGridTypes'
import {
  createSongBeatGridMapV2FromClips,
  createSongBeatGridRuntimeV2,
  resolveSongBeatGridV2BeatJumpSec
} from './songBeatGridMapV2'

const points = Array.from({ length: 48 }, (_, ordinal) => ({
  ordinal,
  timeSec: 0.1 + ordinal * 0.5,
  isDownbeat: ordinal % 4 === 2
}))
const phases = [{ startIndex: 0, phase: 2 }]

describe('continuous beat positions', () => {
  it('does not reset time at a bar change and refuses a pulse outside the tempo range', () => {
    const fit = fitContinuousPulse(
      points,
      [...phases, { startIndex: 23, phase: 1 }],
      policy,
      70,
      180,
      24
    )
    if (fit.status !== 'ok') throw Error(fit.reason)
    expect(fit.downbeatPhases).toEqual([2, 1])
    expect(fit.fits.map((f) => f.anchorOrdinal)).toEqual([0, 23])
    for (const segment of fit.fits) expect(segment.bpm).toBeCloseTo(120, 8)
    expect(fitContinuousPulse(points, phases, policy, 130, 180, 24).status).toBe('unresolved')
    expect(fitContinuousPulse([...points, points[47]], phases, policy, 70, 180, 24).status).toBe(
      'unresolved'
    )
  })
  it('keeps a single short interval but does not extend its speed across a silent ending', () => {
    const changed = [...points.slice(0, -1), { ...points[47], timeSec: 23.5 }]
    const result = fitContinuousPulse(changed, phases, policy, 70, 180, 28)
    if (result.status !== 'ok') throw Error(result.reason)
    expect(result.fits.map((f) => Math.round(f.bpm))).toEqual([120, 150, 120])
    expect(result.fits.map((f) => f.anchorOrdinal)).toEqual([0, 46, 47])
    expect(
      fitContinuousPulse(changed, phases, { ...policy, maxClips: 2 }, 70, 180, 28).status
    ).toBe('unresolved')
  })
  it('checks the real positions on both sides of a missing beat and rejects a shifted join', () => {
    const makeMap = (delta: number) =>
      createSongBeatGridMapV2FromClips(
        [
          { startSec: 0, anchorSec: 0.1, bpm: 120, downbeatBeatOffset: 2 },
          { startSec: 2.9, anchorSec: 3.1 + delta, bpm: 150, downbeatBeatOffset: 0 }
        ],
        'analysis'
      )
    const map = makeMap(0)
    const lines = createSongBeatGridRuntimeV2(map, 6)!.lines
    const measured = lines.flatMap((l, ordinal) =>
      ordinal === 5 ? [] : [{ ordinal, timeSec: l.sec, isDownbeat: l.level === 'downbeat' }]
    )
    const audit = (shift: number, continuous: boolean, complete = false, offset = 0) => {
      const result = auditDynamicBeatGridRuntime({
        lines: createSongBeatGridRuntimeV2(makeMap(shift), 6)!.lines,
        points: measured.map((p) => ({
          ...p,
          timeSec: p.timeSec + (p.ordinal === 4 ? offset : p.ordinal === 6 ? -offset : 0)
        })),
        completeReview: complete ? { maxTailBeats: 48 } : undefined,
        policy,
        continuous
      })
      if (result.status !== 'ok') throw Error(result.reason)
      return result.audit.boundaryMismatchCount
    }
    expect(audit(0, false)).toBe(1)
    expect(audit(0, true)).toBe(0)
    expect(audit(0.01, true)).toBe(1)
    expect(audit(0, true, false, 0.032)).toBe(1)
    expect(audit(0, true, true, 0.032)).toBe(0)
    expect(audit(0.01, true, true)).toBe(1)
    const target = resolveSongBeatGridV2BeatJumpSec(map, 6, 2.85, 2)
    expect(target).toBeCloseTo(3.7, 6)
    expect(resolveSongBeatGridV2BeatJumpSec(map, 6, target, -2)).toBeCloseTo(2.85, 6)
  })
  it('requires adjacent supporting peaks and caps long gaps even with weak pulses', () => {
    const lines = points.map((p) => ({ sec: p.timeSec }))
    const weak = points.map((p) => ({ ...p, beat: 1, downbeat: -3, confirmed: false }))
    expect(hasUnsupportedBeatGap([], lines, 0, 11, policy)).toBe(true)
    expect(hasUnsupportedBeatGap(weak.slice(5, 6), lines, 0, 11, policy)).toBe(true)
    expect(hasUnsupportedBeatGap(weak.slice(5, 7), lines, 0, 11, policy)).toBe(false)
    expect(hasUnsupportedBeatGap(weak, lines, 0, 24, policy)).toBe(true)
  })
  it('bounds the correction and ignores silence and isolated impulses', () => {
    const silence = measureStereoOnsets(new Float32Array(44100 * 2), 44100)
    expect(silence).toHaveLength(ONSET_RATE)
    expect(silence.every((v) => v === 0)).toBe(true)
    const onsets = new Float32Array(ONSET_RATE * 24)
    onsets[30] = 10
    expect(onsetAnchorTimes(points, onsets, policy)).toEqual(points.map((p) => p.timeSec))
    for (const p of points) onsets[Math.round(p.timeSec * ONSET_RATE) + 10] = 2
    const adjusted = onsetAnchorTimes(points, onsets, policy)
    for (const [i, t] of adjusted.entries()) {
      expect(t).toBeGreaterThan(points[i].timeSec)
      expect(t - points[i].timeSec).toBeLessThan(policy.p95ResidualMs / 1000)
    }
  })
})
