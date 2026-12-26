import path = require('path')
import fs = require('fs-extra')
import { isMainThread } from 'node:worker_threads'
import store from './store'
import { log } from './log'
import {
  assertRegisteredLibraryMetadataKey,
  LibraryMetadataContractError
} from '../shared/libraryMetadataContracts'
import {
  assertLibraryMergeParticipantCoverage,
  LibraryMergeParticipantContractError
} from './services/libraryMerge/participants'
import { applyLibraryDbSchema } from './libraryDbSchema'
import { runTracedSync } from './services/mainProcessActivityTraceState'
import { mainFilePathKey, registerFilePathComparison } from './filePathComparison'
import {
  ensureImportMemberPathIndex,
  ensureRecycleBinPathIndex,
  ensureCollectionHealthPathIndexes,
  ensureSongCachePathIndexes
} from './libraryCacheDb/songCachePathSql'
import { purgePollutedSetSongFields } from './libraryCacheDb/purgePollutedSetSongFields'

const DB_FILE_NAME = 'FRKB.database.sqlite'
const SCHEMA_VERSION = 39
const FILE_PATH_COMPARISON_SCHEMA_VERSION = 41
export const MAX_SUPPORTED_DATABASE_SCHEMA_VERSION = FILE_PATH_COMPARISON_SCHEMA_VERSION

type SqliteDatabaseCtor = typeof import('better-sqlite3')

export type SqliteDatabase = InstanceType<SqliteDatabaseCtor>
type SqliteRow = Record<string, unknown>

export class DatabaseSchemaVersionError extends Error {
  readonly databasePath: string
  readonly databaseVersion: number
  readonly maximumSupportedVersion: number

  constructor(databasePath: string, databaseVersion: number, maximumSupportedVersion: number) {
    super(
      `曲库版本 ${databaseVersion} 高于当前软件支持上限 ${maximumSupportedVersion}：${databasePath}`
    )
    this.name = 'DatabaseSchemaVersionError'
    this.databasePath = databasePath
    this.databaseVersion = databaseVersion
    this.maximumSupportedVersion = maximumSupportedVersion
  }
}

export class DatabaseSchemaMigrationRequiredError extends Error {
  constructor(
    readonly databasePath: string,
    readonly databaseVersion: number
  ) {
    super(`曲库需要先完成受保护升级：${databasePath}（当前版本 ${databaseVersion}）`)
    this.name = 'DatabaseSchemaMigrationRequiredError'
  }
}

export const isDatabaseSchemaVersionError = (error: unknown): error is DatabaseSchemaVersionError =>
  error instanceof DatabaseSchemaVersionError

const isDatabaseSchemaMigrationRequiredError = (
  error: unknown
): error is DatabaseSchemaMigrationRequiredError =>
  error instanceof DatabaseSchemaMigrationRequiredError

export function isSqliteRow(value: unknown): value is SqliteRow {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

let db: SqliteDatabase | null = null
let dbRoot: string | null = null

const isConfiguredDevDatabase = (dirPath: string): boolean => {
  if (process.env.FRKB_APP_PACKAGED === '1') return false
  const configured = String(process.env.FRKB_DEV_DATABASE_URL || '').trim()
  if (!configured || !dirPath) return false
  const current = path.resolve(dirPath)
  const expected = path.resolve(configured)
  return process.platform === 'win32'
    ? current.toLocaleLowerCase() === expected.toLocaleLowerCase()
    : current === expected
}

function assertStoredMetadataContracts(dbInstance: SqliteDatabase): void {
  const rows = dbInstance.prepare('SELECT key FROM meta ORDER BY key ASC').all() as Array<{
    key?: unknown
  }>
  for (const row of rows) {
    assertRegisteredLibraryMetadataKey(typeof row.key === 'string' ? row.key : '')
  }
}

const readDatabaseSchemaVersion = (dbInstance: SqliteDatabase): number => {
  const value = Number(dbInstance.pragma('user_version', { simple: true }))
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0
}

const assertSupportedDatabaseSchemaVersion = (dbPath: string, userVersion: number): void => {
  if (userVersion > MAX_SUPPORTED_DATABASE_SCHEMA_VERSION) {
    throw new DatabaseSchemaVersionError(dbPath, userVersion, MAX_SUPPORTED_DATABASE_SCHEMA_VERSION)
  }
}

// 只读预检必须发生在任何 WAL、迁移或业务查询之前。
export function assertExistingDatabaseSchemaSupported(dbPath: string): number {
  const normalizedPath = String(dbPath || '').trim()
  if (!normalizedPath) throw new Error('曲库路径不能为空')
  const Database = require('better-sqlite3') as SqliteDatabaseCtor
  const instance = new Database(normalizedPath, { readonly: true, fileMustExist: true })
  registerFilePathComparison(instance)
  try {
    const userVersion = readDatabaseSchemaVersion(instance)
    assertSupportedDatabaseSchemaVersion(normalizedPath, userVersion)
    return userVersion
  } finally {
    instance.close()
  }
}

function createDatabase(dbPath: string): SqliteDatabase {
  const Database = require('better-sqlite3') as SqliteDatabaseCtor
  const instance = new Database(dbPath)
  const userVersion = readDatabaseSchemaVersion(instance)
  try {
    assertSupportedDatabaseSchemaVersion(dbPath, userVersion)
    if (userVersion > 0 && userVersion < SCHEMA_VERSION) {
      throw new DatabaseSchemaMigrationRequiredError(dbPath, userVersion)
    }
  } catch (error) {
    instance.close()
    throw error
  }
  try {
    registerFilePathComparison(instance)
    applyLibraryDbSchema(instance, userVersion)
    // 函数表达式索引需要新运行时。索引和版本一起提交，旧版通过已有版本守卫拒绝写入。
    instance.transaction(() => {
      ensureSongCachePathIndexes(instance)
      ensureCollectionHealthPathIndexes(instance)
      ensureImportMemberPathIndex(instance)
      ensureRecycleBinPathIndex(instance)
      if (userVersion < FILE_PATH_COMPARISON_SCHEMA_VERSION) {
        instance.pragma('user_version = ' + FILE_PATH_COMPARISON_SCHEMA_VERSION)
      }
    })()
    purgePollutedSetSongFields(instance)
    assertLibraryMergeParticipantCoverage(instance)
    if (isConfiguredDevDatabase(path.dirname(dbPath))) {
      assertStoredMetadataContracts(instance)
    }
  } catch (error) {
    try {
      instance.close()
    } catch {}
    throw error
  }
  return instance
}

export function getLibraryDbPath(dirPath: string): string {
  return path.join(dirPath, DB_FILE_NAME)
}

/** 缓存任务使用已初始化的库。连接随任务关闭，由主进程负责迁移和 WAL checkpoint。 */
export async function withLibraryCacheWorkerConnection<T>(
  databaseDir: string,
  task: () => Promise<T>
): Promise<T> {
  if (isMainThread || db) throw new Error('Invalid library cache worker connection state')
  const dbPath = getLibraryDbPath(databaseDir)
  const Database = require('better-sqlite3') as SqliteDatabaseCtor
  const instance = new Database(dbPath, { fileMustExist: true })
  try {
    const version = readDatabaseSchemaVersion(instance)
    assertSupportedDatabaseSchemaVersion(dbPath, version)
    if (version !== MAX_SUPPORTED_DATABASE_SCHEMA_VERSION) {
      throw new DatabaseSchemaMigrationRequiredError(dbPath, version)
    }
    registerFilePathComparison(instance)
    instance.pragma('foreign_keys = ON')
    db = instance
    dbRoot = databaseDir
    return await task()
  } finally {
    db = null
    dbRoot = null
    instance.close()
  }
}

const checkpointWal = (instance: SqliteDatabase): void => {
  runTracedSync('sqlite:wal_checkpoint', () => {
    instance.pragma('wal_checkpoint(TRUNCATE)')
  })
}

// 用于不会成为当前活动库的隔离数据库副本。它复用正式 schema 迁移，但不会读写
// store、切换全局连接或影响正在使用的库。
export function migrateStandaloneLibraryDb(dbPath: string): void {
  const normalizedPath = String(dbPath || '').trim()
  if (!normalizedPath) throw new Error('曲库快照路径不能为空')
  const instance = runTracedSync('sqlite:createDatabase', () => createDatabase(normalizedPath))
  try {
    checkpointWal(instance)
  } finally {
    instance.close()
  }
}

export function initLibraryDb(dirPath: string): SqliteDatabase | null {
  if (!dirPath) return null
  // 已打开的连接直接复用。getLibraryDb 是缓存读写的热路径，不能每次都同步探测磁盘；
  // 在慢盘/后台读取期间，即使目录存在性检查也会阻塞主进程数秒。
  if (
    db &&
    dbRoot &&
    mainFilePathKey(path.resolve(dbRoot)) === mainFilePathKey(path.resolve(dirPath))
  )
    return db
  // 打开既有库不能产生任何文件。启动时设置里可能仍保留一个已被手动删除的库路径；
  // 首次打开/换库仍必须检查，不能把丢失的库误判为可修复的空库。
  const libraryDirPath = path.join(dirPath, 'library')
  if (!fs.pathExistsSync(dirPath) || !fs.pathExistsSync(libraryDirPath)) return null
  try {
    closeLibraryDb()
    db = runTracedSync('sqlite:createDatabase', () => createDatabase(getLibraryDbPath(dirPath)))
    dbRoot = dirPath
    return db
  } catch (error) {
    db = null
    dbRoot = dirPath
    log.error('[sqlite] init failed', error)
    if (
      isDatabaseSchemaVersionError(error) ||
      isDatabaseSchemaMigrationRequiredError(error) ||
      (isConfiguredDevDatabase(dirPath) &&
        (error instanceof LibraryMergeParticipantContractError ||
          error instanceof LibraryMetadataContractError))
    ) {
      throw error
    }
    return null
  }
}

// 注意：初始化失败后，每次调用都会重试（包括完整的迁移流程）。
// 这是故意的设计：用户修复问题后能立即恢复，无需等待重试间隔。
export function getLibraryDb(): SqliteDatabase | null {
  const dir = store.databaseDir || store.settingConfig?.databaseUrl || ''
  if (!dir) return null
  return initLibraryDb(dir)
}

/** 异步任务写回前确认连接仍属于当前库；切换或关闭曲库后不要重新打开旧库。 */
export function isCurrentLibraryDb(instance: SqliteDatabase): boolean {
  return instance === db
}

export function closeLibraryDb(): void {
  if (db) {
    try {
      checkpointWal(db)
    } catch {}
    try {
      db.close()
    } catch {}
  }
  db = null
  dbRoot = null
}

export function getMetaValue(dbInstance: SqliteDatabase, key: string): string | null {
  const row = dbInstance.prepare<{ value: string }>('SELECT value FROM meta WHERE key = ?').get(key)
  return row ? row.value : null
}

export function setMetaValue(dbInstance: SqliteDatabase, key: string, value: string): void {
  const normalizedKey = String(key || '').trim()
  try {
    assertRegisteredLibraryMetadataKey(normalizedKey)
  } catch (error) {
    log.error('[sqlite] unregistered metadata key', error)
    throw error
  }
  dbInstance
    .prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    )
    .run(normalizedKey, value)
}
