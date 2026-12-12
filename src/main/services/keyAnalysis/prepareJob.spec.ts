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
  source: vi.fn()
}))
vi.mock('node:fs/promises', () => ({
  default: { stat: async () => ({ size: 100, mtimeMs: 200 }) }
}))
vi.mock('../cacheMaintenance', () => ({ findSongListRoot: mocks.root }))
vi.mock('../../libraryCacheDb', () => ({
  loadSongCacheEntry: mocks.cache,
  hasWaveformSurfaceCacheEntryByMeta: async () => true,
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

async function prepare(songStructure: unknown, options: Partial<KeyAnalysisJob> = {}) {
  mocks.cache.mockResolvedValue({
    size: 100,
    mtimeMs: 200,
    hasWaveform: true,
    info: { beatGridMap: map, songStructure, key: '8A', energyScore: 72 }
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
