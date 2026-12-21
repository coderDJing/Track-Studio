import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { registerFilePathComparison } from '../../filePathComparison'
import { applyLibraryDbSchema } from '../../libraryDbSchema'
import { cuePathKey, cueSignature, SET_BASE_KEY } from '../../setLibrarySync/trackedCues'
import { enqueueCloudWork } from '../../curatedLibrarySync/queue'
import { copyLibraryTree } from './copyTree'
import { readLibraryRelocateJournal, writeLibraryRelocateJournal } from './journal'
import {
  abortLibraryRelocate,
  autoFinishPendingRelocate,
  beginRelocateAbortSignal,
  prepareLibraryRuntimeForRelocate,
  runLibraryRelocate
} from './service'
import { isLibraryRelocatePendingOrActive } from './activity'
import type { LibraryRelocateJournal } from './types'

const fixture = vi.hoisted(() => ({
  root: '',
  store: { databaseDir: '', settingConfig: { databaseUrl: '' } },
  persist: vi.fn(async () => {}),
  closeDb: vi.fn(),
  cancelSet: vi.fn(),
  cancelCurated: vi.fn(),
  resumeTasks: vi.fn(),
  drainVerifications: vi.fn()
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
vi.mock('../../libraryDb', () => ({
  closeLibraryDb: fixture.closeDb,
  getLibraryDbPath: (root: string) => path.join(root, 'FRKB.database.sqlite')
}))
vi.mock('../../cloudSyncScheduler', () => ({ stopCloudSyncScheduler: vi.fn() }))
vi.mock('../../curatedLibrarySync/liveSync', () => ({ stopCuratedLibraryLiveSync: vi.fn() }))
vi.mock('../../curatedLibrarySync/engine', () => ({
  cancelCuratedLibrarySync: fixture.cancelCurated
}))
vi.mock('../../setLibrarySync/engine', () => ({ cancelSetLibrarySync: fixture.cancelSet }))
vi.mock('../playlistViewSnapshotService', () => ({
  drainPlaylistViewVerifications: fixture.drainVerifications
}))
vi.mock('../../libraryTreeWatcher', () => ({
  discardPendingLibraryTreeReconcile: vi.fn(),
  stopLibraryTreeWatcher: vi.fn(),
  waitForLibraryTreeWatcherIdle: async () => true
}))
vi.mock('../backgroundOrchestrator', () => ({
  interruptBackgroundTaskExecution: async () => fixture.resumeTasks
}))
vi.mock('../recycleBinCacheTransferQueue', () => ({ waitForAllRecycleBinCacheTransfers: vi.fn() }))
vi.mock('../keyAnalysisQueue', () => ({
  cancelAllKeyAnalysisForLibraryMerge: vi.fn(),
  getKeyAnalysisLibraryMergeActivity: () => ({ any: false })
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
  it.each([true, false])(
    '移动后 SET、Mixtape、缓存和 Cue 指向新库，保留库外引用（同卷 %s）',
    async (sameVolume) => {
      const file = path.join(sourcePath, 'library', 'song.wav')
      const moved = path.join(destPath, 'library', 'song.wav')
      const external = path.join(sourcePath + '-other', 'song.wav')
      await fs.mkdir(path.dirname(file))
      await fs.writeFile(file, 'audio')
      const stat = await fs.stat(file)
      const metadata = JSON.stringify({ filePath: file, comment: file })
      const dbName = 'FRKB.database.sqlite'
      const db = new Database(path.join(sourcePath, dbName))
      try {
        registerFilePathComparison(db)
        applyLibraryDbSchema(db, 0)
        db.exec(
          "INSERT INTO library_nodes(uuid,dir_name,node_type) VALUES ('p','Friday','setList')"
        )
        db.prepare(
          `INSERT INTO set_items(id, playlist_uuid, file_path, sort_order, created_at_ms)
                  VALUES ('a','p',?,1,0), ('b','p',?,2,0), ('c','p','song.wav',3,0)`
        ).run(file, external)
        db.prepare(
          `INSERT INTO mixtape_items(id, playlist_uuid, file_path, mix_order, info_json, created_at_ms)
                  VALUES ('m','p',?,1,?,0)`
        ).run(file, metadata)
        db.prepare(
          `INSERT INTO song_cache VALUES ('library','song.wav',5,?,?),
                  ('library','stale.wav',5,123,'{}')`
        ).run(stat.mtimeMs, metadata)
        db.prepare('INSERT INTO meta(key, value) VALUES (?, ?)').run(
          SET_BASE_KEY,
          JSON.stringify({
            cueFiles: {
              [cuePathKey(file)]: { signature: cueSignature(stat), hotCues: [{ slot: 1, sec: 2 }] }
            }
          })
        )
      } finally {
        db.close()
      }
      const preview = {
        sourcePath,
        destPath,
        parentPath: path.dirname(destPath),
        folderName: 'Lib',
        sameVolume,
        totalFiles: 4,
        totalBytes: 0
      }
      if (!sameVolume) {
        // 已复制的文件内容相同，但目标卷不能精确保存 mtime。
        await copyLibraryTree(preview)
        await fs.utimes(moved, 1600000000, 1600000000)
      }
      await expect(runLibraryRelocate({ preview })).resolves.toMatchObject({ phase: 'completed' })
      const destStat = await fs.stat(moved)
      const result = new Database(path.join(destPath, dbName), { readonly: true })
      try {
        registerFilePathComparison(result)
        expect(result.pragma('quick_check', { simple: true })).toBe('ok')
        expect(result.prepare('SELECT file_path FROM set_items ORDER BY id').all()).toEqual([
          { file_path: moved },
          { file_path: external },
          { file_path: 'song.wav' }
        ])
        const info = JSON.stringify({ filePath: moved, comment: file })
        expect(result.prepare('SELECT file_path, info_json FROM mixtape_items').get()).toEqual({
          file_path: moved,
          info_json: info
        })
        expect(
          result.prepare('SELECT mtime_ms, info_json FROM song_cache ORDER BY file_path').all()
        ).toEqual([
          { mtime_ms: destStat.mtimeMs, info_json: info },
          { mtime_ms: 123, info_json: '{}' }
        ])
        const row = result
          .prepare<{ value: string }>('SELECT value FROM meta WHERE key=?')
          .get(SET_BASE_KEY)!
        expect(JSON.parse(row.value).cueFiles).toEqual({
          [cuePathKey(moved)]: { signature: cueSignature(destStat), hotCues: [{ slot: 1, sec: 2 }] }
        })
      } finally {
        result.close()
      }
    }
  )

  it('等正在收尾的同步和歌单核对退出才关闭数据库，放弃后恢复后台访问', async () => {
    let finishSync!: () => void
    const sync = enqueueCloudWork(
      () =>
        new Promise<void>((resolve) => {
          finishSync = resolve
        })
    )
    beginRelocateAbortSignal()
    const preparation = prepareLibraryRuntimeForRelocate()
    await Promise.resolve()
    expect(isLibraryRelocatePendingOrActive()).toBe(true)
    expect(fixture.cancelSet).toHaveBeenCalledOnce()
    expect(fixture.cancelCurated).toHaveBeenCalledOnce()
    expect(fixture.closeDb).not.toHaveBeenCalled()
    finishSync()
    await Promise.all([sync, preparation])
    expect(fixture.drainVerifications).toHaveBeenCalledBefore(fixture.closeDb)
    expect(fixture.closeDb).toHaveBeenCalledOnce()
    expect(fixture.resumeTasks).not.toHaveBeenCalled()
    await abortLibraryRelocate()
    expect(fixture.resumeTasks).toHaveBeenCalledOnce()
    expect(isLibraryRelocatePendingOrActive()).toBe(false)
  })

  it('目标数据库更新失败时回滚路径，并保留原库和恢复记录', async () => {
    const dbName = 'FRKB.database.sqlite'
    const file = path.join(sourcePath, 'track.wav')
    const db = new Database(path.join(sourcePath, dbName))
    try {
      registerFilePathComparison(db)
      applyLibraryDbSchema(db, 0)
      db.exec("INSERT INTO library_nodes(uuid,dir_name,node_type) VALUES ('p','Friday','setList')")
      db.prepare(
        `INSERT INTO set_items(id, playlist_uuid, file_path, sort_order, created_at_ms)
                  VALUES ('a','p',?,1,0)`
      ).run(file)
      db.exec(`INSERT INTO playlist_view_snapshot VALUES ('p','library',1,'',0,'[]','[]',0,0);
        CREATE TRIGGER reject_delete BEFORE DELETE ON playlist_view_snapshot
        BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`)
    } finally {
      db.close()
    }
    await copyLibraryTree({ sourcePath, destPath })
    await writeJournal('switching')
    await expect(autoFinishPendingRelocate()).rejects.toThrow('simulated failure')
    expect(await fs.readFile(file, 'utf8')).toBe('good')
    expect(await readLibraryRelocateJournal()).not.toBeNull()
    const target = new Database(path.join(destPath, dbName), { readonly: true })
    try {
      expect(target.prepare('SELECT file_path FROM set_items').get()).toEqual({ file_path: file })
    } finally {
      target.close()
    }
  })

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
