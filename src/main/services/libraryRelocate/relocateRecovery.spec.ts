import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { copyLibraryTree } from './copyTree'
import { readLibraryRelocateJournal, writeLibraryRelocateJournal } from './journal'
import { abortLibraryRelocate, autoFinishPendingRelocate, runLibraryRelocate } from './service'
import type { LibraryRelocateJournal } from './types'

const fixture = vi.hoisted(() => ({
  root: '',
  store: { databaseDir: '', settingConfig: { databaseUrl: '' } },
  persist: vi.fn(async () => {})
}))
vi.mock('../../url', () => ({
  default: {
    get userDataDir() {
      return fixture.root
    }
  }
}))
vi.mock('../../store', () => ({ default: fixture.store }))
vi.mock('../../settingsPersistence', () => ({
  persistSettingConfig: fixture.persist,
  queueSettingUpdate: (update: () => Promise<unknown>) => update()
}))
vi.mock('../../libraryDb', () => ({ closeLibraryDb: vi.fn() }))
vi.mock('../../libraryTreeWatcher', () => ({
  discardPendingLibraryTreeReconcile: vi.fn(),
  stopLibraryTreeWatcher: vi.fn(),
  waitForLibraryTreeWatcherIdle: vi.fn()
}))
vi.mock('../backgroundOrchestrator', () => ({ interruptBackgroundTaskExecution: vi.fn() }))
vi.mock('../recycleBinCacheTransferQueue', () => ({ waitForAllRecycleBinCacheTransfers: vi.fn() }))
vi.mock('../keyAnalysisQueue', () => ({
  cancelAllKeyAnalysisForLibraryMerge: vi.fn(),
  getKeyAnalysisLibraryMergeActivity: vi.fn()
}))
vi.mock('../libraryMerge', () => ({ isLibraryMergeActive: vi.fn() }))
vi.mock('../libraryMerge/runtime', () => ({ getLibraryMergeBusySnapshot: vi.fn() }))

let sourcePath = ''
let destPath = ''

const writeJournal = (phase: LibraryRelocateJournal['phase']) =>
  writeLibraryRelocateJournal({
    sourcePath,
    destPath,
    parentPath: path.dirname(destPath),
    folderName: path.basename(destPath),
    phase,
    version: 1,
    sameVolume: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '',
    copiedBytes: 0,
    copiedFiles: 0,
    totalBytes: 8,
    totalFiles: 2
  })

beforeEach(async () => {
  vi.stubEnv('FRKB_DEV_DATABASE_URL', '')
  fixture.root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-relocate-recovery-'))
  sourcePath = path.join(fixture.root, 'source', 'Lib')
  destPath = path.join(fixture.root, 'dest', 'Lib')
  fixture.store.databaseDir = sourcePath
  fixture.store.settingConfig.databaseUrl = sourcePath
  fixture.persist.mockClear()
  await fs.mkdir(sourcePath, { recursive: true })
  await fs.mkdir(path.dirname(destPath), { recursive: true })
  await fs.writeFile(path.join(sourcePath, 'FRKB.database.frkbdb'), 'meta')
  await fs.writeFile(path.join(sourcePath, 'track.wav'), 'good')
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await fs.rm(fixture.root, { recursive: true, force: true })
})

describe('library relocation recovery', () => {
  it('复制、校验和保存新位置成功后才删除原目录', async () => {
    const phases: LibraryRelocateJournal['phase'][] = []
    await expect(
      runLibraryRelocate({
        preview: {
          sourcePath,
          destPath,
          parentPath: path.dirname(destPath),
          folderName: path.basename(destPath),
          totalBytes: 8,
          totalFiles: 2,
          sameVolume: false
        },
        onProgress: (progress) => {
          phases.push(progress.phase)
        }
      })
    ).resolves.toMatchObject({ phase: 'completed' })
    expect(phases.filter((phase, index) => phase !== phases[index - 1])).toEqual([
      'copying',
      'verifying',
      'switching',
      'deleting-source',
      'completed'
    ])
    expect(fixture.store.settingConfig.databaseUrl).toBe(destPath)
    expect(await readLibraryRelocateJournal()).toBeNull()
    expect(await fs.readFile(path.join(destPath, 'track.wav'), 'utf8')).toBe('good')
    await expect(fs.stat(sourcePath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('放弃时保留其他来源的目录，只清理本次拥有的复制目录', async () => {
    await fs.mkdir(destPath)
    const userFile = path.join(destPath, 'track.wav')
    await fs.writeFile(userFile, 'user')
    await writeJournal('copying')
    await expect(abortLibraryRelocate()).resolves.toMatchObject({ sourceExists: true })
    expect(await fs.readFile(userFile, 'utf8')).toBe('user')
    expect(await readLibraryRelocateJournal()).toBeNull()
    await fs.rm(destPath, { recursive: true })
    await copyLibraryTree({ sourcePath, destPath })
    await writeJournal('copying')
    await expect(abortLibraryRelocate()).resolves.toMatchObject({ sourceExists: true })
    await expect(fs.stat(destPath)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await fs.readFile(path.join(sourcePath, 'track.wav'), 'utf8')).toBe('good')
  })

  it('已开始切换时不允许放弃，恢复前重新核验内容', async () => {
    await copyLibraryTree({ sourcePath, destPath })
    await writeJournal('switching')
    await fs.writeFile(path.join(destPath, 'track.wav'), 'bad!')
    await expect(abortLibraryRelocate()).rejects.toMatchObject({ code: 'RELOCATE_ACTIVE' })
    await expect(autoFinishPendingRelocate()).rejects.toMatchObject({ code: 'VERIFY_FAILED' })
    expect(fixture.store.settingConfig.databaseUrl).toBe(sourcePath)
    expect(await fs.readFile(path.join(sourcePath, 'track.wav'), 'utf8')).toBe('good')
    expect(await fs.readFile(path.join(destPath, 'track.wav'), 'utf8')).toBe('bad!')
    expect((await readLibraryRelocateJournal())?.phase).toBe('switching')
  })

  it('已切换但源内容变化时保留源目录并清理恢复记录', async () => {
    await copyLibraryTree({ sourcePath, destPath })
    await writeJournal('deleting-source')
    fixture.store.settingConfig.databaseUrl = destPath
    fixture.store.databaseDir = destPath
    await fs.writeFile(path.join(sourcePath, 'track.wav'), 'new!')
    const result = await autoFinishPendingRelocate()
    expect(result).toMatchObject({ phase: 'source-cleanup-failed', leftoverSourcePath: sourcePath })
    expect(await fs.readFile(path.join(sourcePath, 'track.wav'), 'utf8')).toBe('new!')
    expect(await fs.readFile(path.join(destPath, 'track.wav'), 'utf8')).toBe('good')
    expect(await readLibraryRelocateJournal()).toBeNull()
  })
})
