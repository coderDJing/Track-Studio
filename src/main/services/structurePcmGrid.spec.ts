// pnpm exec vitest run src/main/services/structurePcmGrid.spec.ts
import { describe, expect, it, vi } from 'vitest'
import { createSongBeatGridMapV2FromFixedGrid } from '../../shared/songBeatGridMapV2'
import { analysisPcmBeats, measureMp3Origin, usesAnalysisPcm } from './structurePcmGrid'

function reference(rate: number, lag: number, intro = 0) {
  const frames = 5 * rate
  const samples = new Int16Array(frames * 2)
  const native = new Float32Array(frames * 2)
  let seed = 349
  for (let i = intro * rate; i < frames; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const value = (seed >>> 17) - 16384
    native[2 * i + 1] = value / 32768
    if (i + lag >= 0 && i + lag < frames) samples[2 * (i + lag) + 1] = value
  }
  const decode = vi.fn((_file: string, from?: number | null) => {
    const start = from ?? 0
    const slice = native.slice(start * rate * 2)
    return {
      pcmData: Buffer.from(slice.buffer),
      sampleRate: rate,
      channels: 2,
      actualStartSec: start,
      totalFrames: slice.length / 2
    }
  })
  return { audio: { rate, samples }, decode }
}

function fixed(firstBeatMs: number) {
  const grid = createSongBeatGridMapV2FromFixedGrid({
    bpm: 120,
    firstBeatMs,
    downbeatBeatOffset: 0,
    source: 'analysis'
  })
  if (!grid) throw Error('Invalid fixture')
  return grid
}

describe('local grid and USB structure PCM', () => {
  it.each([
    [44100, 1105, 25.057],
    [48000, 1105, 23.021],
    [44100, 2257, 25.057],
    [48000, 0, 23.021],
    [44100, -80, 0]
  ])('aligns %i Hz with a measured shift of %i frames and offset %f', (rate, lag, offset) => {
    const { audio, decode } = reference(rate, lag)
    const result = analysisPcmBeats('x.MP3', fixed(100 + offset), offset, audio, decode)
    expect(result.playbackOffsetSec).toBeCloseTo(offset / 1000 - lag / rate, 12)
    expect(result.beats).toHaveLength(10)
    for (const [i, beat] of result.beats.entries()) {
      expect(beat.position).toBe(1 + (i % 4))
      expect(beat.timeMicros).toBe(
        Math.floor(((rate / 10 + (i * rate) / 2 + lag) * 1000000) / rate)
      )
    }
  })

  it('keeps the beat that would lie just before frame zero on the native clock', () => {
    const { audio, decode } = reference(44100, 1105)
    const { beats } = analysisPcmBeats('a.mp3', fixed(24.057), 25.057, audio, decode)
    expect(beats[0]).toMatchObject({ timeMicros: 24058, position: 1 })
    expect(beats[1].position).toBe(2)
  })

  it('supports a long silent intro and a nonzero decode window start', () => {
    const { audio, decode } = reference(44100, 1105, 4)
    expect(measureMp3Origin('a.mp3', audio, 0, decode)).toBe(1105)
    expect(decode.mock.calls[0][1]).toBeGreaterThan(0)
  })

  it('does not move external grids, apply an MP3 shift to lossless tracks or guess on silence', () => {
    const { audio, decode } = reference(44100, 0)
    const grid = fixed(100)
    expect(usesAnalysisPcm('a.mp3', { ...grid, source: 'rekordbox' })).toBe(false)
    expect(usesAnalysisPcm('a.mp3', null)).toBe(false)
    expect(usesAnalysisPcm('a.aac', grid)).toBe(false)
    for (const ext of ['wav', 'flac']) {
      expect(analysisPcmBeats('a.' + ext, grid, 0, audio, decode).beats[0].timeMicros).toBe(100000)
    }
    audio.samples.fill(0)
    expect(measureMp3Origin('a.mp3', audio, 25, decode)).toBe(0)
    expect(decode).not.toHaveBeenCalled()
  })
})
