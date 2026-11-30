// Run: pnpm exec vitest run src/main/services/analysisRuntimeReadinessCache.spec.ts
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnalysisRuntimeReadinessCandidate } from './analysisRuntimeReadinessCache'

const mocks = vi.hoisted(() => ({ getPath: vi.fn(), getVersion: vi.fn(), probe: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: mocks.getPath, getVersion: mocks.getVersion } }))
vi.mock('../ffmpeg', () => ({ resolveBundledFfmpegPath: () => 'ffmpeg' }))
vi.mock('./mixtapeStemSeparationShared', () => ({
  buildStemProcessEnv: () => ({ PATH: 'test-path' }),
  runProbeProcess: mocks.probe
}))
vi.mock('./bpmFixProcess', () => ({ resolveBpmFixRuntime: vi.fn() }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))

let userData: string
let candidate: AnalysisRuntimeReadinessCandidate
const runtimeFile = (name: string) => path.join(candidate.runtimeDir, name)
const packageFile = (name: string) => path.join(candidate.sitePackagesDir, name)
const loadCapabilities = async () => {
  vi.resetModules()
  return await import('./analysisRuntimeCapabilities')
}

beforeEach(async () => {
  userData = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-analysis-readiness-'))
  const runtimeDir = path.join(userData, 'runtime')
  candidate = {
    runtimeDir,
    pythonPath: path.join(runtimeDir, 'python'),
    sitePackagesDir: path.join(runtimeDir, 'site-packages'),
    checkpointPath: path.join(runtimeDir, 'beat-this-checkpoints', 'final0.ckpt')
  }
  const files = [
    candidate.pythonPath,
    candidate.checkpointPath,
    runtimeFile('.frkb-runtime-download.json'),
    packageFile('beat_this/inference.py'),
    packageFile('torch/__init__.py'),
    packageFile('torch/lib/torch.dll'),
    packageFile('soxr/__init__.py'),
    packageFile('numpy/__init__.py')
  ]
  await Promise.all(
    files.map(async (file) => {
      await fs.mkdir(path.dirname(file), { recursive: true })
      await fs.writeFile(file, 'original')
    })
  )
  mocks.getPath.mockReturnValue(userData)
  mocks.getVersion.mockReturnValue('1.0')
  mocks.probe.mockReset().mockResolvedValue({ status: 0, timedOut: false })
})

afterEach(async () => {
  await fs.rm(userData, { recursive: true, force: true })
})

describe('analysis runtime readiness across app launches', () => {
  it('restores the prior successful check and shares it with horizontal mode', async () => {
    const initial = await loadCapabilities()
    await initial.probeAnalysisRuntimeFeature(
      'analysis',
      candidate.pythonPath,
      candidate.runtimeDir,
      candidate
    )

    const restarted = await loadCapabilities()
    expect(await restarted.restoreVerifiedAnalysisRuntime([candidate])).toEqual(candidate)
    expect(
      await restarted.hasAnalysisRuntimeFeatureSupport(
        'horizontal',
        candidate.pythonPath,
        candidate.runtimeDir
      )
    ).toBe(true)
    expect(mocks.probe).toHaveBeenCalledOnce()

    restarted.clearAnalysisRuntimeCapabilityCache()
    expect(await restarted.restoreVerifiedAnalysisRuntime([candidate])).toBeUndefined()
  })

  it.each([
    () => runtimeFile('.frkb-runtime-download.json'),
    () => packageFile('torch/lib/torch.dll'),
    () => candidate.checkpointPath
  ])('requires a new probe when a tracked component file changes', async (changedFile) => {
    const initial = await loadCapabilities()
    await initial.probeAnalysisRuntimeFeature(
      'analysis',
      candidate.pythonPath,
      candidate.runtimeDir,
      candidate
    )
    await fs.appendFile(changedFile(), '-updated')

    const restarted = await loadCapabilities()
    expect(await restarted.restoreVerifiedAnalysisRuntime([candidate])).toBeUndefined()
    await restarted.probeAnalysisRuntimeFeature(
      'horizontal',
      candidate.pythonPath,
      candidate.runtimeDir,
      candidate
    )
    expect(mocks.probe).toHaveBeenCalledTimes(2)
  })

  it('ignores invalid records and does not save an inconclusive check', async () => {
    await fs.writeFile(path.join(userData, 'analysis-runtime-readiness.json'), '{broken')
    const capabilities = await loadCapabilities()
    expect(await capabilities.restoreVerifiedAnalysisRuntime([candidate])).toBeUndefined()
    mocks.probe.mockResolvedValueOnce({ status: null, timedOut: true })
    await capabilities.probeAnalysisRuntimeFeature(
      'analysis',
      candidate.pythonPath,
      candidate.runtimeDir,
      candidate
    )
    expect(await capabilities.restoreVerifiedAnalysisRuntime([candidate])).toBeUndefined()
  })

  it('does not restore a check that finished after component removal invalidated it', async () => {
    const capabilities = await loadCapabilities()
    let finishProbe: (result: { status: number; timedOut: boolean }) => void = () => {}
    mocks.probe.mockReturnValueOnce(
      new Promise((resolve) => {
        finishProbe = resolve
      })
    )
    const check = capabilities.probeAnalysisRuntimeFeature(
      'analysis',
      candidate.pythonPath,
      candidate.runtimeDir,
      candidate
    )
    await vi.waitFor(() => expect(mocks.probe).toHaveBeenCalledOnce())
    capabilities.clearAnalysisRuntimeCapabilityCache()
    finishProbe({ status: 0, timedOut: false })

    expect(await check).toMatchObject({ status: 'inconclusive' })
    expect(await capabilities.restoreVerifiedAnalysisRuntime([candidate])).toBeUndefined()
  })
})
