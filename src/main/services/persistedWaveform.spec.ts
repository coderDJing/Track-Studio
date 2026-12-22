// Run: pnpm exec vitest run src/main/services/persistedWaveform.spec.ts
import { describe, expect, it, vi } from 'vitest'
import { buildRawWaveformColorProfile } from '../../shared/rawWaveformColor'
import {
  buildUnifiedDisplayWaveformDetailFromMixxx,
  buildUnifiedDisplayWaveformDetailFromPersistedMixxx
} from '../../shared/unifiedDisplayWaveform'
import { buildWaveformSurfaceCacheDataFromUnifiedDisplay } from '../../shared/waveformSurfaceCache'
import { buildPersistedWaveformView, renderPersistedWaveform } from './persistedWaveform'

vi.mock('../../shared/rawWaveformColor', async (original) => {
  const actual = await original<typeof import('../../shared/rawWaveformColor')>()
  return { ...actual, buildRawWaveformColorProfile: vi.fn(actual.buildRawWaveformColorProfile) }
})
const io = vi.hoisted(() => ({ root: vi.fn(), run: vi.fn() }))
vi.mock('./libraryCacheIoWorker', () => ({
  getLibraryCacheIoWorkerRoot: io.root,
  runLibraryCacheIoTask: io.run
}))

const band = (...values: number[]) => ({
  left: Uint8Array.from(values),
  right: new Uint8Array(values.length),
  peakLeft: new Uint8Array(values.length),
  peakRight: new Uint8Array(values.length)
})
const waveform = {
  sampleRate: 44100,
  duration: 1,
  step: 11025,
  bands: {
    all: { ...band(100, 120, 50, 0), peakRight: Uint8Array.of(0, 0, 200, 0) },
    low: band(100, 60, 0, 0),
    mid: band(50, 120, 20, 0),
    high: band(0, 0, 200, 0)
  }
}

describe('persisted waveform rendering', () => {
  it('uses cached peaks and RGB without doing any FFT work, including silence', () => {
    vi.mocked(buildRawWaveformColorProfile).mockClear()
    const detail = buildUnifiedDisplayWaveformDetailFromPersistedMixxx(waveform)!
    expect(buildRawWaveformColorProfile).not.toHaveBeenCalled()
    const sample = (values: Uint8Array) => [0, 300, 600, 900].map((i) => values[i])
    expect(sample(detail.height)).toEqual([100, 120, 200, 0])
    expect(sample(detail.colorIndex)).toEqual([0, 1, 2, 3])
    expect(sample(detail.colorRed)).toEqual([242, 121, 0, 235])
    expect(sample(detail.colorGreen)).toEqual([121, 242, 24, 242])
    expect(sample(detail.colorBlue)).toEqual([0, 0, 242, 248])
  })

  it('keeps FFT coloring for loaded PCM only', () => {
    const samples = Float32Array.from({ length: 4800 }, (_, i) => Math.sin(i * 0.1))
    const raw = {
      rate: 4800,
      frames: samples.length,
      minLeft: samples,
      maxLeft: samples,
      minRight: samples,
      maxRight: samples
    }
    expect(buildRawWaveformColorProfile({ ...raw, loadedFrames: 0 }, 1200, 1200, 1)).toBeNull()
    const detail = buildUnifiedDisplayWaveformDetailFromMixxx(waveform, raw)!
    expect(detail.colorLow.some((v) => v > 0)).toBe(true)
  })

  it.each(['detail', 'listPreview', 'globalOverview'] as const)(
    'returns just the requested %s from the cache worker',
    async (view) => {
      const detail = buildUnifiedDisplayWaveformDetailFromPersistedMixxx(waveform)!
      const all = { detail, ...buildWaveformSurfaceCacheDataFromUnifiedDisplay(detail)! }
      const result = buildPersistedWaveformView({ waveform, view })
      expect(Object.keys(result)).toEqual([view])
      io.root.mockReturnValue('library')
      io.run.mockResolvedValue(result)
      expect(await renderPersistedWaveform(waveform, view)).toEqual(all[view])
      expect(io.run).toHaveBeenCalledWith('library', 'render-waveform', { waveform, view })
    }
  )
})
