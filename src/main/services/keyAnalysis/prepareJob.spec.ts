// Run: pnpm exec vitest run src/main/services/keyAnalysis/prepareJob.spec.ts
import { EventEmitter } from 'node:events'
import { beforeEach, expect, it, vi } from 'vitest'
import { createSongBeatGridMapV2FromFixedGrid } from '../../../shared/songBeatGridMapV2'
import { prepareStructureGrid } from '../../../shared/songStructureEngine/beatGridInput'
import { projectStructure, structureIdentity } from '../../../shared/songStructureEngine/projection'
import { materializeSections } from '../../../shared/songStructureEngine/sectionResult'
import { createPrepareJob } from './prepareJob'
import type { KeyAnalysisJob } from './types'

const mocks = vi.hoisted(() => ({
  root: vi.fn(),
  cache: vi.fn(),
  waveform: vi.fn(),
  source: vi.fn()
}))
vi.mock('node:fs/promises', () => ({
  default: { stat: async () => ({ size: 100, mtimeMs: 200 }) }
}))
vi.mock('../cacheMaintenance', () => ({ findSongListRoot: mocks.root }))
vi.mock('../../libraryCacheDb', () => ({
  loadSongCacheEntry: mocks.cache,
  hasWaveformSurfaceCacheEntryByMeta: mocks.waveform,
  resolveExternalAnalysisContext: () => ({}),
  loadExternalAnalysisCacheEntry: mocks.cache
}))
vi.mock('./structureInputs', () => ({ structureSourceParameters: mocks.source }))
vi.mock('../../workers/beatThisRuntime', () => ({
  getBeatThisRuntimeAvailabilitySnapshot: () => true
}))

const map = createSongBeatGridMapV2FromFixedGrid({
  bpm: 120,
  firstBeatMs: 0,
  downbeatBeatOffset: 0
})!
const legacy = {
  formatVersion: 2,
  algorithmVersion: 32,
  durationSec: 60,
  beatGridSignature: map.signature,
  sections: [
    { kind: 'drop', startSec: 0, endSec: 60, startDownbeatOrdinal: 0, endDownbeatOrdinal: 30 }
  ]
}

async function prepare(
  songStructure: unknown,
  options: Partial<KeyAnalysisJob> = {},
  energySourceGridSignature?: string
) {
  mocks.cache.mockResolvedValue({
    size: 100,
    mtimeMs: 200,
    hasWaveform: true,
    info: { beatGridMap: map, songStructure, key: '8A', energyScore: 72, energySourceGridSignature }
  })
  const job: KeyAnalysisJob = {
    jobId: 1,
    filePath: 'C:/music/song.mp3',
    normalizedPath: 'c:/music/song.mp3',
    priority: 'background',
    source: 'background',
    fastAnalysis: false,
    includeStructure: true,
    ...options
  }
  const run = createPrepareJob({
    doneByPath: new Map(),
    events: new EventEmitter(),
    handleMissingFile: vi.fn()
  })
  await run(job)
  return job
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.root.mockResolvedValue('C:/music')
  mocks.waveform.mockResolvedValue(true)
  mocks.source.mockResolvedValue({ timeBasisOffsetMs: 0 })
})

it.each(['local', 'external'])(
  'keeps a compatible %s result during missing analysis',
  async (kind) => {
    if (kind === 'external') mocks.root.mockResolvedValue(null)
    expect((await prepare(legacy)).needsStructure).toBe(false)
    expect((await prepare(legacy, { analysisTargets: { structure: true } })).needsStructure).toBe(
      false
    )
    expect(mocks.source).not.toHaveBeenCalled()
  }
)

it('runs structure analysis after manual clearing, a grid change or a forced reanalysis', async () => {
  expect((await prepare(undefined, { analysisTargets: { structure: true } })).needsStructure).toBe(
    true
  )
  expect((await prepare({ ...legacy, beatGridSignature: 'changed' })).needsStructure).toBe(true)
  expect((await prepare(legacy, { forceAnalysis: true })).needsStructure).toBe(true)
})

it.each(['local', 'external'])('only computes stale %s energy if requested', async (kind) => {
  if (kind === 'external') mocks.root.mockResolvedValue(null)
  const keyOnly = await prepare(legacy, { analysisTargets: { key: true } }, 'old-grid')
  expect(keyOnly.needsEnergy).toBe(false)
  const energy = await prepare(legacy, { analysisTargets: { energy: true } }, 'old-grid')
  expect(energy.needsEnergy).toBe(true)
  expect(energy.needsBpm).toBe(false)
})

it('rechecks persisted waveform availability for a manual target even if memory says complete', async () => {
  const job: KeyAnalysisJob = {
    jobId: 1,
    filePath: 'C:/music/song.mp3',
    normalizedPath: 'c:/music/song.mp3',
    priority: 'medium',
    source: 'foreground',
    fastAnalysis: false,
    category: 'manual-batch',
    analysisTargets: { waveform: true }
  }
  const doneByPath = new Map([[job.normalizedPath, { size: 100, mtimeMs: 200, hasWaveform: true }]])
  const run = createPrepareJob({
    doneByPath,
    events: new EventEmitter(),
    handleMissingFile: vi.fn()
  })
  mocks.cache.mockResolvedValue({ size: 100, mtimeMs: 200, info: { key: '8A' } })
  mocks.waveform.mockResolvedValue(false)
  expect(await run({ ...job, category: 'waveform-preview' })).toBe(false)
  expect(mocks.waveform).not.toHaveBeenCalled()
  expect(await run(job)).toBe(true)
  expect(job).toMatchObject({
    needsWaveform: true,
    needsKey: false,
    needsBpm: false,
    needsEnergy: false,
    needsStructure: false
  })
  mocks.waveform.mockResolvedValue(true)
  expect(await run(job)).toBe(false)
})

it('still checks the full input identity for a result that records it', async () => {
  const current = projectStructure(
    materializeSections('mid', [1], 65, [61], [0], [false], []),
    prepareStructureGrid({ kind: 'timeline', map, timeBasisOffsetMs: 0 }, 60)!,
    60,
    structureIdentity({ size: 100, mtimeMs: 200 }, map, 0)
  )
  expect((await prepare(current)).needsStructure).toBe(false)
  mocks.source.mockResolvedValue({ timeBasisOffsetMs: 125 })
  expect((await prepare(current)).needsStructure).toBe(true)
})
