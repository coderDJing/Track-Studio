// Run: pnpm exec vitest run src/main/services/analysisRuntimeCapabilities.spec.ts
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ probe: vi.fn(), bpmWorker: vi.fn() }))
vi.mock('../ffmpeg', () => ({ resolveBundledFfmpegPath: () => 'ffmpeg' }))
vi.mock('./analysisRuntimeReadinessCache', () => ({
  removeAnalysisRuntimeReadiness: vi.fn()
}))
vi.mock('./mixtapeStemSeparationShared', () => ({
  buildStemProcessEnv: () => ({}),
  runProbeProcess: mocks.probe
}))
vi.mock('./bpmFixProcess', () => ({ resolveBpmFixRuntime: mocks.bpmWorker }))
vi.mock('../log', () => ({ log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
import {
  clearAnalysisRuntimeCapabilityCache,
  hasAnalysisRuntimeFeatureSupport,
  hasCachedAnalysisRuntimeFeatureSupport,
  probeAnalysisRuntimeFeature
} from './analysisRuntimeCapabilities'

beforeEach(() => {
  vi.clearAllMocks()
  clearAnalysisRuntimeCapabilityCache()
  mocks.probe.mockResolvedValue({ timedOut: false, status: 0 })
  mocks.bpmWorker.mockResolvedValue({ command: 'selected-runtime' })
})

describe('feature-specific runtime probes', () => {
  it('shares the common analysis probe and separately checks Stem dependencies', async () => {
    expect(await hasAnalysisRuntimeFeatureSupport('analysis', 'python', 'runtime')).toBe(true)
    expect(await hasAnalysisRuntimeFeatureSupport('horizontal', 'python', 'runtime')).toBe(true)
    expect(mocks.probe).toHaveBeenCalledTimes(1)
    expect(await hasAnalysisRuntimeFeatureSupport('stem', 'python', 'runtime')).toBe(true)
    expect(mocks.probe).toHaveBeenCalledTimes(2)
    expect(mocks.probe.mock.calls[1][0].args[1]).toContain('import demucs')
  })

  it('reuses verified analysis support through mode changes and invalidates it on component changes', async () => {
    vi.useFakeTimers()
    try {
      await probeAnalysisRuntimeFeature('analysis', 'python', 'runtime')
      await vi.advanceTimersByTimeAsync(2 * 60_000)
      expect(hasCachedAnalysisRuntimeFeatureSupport('horizontal', 'python', 'runtime')).toBe(true)
      expect(hasCachedAnalysisRuntimeFeatureSupport('stem', 'python', 'runtime')).toBe(false)
      expect(mocks.probe).toHaveBeenCalledOnce()

      clearAnalysisRuntimeCapabilityCache()
      expect(hasCachedAnalysisRuntimeFeatureSupport('horizontal', 'python', 'runtime')).toBe(false)
      await probeAnalysisRuntimeFeature('horizontal', 'python', 'runtime')
      expect(mocks.probe).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('uses the actual BPM worker resolution, including its full bootstrap check', async () => {
    mocks.bpmWorker.mockRejectedValue(new Error('BPM_FIX_LIBROSA_UNAVAILABLE'))
    expect(await hasAnalysisRuntimeFeatureSupport('bpm-fix', 'python', 'runtime')).toBe(false)
    expect(mocks.bpmWorker).toHaveBeenCalledOnce()
    expect(mocks.probe).not.toHaveBeenCalled()
    clearAnalysisRuntimeCapabilityCache()
    mocks.bpmWorker.mockResolvedValue({ command: 'selected-runtime' })
    expect(await hasAnalysisRuntimeFeatureSupport('bpm-fix', 'python', 'runtime')).toBe(true)
  })

  it('does not keep a failed import or timeout cached as a lasting negative result', async () => {
    mocks.probe.mockResolvedValueOnce({ timedOut: true, status: null, stderr: 'killed' })
    expect(await probeAnalysisRuntimeFeature('horizontal', 'python', 'runtime')).toEqual({
      status: 'inconclusive',
      error: 'killed'
    })
    mocks.probe.mockResolvedValueOnce({ timedOut: false, status: 0, stdout: '', stderr: '' })
    expect(await hasAnalysisRuntimeFeatureSupport('horizontal', 'python', 'runtime')).toBe(true)
    expect(mocks.probe).toHaveBeenCalledTimes(2)
    expect(await hasAnalysisRuntimeFeatureSupport('horizontal', 'python', 'runtime')).toBe(true)
    expect(mocks.probe).toHaveBeenCalledTimes(2)
  })
})
