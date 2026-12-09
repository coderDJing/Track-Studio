// Run: pnpm exec vitest run src/main/services/analysisLocks.spec.ts
import path from 'node:path'
import os from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import Database from 'better-sqlite3'
import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { registerFilePathComparison } from '../filePathComparison'
import { applyLibraryDbSchema } from '../libraryDbSchema'
import {
  changeAnalysisLocks,
  isAnalysisLocked,
  listAnalysisLocks,
  remapAnalysisLock,
  trackAnalysisWrite
} from './analysisLocks'
import { clearTrackCoreAnalysisForReanalysis } from './cacheMaintenance'
import { enqueueManualKeyAnalysisBatch } from './keyAnalysisQueue'

const root = path.resolve('/test-library')
const first = path.join(root, 'library', 'A', 'Song.wav')
const second = path.join(root, 'library', 'B', 'Song.wav')
const enqueueList = vi.hoisted(() => vi.fn())
let db: InstanceType<typeof Database>
let fixtureDir: string
vi.mock('../libraryDb', () => ({
  getLibraryDb: () => db,
  isSqliteRow: (row: unknown) => !!row && typeof row === 'object'
}))
vi.mock('../store', () => ({
  default: {
    get databaseDir() {
      return root
    },
    settingConfig: {}
  }
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false }, platform: { isWindows: true } }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('./keyAnalysis/queue', () => ({
  KeyAnalysisQueue: class {
    enqueueList = enqueueList
    setGlobalConcurrency() {}
    hasTrackedPath() {
      return true
    }
  }
}))
beforeEach(() => {
  fixtureDir = mkdtempSync(path.join(os.tmpdir(), 'frkb-analysis-locks-'))
  db = new Database(path.join(fixtureDir, 'locks.sqlite'))
  registerFilePathComparison(db)
  applyLibraryDbSchema(db, 0)
  enqueueList.mockClear()
})
afterEach(() => {
  db.close()
  rmSync(fixtureDir, { recursive: true, force: true })
})

it('keeps locked files out of cache clearing and mixed analysis batches', async () => {
  const cancel = vi.fn(async () => {})
  await changeAnalysisLocks([first], true, cancel)
  expect(cancel).toHaveBeenCalledWith([first])
  expect(await clearTrackCoreAnalysisForReanalysis(first)).toMatchObject({
    status: 'skipped',
    reason: 'analysis-locked'
  })
  expect(enqueueManualKeyAnalysisBatch([first, second]).queued).toBe(1)
  expect(enqueueList.mock.calls[0][0]).toEqual([second])
  expect(enqueueManualKeyAnalysisBatch([first]).queued).toBe(0)
  await changeAnalysisLocks([first], false, cancel)
  expect(isAnalysisLocked(first)).toBe(false)
  expect(enqueueList).toHaveBeenCalledTimes(1)
})

it('drains admitted writes before acknowledging the lock, then follows a moved file', async () => {
  let finish!: () => void
  const pending = trackAnalysisWrite(
    first,
    new Promise<void>((resolve) => {
      finish = resolve
    })
  )
  let acknowledged = false
  const setting = changeAnalysisLocks([first], true, async () => {}).then(() => {
    acknowledged = true
  })
  await Promise.resolve()
  expect(isAnalysisLocked(first)).toBe(true)
  expect(acknowledged).toBe(false)
  finish()
  await Promise.all([pending, setting])
  remapAnalysisLock(first, second)
  expect(listAnalysisLocks()).toEqual([second])
  db.close()
  db = new Database(path.join(fixtureDir, 'locks.sqlite'))
  registerFilePathComparison(db)
  expect(isAnalysisLocked(first)).toBe(false)
  expect(isAnalysisLocked(second)).toBe(true)
})
