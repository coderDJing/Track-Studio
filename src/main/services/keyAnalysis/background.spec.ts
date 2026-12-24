// Run: pnpm exec vitest run src/main/services/keyAnalysis/background.spec.ts
import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { createKeyAnalysisBackground } from './background'

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  schedule: vi.fn(),
  sweep: vi.fn(),
  remove: vi.fn(),
  stat: vi.fn(),
  read: vi.fn(),
  root: { databaseDir: '', settingConfig: { audioExt: ['.mp3'] } }
}))
vi.mock('../../log', () => ({ log: { error: mocks.error } }))
vi.mock('../../store', () => ({ default: mocks.root }))
vi.mock('../analysisLocks', () => ({ isAnalysisLocked: () => false }))
vi.mock('../covers', () => ({ sweepSongListCovers: mocks.sweep }))
vi.mock('../backgroundOrchestrator', () => ({ requestBackgroundTaskExecution: mocks.schedule }))
vi.mock('../backgroundIdleGate', () => ({ getBackgroundIdleSnapshot: () => ({ allowed: true }) }))
vi.mock('../../libraryTreeDb', () => ({
  loadLibraryNodes: () => [],
  pruneMissingLibraryNodes: async () => 0
}))
vi.mock('node:fs/promises', () => ({
  default: {
    stat: mocks.stat,
    readdir: mocks.read,
    opendir: async () => Object.assign([], { close: vi.fn() })
  }
}))
vi.mock('../../libraryDb', () => ({
  getLibraryDb: () => ({
    prepare: (sql: string) => ({
      all: () =>
        sql.includes('info_json') || mocks.root.databaseDir
          ? []
          : [
              { rowId: 1, list_root: 'root', file_path: 'denied.mp3' },
              { rowId: 2, list_root: 'root', file_path: 'gone.mp3' }
            ]
    })
  })
}))
vi.mock('../../libraryCacheDb', () => ({
  resolveCacheListRootAbs: () => 'root',
  resolveCacheFilePath: (_root: string, file: string) => file,
  removeSongCacheEntry: mocks.remove,
  removeWaveformCacheEntry: vi.fn(),
  removeCompactVisualWaveformCacheEntry: vi.fn(),
  removeUnifiedDisplayWaveformCacheEntry: vi.fn(),
  removeWaveformSurfaceCacheEntry: vi.fn()
}))

async function scan() {
  vi.useFakeTimers()
  const background = createKeyAnalysisBackground({
    events: new EventEmitter(),
    enqueueList: vi.fn(),
    clearPendingBackground: vi.fn(),
    hasForegroundWork: () => false,
    isIdle: () => true,
    countBackgroundInFlight: () => 0,
    getPendingBackgroundCount: () => 0,
    pendingByPath: new Map(),
    activeByPath: new Map(),
    doneByPath: new Map(),
    persistence: { removeCoverCacheForMissingTrack: vi.fn() }
  })
  background.startBackgroundSweep()
  await vi.advanceTimersByTimeAsync(0)
  await mocks.schedule.mock.calls[0][0].run()
  background.clearBackgroundTimer()
}

afterEach(() => {
  mocks.root.databaseDir = ''
  vi.useRealTimers()
  vi.clearAllMocks()
})

it('skips inaccessible files and only removes confirmed missing tracks', async () => {
  mocks.stat
    .mockResolvedValueOnce({ isDirectory: () => true })
    .mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }))
    .mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 'ENOENT' }))
  await scan()
  expect(mocks.remove.mock.calls).toEqual([['root', 'gone.mp3']])
  expect(mocks.error).toHaveBeenCalledTimes(1)
  expect(mocks.error).toHaveBeenCalledWith(
    '[background:stat-track]',
    expect.stringContaining('EACCES')
  )
})

it('does not sweep covers using a partial subdirectory scan', async () => {
  mocks.root.databaseDir = 'library-fixture'
  const folder = (name: string) => [{ name, isDirectory: () => true }]
  mocks.read
    .mockResolvedValueOnce(folder('FilterLibrary'))
    .mockResolvedValueOnce(folder('Playlist'))
    .mockResolvedValueOnce(folder('subfolder'))
    .mockRejectedValueOnce(Object.assign(new Error('read failed'), { code: 'EIO' }))
  await scan()
  expect(mocks.error).toHaveBeenCalledWith(
    '[background:scan-covers]',
    expect.stringContaining('EIO')
  )
  expect(mocks.sweep).not.toHaveBeenCalled()
})
