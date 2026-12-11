import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  hasCompletedStructureAnalysis,
  type SongStructureAnalysis
} from '../../../shared/songStructure'
import { prepareStructureGrid } from '../../../shared/songStructureEngine/beatGridInput'
import { projectStructure } from '../../../shared/songStructureEngine/projection'
import { materializeSections } from '../../../shared/songStructureEngine/sectionResult'
vi.mock('../audioTimeBasisOffset', () => ({ resolveAudioTimeBasisOffsetMsForFile: async () => 0 }))
import { createSongBeatGridMapV2FromFixedGrid } from '../../../shared/songBeatGridMapV2'

const mocks = vi.hoisted(() => ({
  stat: vi.fn(),
  statSync: vi.fn(),
  findSongListRoot: vi.fn(),
  loadSongCacheEntry: vi.fn(),
  loadExternalAnalysisCacheEntry: vi.fn(),
  resolveExternalAnalysisContext: vi.fn(),
  upsertExternalAnalysisCacheEntry: vi.fn(),
  loadSharedSongGridDefinition: vi.fn(),
  logError: vi.fn()
}))

vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  statSync: mocks.statSync
}))
vi.mock('node:fs/promises', () => ({
  default: { stat: mocks.stat },
  stat: mocks.stat
}))

vi.mock('../cacheMaintenance', () => ({
  findSongListRoot: mocks.findSongListRoot
}))

vi.mock('../../libraryCacheDb', () => ({
  loadSongCacheEntry: mocks.loadSongCacheEntry,
  loadExternalAnalysisCacheEntry: mocks.loadExternalAnalysisCacheEntry,
  resolveExternalAnalysisContext: mocks.resolveExternalAnalysisContext,
  upsertExternalAnalysisCacheEntry: mocks.upsertExternalAnalysisCacheEntry
}))

vi.mock('../sharedSongGrid', () => ({
  loadSharedSongGridDefinition: mocks.loadSharedSongGridDefinition
}))

vi.mock('../../log', () => ({
  log: { error: mocks.logError }
}))

import { buildLiteSongInfo } from '../songInfoLite'
import { normalizePath } from './types'
import { createPersistSongStructure } from './structurePersistence'

const FILE_PATH = 'G:\\FRKB_database-A\\library\\FilterLibrary\\test.mp3'
const LIST_ROOT = 'G:\\FRKB_database-A'
const BEAT_GRID_MAP = createSongBeatGridMapV2FromFixedGrid({
  bpm: 128,
  firstBeatMs: 0,
  downbeatBeatOffset: 0,
  source: 'manual'
})!

const createStructure = () =>
  projectStructure(
    materializeSections('mid', [1], 129, [61], [0], [false], []),
    prepareStructureGrid({ kind: 'timeline', map: BEAT_GRID_MAP, timeBasisOffsetMs: 0 }, 64)!,
    64,
    {
      fileSize: 100,
      fileMtimeMs: 200,
      beatGridSignature: BEAT_GRID_MAP.signature,
      trackTempoHundredths: null,
      timeBasisOffsetMs: 0
    }
  )

describe('createPersistSongStructure', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.stat.mockResolvedValue({ size: 100, mtimeMs: 200 })
    mocks.statSync.mockReturnValue({ size: 100, mtimeMs: 200 })
    mocks.findSongListRoot.mockResolvedValue(LIST_ROOT)
    mocks.resolveExternalAnalysisContext.mockReturnValue(null)
    mocks.loadSharedSongGridDefinition.mockResolvedValue({
      filePath: FILE_PATH,
      beatGridMap: BEAT_GRID_MAP
    })
  })

  it.each(['omitted', 'failed'] as const)('persists %s with its input identity', async (status) => {
    const structure = createStructure()
    const attempt = {
      input: structure.input,
      formatVersion: structure.formatVersion,
      algorithmVersion: structure.algorithmVersion,
      status,
      reason: 'test decision'
    }
    const save = vi.fn()
    const done = new Map()
    const events = new EventEmitter()
    const notify = vi.fn()
    events.on('structure-updated', notify)
    mocks.loadSongCacheEntry.mockResolvedValue({ info: { structureAttempt: attempt } })
    const persist = createPersistSongStructure({
      doneByPath: done,
      events,
      ensureSongCacheEntry: save,
      cleanupMissingPersistTarget: vi.fn(),
      isMissingFileError: () => false
    })
    await persist(FILE_PATH, null, { attempt })
    expect(save.mock.calls[0][2]).toEqual(
      status === 'omitted'
        ? { structureAttempt: attempt, songStructure: null }
        : { structureAttempt: attempt }
    )
    const carrier = { ...done.get(normalizePath(FILE_PATH)), beatGridMap: BEAT_GRID_MAP }
    expect(hasCompletedStructureAnalysis(carrier, structure.input)).toBe(status === 'omitted')
    expect(hasCompletedStructureAnalysis(carrier, { ...structure.input, fileMtimeMs: 500 })).toBe(
      false
    )
    expect(notify).toHaveBeenCalledTimes(status === 'omitted' ? 1 : 0)
    mocks.stat.mockResolvedValue({ size: 100, mtimeMs: 201 })
    await persist(FILE_PATH, null, { attempt })
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('merges the latest row in the transaction and rejects concurrent changes to the grid or asset', async () => {
    const save = vi.fn()
    const persist = createPersistSongStructure({
      doneByPath: new Map(),
      events: new EventEmitter(),
      ensureSongCacheEntry: save,
      cleanupMissingPersistTarget: vi.fn(),
      isMissingFileError: () => false
    })
    const structure = createStructure()
    mocks.loadSongCacheEntry.mockResolvedValue({ info: { songStructure: structure } })
    await persist(FILE_PATH, structure, { beatGridMap: BEAT_GRID_MAP })
    const options: import('../../libraryCacheDb/songCacheWriteTypes').SongCacheWriteOptions =
      save.mock.calls[0][4].transaction
    const info = {
      ...buildLiteSongInfo(FILE_PATH),
      comment: 'concurrent edit',
      beatGridMap: BEAT_GRID_MAP
    }
    const latest = { info, size: 100, mtimeMs: 200 }
    expect(options.decide!(latest).info).toMatchObject({
      comment: 'concurrent edit',
      songStructure: structure
    })
    const changed = createSongBeatGridMapV2FromFixedGrid({
      bpm: 98,
      firstBeatMs: 0,
      downbeatBeatOffset: 0,
      source: 'manual'
    })!
    expect(options.decide!({ ...latest, info: { ...info, beatGridMap: changed } }).reason).toBe(
      'grid-changed'
    )
    mocks.statSync.mockReturnValue({ size: 100, mtimeMs: 201 })
    expect(options.decide!(latest).reason).toBe('file-changed')
  })

  it('写库成功后即使任务被接管，也会广播当前网格对应的持久化结果', async () => {
    const structure = createStructure()
    let ownsJob = true
    let persistedStructure: SongStructureAnalysis | undefined
    const ensureSongCacheEntry = vi.fn(async (_root, _filePath, payload) => {
      persistedStructure = payload.songStructure ?? undefined
      ownsJob = false
    })
    mocks.loadSongCacheEntry.mockImplementation(async () => ({
      info: { songStructure: persistedStructure }
    }))
    const events = new EventEmitter()
    const updated: unknown[] = []
    events.on('structure-updated', (payload) => updated.push(payload))
    const doneByPath = new Map()
    const persistSongStructure = createPersistSongStructure({
      doneByPath,
      events,
      ensureSongCacheEntry,
      cleanupMissingPersistTarget: vi.fn(),
      isMissingFileError: () => false
    })

    await persistSongStructure(FILE_PATH, structure, { shouldPersist: () => ownsJob })

    expect(updated).toEqual([{ filePath: FILE_PATH, songStructure: structure }])
    expect(doneByPath.get(normalizePath(FILE_PATH))?.songStructure).toEqual(structure)
  })

  it('任务被接管且目标结果未真正写入时不会误广播', async () => {
    const structure = createStructure()
    let ownsJob = true
    const ensureSongCacheEntry = vi.fn(async () => {
      ownsJob = false
    })
    mocks.loadSongCacheEntry.mockResolvedValue({
      info: { songStructure: { ...structure, algorithmVersion: structure.algorithmVersion - 1 } }
    })
    const events = new EventEmitter()
    const updated: unknown[] = []
    events.on('structure-updated', (payload) => updated.push(payload))
    const persistSongStructure = createPersistSongStructure({
      doneByPath: new Map(),
      events,
      ensureSongCacheEntry,
      cleanupMissingPersistTarget: vi.fn(),
      isMissingFileError: () => false
    })

    await persistSongStructure(FILE_PATH, structure, { shouldPersist: () => ownsJob })

    expect(updated).toEqual([])
  })

  it('共享网格暂时不可读时将 worker 使用的网格与段落结果原子写入', async () => {
    const structure = createStructure()
    mocks.loadSharedSongGridDefinition
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ filePath: FILE_PATH, beatGridMap: BEAT_GRID_MAP })
    let persistedStructure: SongStructureAnalysis | undefined
    const ensureSongCacheEntry = vi.fn(async (_root, _filePath, payload) => {
      persistedStructure = payload.songStructure ?? undefined
    })
    mocks.loadSongCacheEntry.mockImplementation(async () => ({
      info: { songStructure: persistedStructure }
    }))
    const events = new EventEmitter()
    const updated: unknown[] = []
    events.on('structure-updated', (payload) => updated.push(payload))
    const persistSongStructure = createPersistSongStructure({
      doneByPath: new Map(),
      events,
      ensureSongCacheEntry,
      cleanupMissingPersistTarget: vi.fn(),
      isMissingFileError: () => false
    })

    await persistSongStructure(FILE_PATH, structure, { beatGridMap: BEAT_GRID_MAP })

    expect(ensureSongCacheEntry).toHaveBeenCalledWith(
      LIST_ROOT,
      FILE_PATH,
      expect.objectContaining({
        beatGridMap: BEAT_GRID_MAP,
        songStructure: structure
      }),
      expect.anything(),
      expect.anything()
    )
    expect(updated).toEqual([{ filePath: FILE_PATH, songStructure: structure }])
  })
})
