import { StudioChannelDynamics, StudioDynamics } from './mixtapeStudioDynamics'
import { normalizeCompressor } from './mixtapeStudioMaster'
import { describe, expect, it } from 'vitest'
import { MixtapeStudioLimiter, STUDIO_LIMITER_CEILING_DB } from './mixtapeStudioLimiter'
import {
  matchStudioMasterPreset,
  normalizeStudioMaster,
  STUDIO_MASTER_PRESETS,
  STUDIO_TARGET_LUFS_CHOICES,
  studioLoudnessGain,
  studioMasterPresetIds
} from './mixtapeStudioMaster'

describe('Studio master', () => {
  it('stores only validated master inserts, with no executable path from a project', () => {
    const fx = {
      id: 'insert',
      name: 'Gain',
      uid: 'a'.repeat(32),
      mix: 0.7,
      bypass: false,
      lanes: [
        {
          id: 4,
          points: [
            [0, 0.1],
            [1, 0.9]
          ]
        }
      ]
    }
    expect(normalizeStudioMaster({ vst: [{ ...fx, file: 'ignored.vst3' }] }).vst).toEqual([fx])
    expect(normalizeStudioMaster({ vst: [fx, fx] }).vst).toBeUndefined()
    expect(normalizeStudioMaster({ vst: [] }).vst).toBeUndefined()
  })
  it('keeps independent project slots and removes neutral or malformed channel settings', () => {
    expect(
      normalizeStudioMaster({
        tracks: {
          slotA: { gain: -20, balance: 101, compression: Infinity },
          slotB: { gain: 5, balance: -34, compression: 88 },
          slotC: { gain: 0 },
          constructor: { gain: 4 },
          slotD: null
        }
      }).tracks
    ).toEqual({
      slotA: { gain: -12, balance: 100, compression: 0 },
      slotB: { gain: 5, balance: -34, compression: 88 }
    })
    expect(
      normalizeStudioMaster({ tracks: { slotA: { gain: 0, balance: 0, compression: 0 } } }).tracks
    ).toBeUndefined()
  })
  it('keeps dry samples exact and smooths a live gain and balance change', () => {
    const channel = new StudioChannelDynamics(48000, { gain: 0, balance: 0, compression: 0 })
    channel.process(0.5, -0.25)
    expect(channel.left).toBe(0.5)
    expect(channel.right).toBe(-0.25)
    channel.set({ gain: -6, balance: 100, compression: 0 })
    channel.process(0.5, -0.25)
    expect(channel.left).toBeGreaterThan(0.49)
    for (let i = 0; i < 6000; i++) channel.process(0.5, -0.25)
    expect(channel.left).toBeCloseTo(0, 8)
    expect(channel.right).toBeCloseTo(-0.25 * 10 ** (-6 / 20), 7)
  })
  it('links compressor reduction for both sides before applying stereo balance', () => {
    const channel = new StudioChannelDynamics(48000, { gain: 0, balance: -50, compression: 100 })
    for (let i = 0; i < 10000; i++) channel.process(1, 0.5)
    expect(channel.reduction).toBeCloseTo((34 * 5) / 6)
    expect(channel.right / channel.left).toBeCloseTo(0.25, 6)
  })
  it('links channels, settles at the configured ratio and releases without changing stereo balance', () => {
    const compressor = normalizeCompressor({
      enabled: true,
      threshold: -24,
      ratio: 4,
      attack: 1,
      release: 20
    })
    const processor = new StudioDynamics(48000, { limiter: false, compressor })
    expect(processor.latency).toBe(0)
    for (let i = 0; i < 4800; i++) processor.process(1, -0.25)
    expect(processor.reduction).toBeCloseTo(18)
    expect(processor.left).toBeCloseTo(10 ** (-18 / 20), 5)
    expect(processor.right / processor.left).toBeCloseTo(-0.25, 6)
    for (let i = 0; i < 12000; i++) processor.process(0.001, 0.001)
    expect(processor.reduction).toBeLessThan(0.001)
  })
  it('limits after make-up, respects the chosen ceiling and keeps state across blocks', () => {
    const controls = {
      limiter: true,
      limitGain: 12,
      ceiling: -6,
      compressor: normalizeCompressor({ enabled: true, makeup: 4 })
    }
    const whole = new StudioDynamics(44100, controls)
    const parts = new StudioDynamics(44100, controls)
    const a = Float32Array.from({ length: 4096 }, (_, i) => Math.sin(i * 0.123))
    const b = a.slice()
    whole.processInterleaved(a)
    parts.processInterleaved(b.subarray(0, 302))
    parts.processInterleaved(b.subarray(302))
    expect(a).toEqual(b)
    expect(Math.max(...a)).toBeLessThanOrEqual(10 ** (-6 / 20) + 1e-6)
    expect(Math.max(...a)).toBeGreaterThan(0.4)
  })
  it('normalizes invalid controls without enabling a legacy project compressor', () => {
    expect(
      normalizeStudioMaster({
        compressor: { enabled: 'yes', attack: -10, release: Infinity, ratio: 200 },
        ceiling: 4,
        limitGain: -25
      })
    ).toMatchObject({
      compressor: { enabled: false, attack: 1, release: 160, ratio: 12 },
      ceiling: 0,
      limitGain: -12
    })
  })
  it('targets configurable LUFS tiers within the trim range and leaves silence at unity', () => {
    expect(normalizeStudioMaster(null)).toEqual({ autoGain: true, limiter: true })
    expect(normalizeStudioMaster({ autoGain: false })).toEqual({ autoGain: false, limiter: true })
    expect(normalizeStudioMaster({ targetLufs: -14 }).targetLufs).toBe(-14)
    expect(normalizeStudioMaster({ targetLufs: -40 }).targetLufs).toBe(-24)
    expect(normalizeStudioMaster({ targetLufs: 0 }).targetLufs).toBe(-5)
    expect(STUDIO_TARGET_LUFS_CHOICES).toEqual([-7.5, -10.5, -14, -16])
    expect(studioLoudnessGain(-7.5)).toBeCloseTo(1)
    expect(studioLoudnessGain(-14, -14)).toBeCloseTo(1)
    expect(studioLoudnessGain(-10, -16)).toBeCloseTo(10 ** (-6 / 20))
    expect(studioLoudnessGain(-17.5)).toBeCloseTo(10 ** 0.5)
    expect(studioLoudnessGain(-40)).toBeCloseTo(10 ** 0.6)
    expect(studioLoudnessGain(5)).toBeCloseTo(10 ** -0.6)
    expect(studioLoudnessGain(null)).toBe(1)
  })

  it('preserves a quiet signal and accounts for lookahead latency', () => {
    const limiter = new MixtapeStudioLimiter(48000)
    const audio = new Float32Array((limiter.latency + 128) * 2)
    audio[0] = 0.5
    audio[1] = -0.5
    limiter.processInterleaved(audio)
    expect(audio.subarray(0, limiter.latency * 2).every((sample) => sample === 0)).toBe(true)
    expect(audio[limiter.latency * 2]).toBe(0.5)
    expect(audio[limiter.latency * 2 + 1]).toBe(-0.5)
  })

  it('reduces an intersample peak even when both adjacent samples are below the ceiling', () => {
    const limiter = new MixtapeStudioLimiter(48000)
    const input = Float32Array.from({ length: (limiter.latency + 240) * 2 }, (_, i) =>
      i === 206 || i === 208 ? 0.95 : 0
    )
    limiter.processInterleaved(input)
    const a = input[(103 + limiter.latency) * 2]
    const b = input[(104 + limiter.latency) * 2]
    const cubicMidpoint = (a + b) * (9 / 16)
    expect(a).toBeLessThan(0.95)
    expect(cubicMidpoint).toBeLessThan(10 ** (STUDIO_LIMITER_CEILING_DB / 20))
  })

  it('provides valid mastering presets and matches active preset cleanly', () => {
    for (const id of studioMasterPresetIds) {
      const normalized = normalizeStudioMaster(STUDIO_MASTER_PRESETS[id])
      expect(matchStudioMasterPreset(normalized)).toBe(id)
    }
    expect(matchStudioMasterPreset(normalizeStudioMaster(null))).toBe('flat')
    expect(
      matchStudioMasterPreset(
        normalizeStudioMaster({
          ...STUDIO_MASTER_PRESETS.club,
          limitGain: 6
        })
      )
    ).toBeNull()
    expect(
      matchStudioMasterPreset(
        normalizeStudioMaster({
          ...STUDIO_MASTER_PRESETS.club,
          targetLufs: -14
        })
      )
    ).toBeNull()
  })
})
