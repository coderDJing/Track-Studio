import { describe, expect, it, vi } from 'vitest'
import { createSongBeatGridMapV2FromClips } from '../../src/shared/songBeatGridMapV2'
import {
  analyzeSongEnergyContentForBenchmark,
  findSongEnergyContent,
  prepareSongEnergyContent,
  projectSongEnergyContentGrid
} from './songEnergyContentCandidate'
import { analyzeSongEnergyWithModel } from '../../src/main/workers/songEnergyModel'

const hz = 16000
const makeGrid = (lead: number) =>
  createSongBeatGridMapV2FromClips(
    [
      { startSec: 0, anchorSec: lead + 0.03125, bpm: 120, downbeatBeatOffset: 1 },
      { startSec: lead + 4, anchorSec: lead + 4.2, bpm: 136, downbeatBeatOffset: 2 }
    ],
    'manual',
    { allowSingleClip: true }
  )!

describe('song energy content boundaries', () => {
  it('retains faint pickup, fade tails and silence between notes, including subnormal samples', () => {
    const x = new Float32Array([0, -0, 1e-44, 0, 0, 0.2, 0, 0, -1e-44, 0])
    const c = prepareSongEnergyContent(x, {})!
    expect(findSongEnergyContent(x)).toEqual({ start: 2, end: 9 })
    expect(c.samples).toEqual(x.subarray(2, 9))
    expect(c.samples.buffer).toBe(x.buffer)
    expect(prepareSongEnergyContent(new Float32Array(8), {})).toBeNull()
    const fade = Float32Array.from({ length: 4000 }, (_, i) => 0.03 * Math.exp(-i / 200))
    expect(prepareSongEnergyContent(fade, {})?.samples).toBe(fade)
  })

  it('keeps an odd-sample cut on the same grid after padding, including negative anchors', () => {
    const n = 513,
      length = hz * 8,
      pad = hz * 2.3
    const original = projectSongEnergyContentGrid(makeGrid(0), length, n, length - 1)
    const padded = projectSongEnergyContentGrid(
      makeGrid(2.3),
      length + pad,
      n + pad,
      length + pad - 1
    )
    expect(padded).toEqual(original)
    expect(original.clips[0].anchorSec).toBeLessThan(0)
    expect(original.clips[1].downbeatBeatOffset).toBe(2)
    expect(() => projectSongEnergyContentGrid(makeGrid(20), length, n, length)).toThrow(
      'full-length beat grid'
    )
  })

  it('moves the energy curve back to file time for fixed and changing tempos', async () => {
    const x = Float32Array.from({ length: hz * 12 }, (_, i) =>
      i < 161 || i >= hz * 12 - 320
        ? 0
        : i > hz * 6 && i < hz * 7
          ? 0
          : (0.01 + 0.2 * Math.max(0, Math.sin(i / 1000))) * Math.cos(i * 0.04)
    )
    const head = hz * 2.3,
      both = new Float32Array(head + x.length + hz * 3)
    both.set(x, head)
    for (const dynamic of [false, true]) {
      const analyze = (pcmData: Float32Array, lead: number) =>
        analyzeSongEnergyContentForBenchmark({
          pcmData,
          sampleRate: hz,
          channels: 1,
          bpm: 120,
          firstBeatMs: 31.25 + lead * 1000,
          ...(dynamic ? { beatGridMapAudio: makeGrid(lead) } : {})
        })
      const a = await analyze(x, 0),
        b = await analyze(both, 2.3)
      expect(a).not.toBeNull()
      expect(b?.analysis).toEqual({
        ...a!.analysis,
        energyCurve: a!.analysis.energyCurve!.map((q) => ({ ...q, timeMs: q.timeMs + 2300 }))
      })
      expect(b?.energyScore).toBe(a?.energyScore)
    }
  })

  it('rejects an inaudible recording before the mel transform', async () => {
    const phase = vi.fn()
    expect(
      await analyzeSongEnergyWithModel({
        pcmData: new Float32Array(hz * 4).fill(1e-7),
        channels: 1,
        sampleRate: hz,
        bpm: 120,
        firstBeatMs: 0,
        onDiagnosticPhase: phase
      })
    ).toBeNull()
    expect(phase).not.toHaveBeenCalledWith('energy:mel-frames')
  })
})
