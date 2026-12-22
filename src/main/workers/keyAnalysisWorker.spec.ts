// Run: pnpm exec vitest run src/main/workers/keyAnalysisWorker.spec.ts
import { expect, it, vi } from 'vitest'
import { analyzeKeyForFile } from './keyAnalysisWorker'

vi.mock('./beatThisRuntime', () => ({ getBeatThisRuntimeAvailabilitySnapshot: () => false }))
vi.mock('node:worker_threads', () => ({ parentPort: null, threadId: 0, isMainThread: true }))

const job = {
  fastAnalysis: false,
  needsKey: false,
  needsBpm: true,
  needsWaveform: false,
  needsEnergy: true,
  needsStructure: false
}

it('reports runtime loss after queueing as a BPM failure before energy decoding', async () => {
  const phase = vi.fn()
  const result = await analyzeKeyForFile('unopened.mp3', job, vi.fn(), phase)
  expect(result.bpmError).toBe('Beat This! Python runtime not available')
  expect(result.energyError).toBeUndefined()
  expect(phase).not.toHaveBeenCalledWith('decode:energy-pcm')
})

it('checks the grid before decoding energy-only jobs', async () => {
  const phase = vi.fn()
  const result = await analyzeKeyForFile(
    'unopened.mp3',
    { ...job, needsBpm: false },
    vi.fn(),
    phase
  )
  expect(result.energyError).toContain('valid beat-grid BPM')
  expect(phase).not.toHaveBeenCalledWith('decode:energy-pcm')
})
