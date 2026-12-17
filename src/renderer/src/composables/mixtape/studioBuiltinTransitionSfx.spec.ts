import { describe, expect, it } from 'vitest'
import {
  STUDIO_BUILTIN_SFX_PRESETS,
  resolveBuiltinSfxPlacement,
  synthesizeBuiltinTransitionSfx
} from './studioBuiltinTransitionSfx'

function rmsSlice(buf: Float32Array, startRatio: number, endRatio: number): number {
  const s = Math.floor(buf.length * startRatio)
  const e = Math.max(s + 1, Math.floor(buf.length * endRatio))
  let sum = 0
  for (let i = s; i < e; i++) sum += buf[i] * buf[i]
  return Math.sqrt(sum / (e - s))
}

describe('studioBuiltinTransitionSfx', () => {
  it('synthesizes clean stereo audio for all 6 presets with riser climax and impact envelopes', () => {
    for (const preset of STUDIO_BUILTIN_SFX_PRESETS) {
      const rendered = synthesizeBuiltinTransitionSfx({
        presetId: preset.id,
        durationSec: 1.5,
        bpm: 128,
        sampleRate: 24000
      })
      expect(rendered.frames).toBe(36000)
      const [left, right] = rendered.channels
      let peak = 0
      for (let i = 0; i < rendered.frames; i++) {
        expect(Number.isFinite(left[i])).toBe(true)
        expect(Number.isFinite(right[i])).toBe(true)
        peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]))
      }
      expect(peak).toBeGreaterThan(0.75)
      expect(peak).toBeLessThanOrEqual(0.85)

      const headRms = rmsSlice(left, 0.02, 0.25)
      const tailRms = rmsSlice(left, 0.72, 0.96)
      if (preset.anchor === 'climaxEnd') {
        expect(tailRms).toBeGreaterThan(headRms * 1.5)
      } else if (preset.id !== 'dubSiren') {
        expect(headRms).toBeGreaterThan(tailRms * 1.5)
      }
    }
  })

  it('snaps risers to end on transition drop beat and impacts to start on drop beat without lane collision', () => {
    // 120 BPM => 1 bar = 2s, 4 bars = 8s
    const riserPlacement = resolveBuiltinSfxPlacement({
      anchor: 'climaxEnd',
      bars: 4,
      bpm: 120,
      playheadSec: 52,
      activeTransition: { start: 48, end: 64 },
      preferredLane: 0,
      currentLaneCount: 2,
      existingClips: [{ laneIndex: 0, startSec: 54, endSec: 60 }]
    })
    expect(riserPlacement.alignedToTransition).toBe(true)
    expect(riserPlacement.startSec).toBe(56)
    expect(riserPlacement.hitSec).toBe(64)
    expect(riserPlacement.laneIndex).toBe(1) // lane 0 had collision, moved to lane 1

    const impactPlacement = resolveBuiltinSfxPlacement({
      anchor: 'impactStart',
      bars: 2,
      bpm: 120,
      playheadSec: 52,
      activeTransition: { start: 48, end: 64 },
      preferredLane: 0,
      currentLaneCount: 2,
      existingClips: []
    })
    expect(impactPlacement.startSec).toBe(64)
    expect(impactPlacement.durationSec).toBe(4)
    expect(impactPlacement.laneIndex).toBe(0)
  })
})
