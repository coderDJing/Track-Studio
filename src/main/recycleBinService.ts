import { statIfPresent } from './fileStat'
import { checkRecycleBinFile, unlinkRecycleBinFile } from './services/recycleBinFile'
import { readAudioFileVersion } from './services/audioCopyIdentity'
import type { Stats } from 'node:fs'
import path = require('path')
import fs = require('fs-extra')
import store from './store'
import { getCoreFsDirName, mapRendererPathToFsPath, resolveLibraryPath } from './utils'
import { log } from './log'
import {
  listRecycleBinRecords,
  getRecycleBinRecord,
  upsertRecycleBinRecord,
  deleteRecycleBinRecord,
  type RecycleBinRecord
} from './recycleBinDb'
import {
  clearTrackCache,
  findSongListRoot,
  purgeCoverCacheForTrack,
  transferTrackCoreCache,
  transferTrackCaches
} from './services/cacheMaintenance'
import { findSongListRootByPath } from './libraryTreeDb'
import { stampPlaylistSongsAddedAt } from './services/playlistAddedAt'
import {
  findCuratedSyncFileByAbsPath,
  notifyCuratedFilePathChanged
} from './curatedLibrarySync/identityDb'
import {
  absToLibraryRelative,
  getCuratedLibraryAbsRoot,
  isPathInside,
  sameAbsPath,
  toPosixRelative
} from './curatedLibrarySync/paths'
import { notifyLibraryFsChanged } from './libraryTreeWatcher'
import { invalidateKeyAnalysisCache } from './services/keyAnalysisQueue'
import { removeIgnoresForAbsolutePaths } from './services/collectionHealth/store'
import { listMixtapeItemsByFilePath, replaceMixtapeFilePath } from './mixtapeDb'
import { replaceMixtapeStemAssetFilePath } from './mixtapeStemDb'
import { updateSetItemFilePathReferences } from './setListDb'
import { remapTrackVersionFile } from './services/trackVersions'
import { runPlaybackAwareBackgroundFileIo } from './services/playbackForegroundActivity'
import { moveFileWithoutOverwrite } from './services/moveFileWithoutOverwrite'
import { getLibraryDb } from './libraryDb'
import { getMixtapeVaultRootAbs } from './services/libraryStemAssetStorage'
import {
  captureRecyclePlaylistUuid,
  resolveRecycleRestoreTarget
} from './services/recycleRestoreTarget'
import { resolveUniqueRecycleFileName } from './services/recycleFileName'
import {
  enqueueRecycleBinCacheTransfer,
  waitForRecycleBinCacheTransfers
} from './services/recycleBinCacheTransferQueue'

type RecycleBinSourceType = 'external' | 'import_dedup' | 'unknown'

type RecycleBinMoveOptions = {
  originalPlaylistPath?: string | null
  sourceType?: RecycleBinSourceType | string | null
  deletedAtMs?: number
  originalFileName?: string | null
  fileId?: string | null
  contentSha256?: string | null
  contentSize?: number | null
  deferDerivedCacheTransfer?: boolean
  /**
   * 推迟写入回收站记录：调用方（如成批删歌）收集 `pendingRecycleBinRecord` 后统一
   * `upsertRecycleBinRecords`，把每首歌一次 SQLite 提交压成一次。
   */
  deferRecycleBinRecord?: boolean
  /**
   * 按目录缓存 `findSongListRoot` 的结果。成批删歌时同一目录会被解析 N 次，而每解析一次
   * 都要沿库树做几次同步 SQLite 查询（见 cacheMaintenance.findSongListRoot）。只应在单次
   * 批量操作内复用，跨批次缓存会在歌单被移动/改名后给出过期结果。
   */
  listRootByDirCache?: Map<string, string | null>
  /** Run the caller's review checks once the file operation can actually start. */
  verifySource?: () => Promise<{ stat: Stats; beforeUnlink(): Promise<void> }>
}

export type RecycleBinMoveResult = {
  status: 'moved' | 'skipped' | 'failed'
  srcPath: string
  destPath?: string
  destRelativePath?: string
  error?: string
  /** 仅在 `deferRecycleBinRecord` 为真时出现，等待调用方批量落库。 */
  pendingRecycleBinRecord?: RecycleBinRecord
}

type RecycleBinRestoreResult = {
  status: 'restored' | 'missing_playlist' | 'missing_record' | 'missing_file' | 'failed'
  srcPath: string
  destPath?: string
  error?: string
  playlistPath?: string | null
  libraryUpdateFailed?: boolean
  renamed?: boolean
}

type RecordLookup = { record: RecycleBinRecord | null; recordKey: string | null }
type ErrorLike = { code?: unknown; message?: unknown }

type PermanentDeleteFileOptions = {
  recordLookup?: RecordLookup
  referencedMixtapePath?: string | null
  deferRecordDelete?: boolean
  expectedVersion?: string
}

const UNIQUE_MOVE_MAX_ATTEMPTS = 64

export type MixtapeMissingResolveSource = 'recycle_bin' | 'mixtape_vault'

type MixtapeMissingResolveResult = {
  resolvedPath: string
  source: MixtapeMissingResolveSource
}

function getLibraryRootAbs(): string | null {
  const root = store.databaseDir
  if (!root) return null
  return path.join(root, 'library')
}

export function getRecycleBinRootAbs(): string | null {
  const libraryRoot = getLibraryRootAbs()
  if (!libraryRoot) return null
  return path.join(libraryRoot, getCoreFsDirName('RecycleBin'))
}

export { getMixtapeVaultRootAbs }

function normalizePathForCompare(value: string): string {
  const normalized = path.resolve(String(value || ''))
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function normalizeRelativePathForCompare(value: string): string {
  const normalized = path.normalize(String(value || '')).replace(/\\/g, '/')
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function normalizeNameForCompare(value: string): string {
  const normalized = String(value || '').trim()
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

export function resolvePortableLibraryPath(libraryRoot: string, recordPath: string): string | null {
  const normalized = String(recordPath || '').trim()
  if (!libraryRoot || !normalized) return null
  if (path.isAbsolute(normalized)) return normalized
  if (path.win32.isAbsolute(normalized) || path.posix.isAbsolute(normalized)) return null
  const posix = toPosixRelative(normalized)
  if (!posix) return null
  const absPath = path.resolve(libraryRoot, ...posix.split('/'))
  return isPathInside(absPath, libraryRoot) ? absPath : null
}

export function resolveRecycleBinRecordAbsPath(recordPath: string): string | null {
  const libraryRoot = getLibraryRootAbs()
  if (!libraryRoot) return null
  return resolvePortableLibraryPath(libraryRoot, recordPath)
}

function getRecordAbsPath(record: RecycleBinRecord): string | null {
  if (path.isAbsolute(record.filePath)) return record.filePath
  return resolveRecycleBinRecordAbsPath(record.filePath)
}

export function toLibraryRelativePath(absPath: string): string | null {
  return absToLibraryRelative(absPath)
}

export function normalizeRendererPlaylistPath(rendererPath: string): string | null {
  if (!rendererPath) return null
  const libraryRoot = getLibraryRootAbs()
  if (!libraryRoot) return null
  const mapped = mapRendererPathToFsPath(rendererPath)
  let absPath = ''
  try {
    absPath = path.isAbsolute(mapped) ? mapped : resolveLibraryPath(rendererPath).absPath
  } catch {
    return null
  }
  return absToLibraryRelative(absPath)
}

async function resolveOriginalPlaylistPathForFile(filePath: string): Promise<string | null> {
  const libraryRoot = getLibraryRootAbs()
  if (!libraryRoot || !filePath) return null
  try {
    const listRoot = await findSongListRootByPath(path.dirname(filePath))
    if (listRoot) {
      const rel = path.relative(libraryRoot, listRoot)
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return toPosixRelative(rel)
    }
  } catch {}
  const fallback = path.relative(libraryRoot, path.dirname(filePath))
  if (!fallback || fallback.startsWith('..') || path.isAbsolute(fallback)) return null
  return toPosixRelative(fallback)
}

export function isInRecycleBinAbsPath(absPath: string): boolean {
  const recycleRoot = getRecycleBinRootAbs()
  if (!recycleRoot || !absPath) return false
  return isPathInside(absPath, recycleRoot)
}

function parseRenameSeed(baseName: string): { stem: string; index: number | null } {
  const match = String(baseName).match(/^(.*?)(?:\s*\((\d+)\))?$/)
  if (!match) return { stem: baseName, index: null }
  const stem = match[1] ? String(match[1]).trimEnd() : ''
  const index = match[2] ? Number(match[2]) : null
  return { stem: stem || baseName, index: Number.isFinite(index) ? index : null }
}

function resolveRecordByPath(filePath: string): RecordLookup {
  if (!filePath) return { record: null, recordKey: null }
  const rel = toLibraryRelativePath(filePath)
  if (rel) {
    const rec = getRecycleBinRecord(rel)
    if (rec) return { record: rec, recordKey: rel }
  }
  const direct = getRecycleBinRecord(filePath)
  if (direct) return { record: direct, recordKey: filePath }
  return { record: null, recordKey: rel || filePath }
}

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message
  const maybeError = error && typeof error === 'object' ? (error as ErrorLike) : null
  return String(maybeError?.message || error || '')
}

function isDestinationAlreadyExistsError(error: unknown): boolean {
  const maybeError = error && typeof error === 'object' ? (error as ErrorLike) : null
  const code = String(maybeError?.code || '').toUpperCase()
  if (code === 'EEXIST') return true
  return /dest already exists/i.test(getErrorMessage(error))
}

async function moveFileToUniqueDestination(
  srcPath: string,
  destDir: string,
  desiredName: string,
  move: (source: string, target: string) => Promise<void> = (source, target) =>
    fs.move(source, target, { overwrite: false })
): Promise<string> {
  const sanitizedName =
    path.basename((desiredName || path.basename(srcPath)).trim()) || path.basename(srcPath)
  const directDestPath = path.join(destDir, sanitizedName)
  if (normalizePathForCompare(srcPath) === normalizePathForCompare(directDestPath)) {
    return directDestPath
  }

  for (let attempt = 0; attempt < UNIQUE_MOVE_MAX_ATTEMPTS; attempt += 1) {
    const targetName = await resolveUniqueRecycleFileName(destDir, sanitizedName)
    const destPath = path.join(destDir, targetName)
    try {
      await runPlaybackAwareBackgroundFileIo(
        'recycle-bin:fs-move',
        {
          srcPath,
          destPath
        },
        () => move(srcPath, destPath),
        { priority: 'foreground' }
      )
      return destPath
    } catch (error) {
      if (!isDestinationAlreadyExistsError(error) || !(await statIfPresent(srcPath))) {
        throw error
      }
    }
  }

  throw new Error('unable to allocate unique destination path')
}

export function syncMixtapeFilePathReference(fromPath: string, toPath: string): number {
  const sourcePath = typeof fromPath === 'string' ? fromPath.trim() : ''
  const targetPath = typeof toPath === 'string' ? toPath.trim() : ''
  if (!sourcePath || !targetPath) return 0
  if (normalizePathForCompare(sourcePath) === normalizePathForCompare(targetPath)) return 0
  const result = replaceMixtapeFilePath(sourcePath, targetPath)
  const libraryRoot = getLibraryRootAbs()
  if (libraryRoot) {
    replaceMixtapeStemAssetFilePath({
      libraryRoot,
      oldFilePath: sourcePath,
      newFilePath: targetPath
    })
  }
  return result.updated
}

function syncSetFilePathReference(fromPath: string, toPath: string): number {
  const sourcePath = typeof fromPath === 'string' ? fromPath.trim() : ''
  const targetPath = typeof toPath === 'string' ? toPath.trim() : ''
  if (!sourcePath || !targetPath) return 0
  if (normalizePathForCompare(sourcePath) === normalizePathForCompare(targetPath)) return 0
  return updateSetItemFilePathReferences(sourcePath, targetPath)
}

async function resolveMissingFromRecycleBin(missingPath: string): Promise<string | null> {
  const libraryRoot = getLibraryRootAbs()
  if (!libraryRoot || !missingPath) return null
  const records = listRecycleBinRecords()
  if (!records.length) return null

  const targetAbs = normalizePathForCompare(missingPath)
  const targetBaseName = normalizeNameForCompare(path.basename(missingPath))
  const targetRel = toLibraryRelativePath(missingPath)
  const targetRelNormalized = targetRel ? normalizeRelativePathForCompare(targetRel) : ''
  const targetDirRelNormalized = targetRel
    ? normalizeRelativePathForCompare(path.dirname(targetRel))
    : ''

  const candidates: Array<{ absPath: string; score: number; deletedAtMs: number }> = []
  for (const record of records) {
    const recordPath = typeof record.filePath === 'string' ? record.filePath.trim() : ''
    if (!recordPath) continue
    const absPath = getRecordAbsPath(record)
    if (!absPath) continue
    if (!(await fs.pathExists(absPath))) continue

    let score = 0
    const recordAbsNormalized = normalizePathForCompare(absPath)
    if (recordAbsNormalized === targetAbs) score += 240

    const recordFileName = normalizeNameForCompare(path.basename(recordPath))
    const originalFileName = normalizeNameForCompare(record.originalFileName || '')
    if (originalFileName && originalFileName === targetBaseName) score += 120
    if (recordFileName && recordFileName === targetBaseName) score += 80

    const originalPlaylistPath = record.originalPlaylistPath
      ? normalizeRelativePathForCompare(record.originalPlaylistPath)
      : ''
    if (targetDirRelNormalized && originalPlaylistPath === targetDirRelNormalized) {
      score += 60
    }
    if (targetRelNormalized && originalPlaylistPath && originalFileName) {
      const rebuilt = normalizeRelativePathForCompare(
        path.join(record.originalPlaylistPath || '', record.originalFileName || '')
      )
      if (rebuilt === targetRelNormalized) score += 180
    }

    if (score <= 0) continue
    candidates.push({
      absPath,
      score,
      deletedAtMs: Number(record.deletedAtMs) || 0
    })
  }

  if (!candidates.length) return null
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    return b.deletedAtMs - a.deletedAtMs
  })
  return candidates[0]?.absPath || null
}

async function resolveMissingFromMixtapeVault(missingPath: string): Promise<string | null> {
  const vaultRoot = getMixtapeVaultRootAbs()
  if (!vaultRoot || !missingPath) return null
  if (!(await fs.pathExists(vaultRoot))) return null

  const targetFileName = path.basename(missingPath)
  if (targetFileName) {
    const exactPath = path.join(vaultRoot, targetFileName)
    if (await fs.pathExists(exactPath)) return exactPath
  }

  const targetExt = path.extname(targetFileName).toLowerCase()
  const targetStem = normalizeNameForCompare(
    parseRenameSeed(path.basename(targetFileName, targetExt)).stem
  )
  const targetName = normalizeNameForCompare(targetFileName)

  let entries: fs.Dirent[] = []
  try {
    entries = await fs.readdir(vaultRoot, { withFileTypes: true })
  } catch {
    return null
  }
  const candidates: Array<{ absPath: string; score: number; mtimeMs: number }> = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const absPath = path.join(vaultRoot, entry.name)
    const ext = path.extname(entry.name).toLowerCase()
    const stem = normalizeNameForCompare(parseRenameSeed(path.basename(entry.name, ext)).stem)
    const nameNormalized = normalizeNameForCompare(entry.name)

    let score = 0
    if (nameNormalized && nameNormalized === targetName) score += 220
    if (targetExt && ext === targetExt) score += 40
    if (targetStem && stem === targetStem) score += 130
    if (score <= 0) continue

    const stat = await fs.stat(absPath).catch(() => null)
    candidates.push({
      absPath,
      score,
      mtimeMs: stat && Number.isFinite(stat.mtimeMs) ? stat.mtimeMs : 0
    })
  }
  if (!candidates.length) return null
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    return b.mtimeMs - a.mtimeMs
  })
  return candidates[0]?.absPath || null
}

export async function resolveMissingMixtapeFilePath(
  missingPath: string
): Promise<MixtapeMissingResolveResult | null> {
  const normalizedPath = typeof missingPath === 'string' ? missingPath.trim() : ''
  if (!normalizedPath) return null
  if (await fs.pathExists(normalizedPath)) {
    return null
  }
  const recyclePath = await resolveMissingFromRecycleBin(normalizedPath)
  if (recyclePath) {
    return {
      resolvedPath: recyclePath,
      source: 'recycle_bin'
    }
  }
  const vaultPath = await resolveMissingFromMixtapeVault(normalizedPath)
  if (vaultPath) {
    return {
      resolvedPath: vaultPath,
      source: 'mixtape_vault'
    }
  }
  return null
}

async function moveReferencedMixtapeFileToVault(
  srcPath: string,
  preferredName?: string | null
): Promise<{ moved: boolean; destPath?: string; error?: string }> {
  const sourcePath = typeof srcPath === 'string' ? srcPath.trim() : ''
  if (!sourcePath) return { moved: false, error: 'invalid source path' }
  const vaultRoot = getMixtapeVaultRootAbs()
  if (!vaultRoot) return { moved: false, error: 'vault root unavailable' }
  const sourceStat = await statIfPresent(sourcePath)
  if (!sourceStat) {
    return { moved: false, error: 'source file missing' }
  }
  await fs.ensureDir(vaultRoot)
  const desiredNameRaw =
    (preferredName || path.basename(sourcePath)).trim() || path.basename(sourcePath)
  const desiredName = path.basename(desiredNameRaw)
  const destPath = await moveFileToUniqueDestination(sourcePath, vaultRoot, desiredName)
  try {
    invalidateKeyAnalysisCache([sourcePath, destPath])
  } catch {}
  syncMixtapeFilePathReference(sourcePath, destPath)
  syncSetFilePathReference(sourcePath, destPath)
  remapTrackVersionFile(sourcePath, destPath)
  await transferTrackCaches({
    fromRoot: getRecycleBinRootAbs(),
    toRoot: vaultRoot,
    fromPath: sourcePath,
    toPath: destPath,
    fromStat: { size: sourceStat.size, mtimeMs: sourceStat.mtimeMs }
  }).catch((error) => {
    log.error('[recycleBin] transfer analysis to mixtape vault failed', {
      sourcePath,
      destPath,
      error
    })
  })
  return { moved: true, destPath }
}

/**
 * `findSongListRoot` 的按目录记忆化包装。仅在传入 cache 时生效，且只在该次批量操作内
 * 复用；不传则保持原来的逐次解析行为。
 */
const resolveSourceListRootCached = async (
  dir: string,
  cache?: Map<string, string | null>
): Promise<string | null> => {
  if (!cache) return await findSongListRoot(dir)
  const key = process.platform === 'win32' ? dir.toLowerCase() : dir
  if (cache.has(key)) return cache.get(key) ?? null
  const resolved = await findSongListRoot(dir)
  cache.set(key, resolved)
  return resolved
}

export async function moveFileToRecycleBin(
  srcPath: string,
  options: RecycleBinMoveOptions = {}
): Promise<RecycleBinMoveResult> {
  const recycleRoot = getRecycleBinRootAbs()
  const libraryRoot = getLibraryRootAbs()
  if (!recycleRoot || !libraryRoot || !srcPath) {
    return { status: 'failed', srcPath, error: 'recycle bin root unavailable' }
  }
  if (options.verifySource && isPathInside(srcPath, recycleRoot))
    return { status: 'skipped', srcPath }
  const sourceListRoot = await resolveSourceListRootCached(
    path.dirname(srcPath),
    options.listRootByDirCache
  )
  const fromCurated = isPathInside(srcPath, getCuratedLibraryAbsRoot())
  let movedTo: string | undefined
  try {
    if (!(await statIfPresent(srcPath))) {
      return { status: 'skipped', srcPath }
    }
    await fs.ensureDir(recycleRoot)
    const originalFileName = options.originalFileName || path.basename(srcPath)
    const hasOriginalPlaylistPath = Object.prototype.hasOwnProperty.call(
      options,
      'originalPlaylistPath'
    )
    const originalPlaylistPath = hasOriginalPlaylistPath
      ? (options.originalPlaylistPath ?? null)
      : await resolveOriginalPlaylistPathForFile(srcPath)
    const originalPlaylistUuid = await captureRecyclePlaylistUuid(
      path.dirname(libraryRoot),
      originalPlaylistPath
    ).catch(() => null)
    const verifySource = options.verifySource
    const destPath = await moveFileToUniqueDestination(
      srcPath,
      recycleRoot,
      originalFileName,
      verifySource
        ? async (source, target) => {
            const { stat, beforeUnlink } = await verifySource()
            await moveFileWithoutOverwrite(source, target, stat, beforeUnlink)
          }
        : undefined
    )
    movedTo = destPath
    const cacheTransferParams = {
      fromRoot: sourceListRoot,
      toRoot: recycleRoot,
      fromPath: srcPath,
      toPath: destPath
    }
    const deferredCacheContext = options.deferDerivedCacheTransfer
      ? await transferTrackCoreCache(cacheTransferParams).catch(() => null)
      : null
    if (!options.deferDerivedCacheTransfer) {
      try {
        await runPlaybackAwareBackgroundFileIo(
          'recycle-bin:transfer-track-caches',
          {
            srcPath,
            destPath
          },
          () => transferTrackCaches(cacheTransferParams),
          { priority: 'foreground' }
        )
      } catch {}
    }
    try {
      invalidateKeyAnalysisCache([srcPath, destPath])
    } catch {}
    const rel = toLibraryRelativePath(destPath)
    if (!rel) {
      return { status: 'failed', srcPath, destPath, error: 'invalid recycle bin path' }
    }
    const identity = findCuratedSyncFileByAbsPath(srcPath)
    const recycleBinRecord = {
      filePath: rel,
      deletedAtMs: options.deletedAtMs ?? Date.now(),
      originalPlaylistPath,
      originalPlaylistUuid,
      originalFileName: originalFileName ?? null,
      sourceType: options.sourceType ?? null,
      fileId: options.fileId || identity?.fileId || null,
      contentSha256: options.contentSha256 || identity?.contentSha256 || null,
      contentSize: options.contentSize ?? identity?.contentSize ?? null
    }
    const pendingRecycleBinRecord = options.deferRecycleBinRecord ? recycleBinRecord : undefined
    if (!pendingRecycleBinRecord) {
      upsertRecycleBinRecord(recycleBinRecord)
    }
    syncMixtapeFilePathReference(srcPath, destPath)
    remapTrackVersionFile(srcPath, destPath, { replaceDestination: true })
    try {
      notifyCuratedFilePathChanged(srcPath, destPath)
    } catch {}
    if (fromCurated) {
      try {
        notifyLibraryFsChanged(destPath)
      } catch {}
    }
    if (deferredCacheContext) {
      void enqueueRecycleBinCacheTransfer(cacheTransferParams, deferredCacheContext)
    }
    try {
      removeIgnoresForAbsolutePaths([srcPath])
    } catch (error) {
      log.error('[recycleBin] clear collection health ignores failed', { srcPath, error })
    }
    return {
      status: 'moved',
      srcPath,
      destPath,
      destRelativePath: rel,
      pendingRecycleBinRecord
    }
  } catch (error) {
    log.error('[recycleBin] move failed', { srcPath, error })
    return {
      status: 'failed',
      srcPath,
      ...(movedTo ? { destPath: movedTo } : {}),
      error: getErrorMessage(error)
    }
  }
}

const restoringPaths = new Set<string>()

export async function restoreRecycleBinFile(
  filePath: string,
  options: { targetPlaylistUuid?: string } = {}
): Promise<RecycleBinRestoreResult> {
  if (!filePath) return { status: 'missing_record', srcPath: filePath }
  const dbRoot = store.databaseDir
  const db = getLibraryDb()
  const recycleRoot = getRecycleBinRootAbs()
  if (!recycleRoot || !dbRoot || !db) {
    return { status: 'failed', srcPath: filePath, error: 'recycle bin root unavailable' }
  }
  const { record, recordKey } = resolveRecordByPath(filePath)
  if (!record || !recordKey) return { status: 'missing_record', srcPath: filePath }
  const srcPath = path.isAbsolute(filePath)
    ? filePath
    : resolveRecycleBinRecordAbsPath(record.filePath)
  if (!srcPath) return { status: 'missing_file', srcPath: filePath }
  const key = normalizePathForCompare(srcPath)
  if (restoringPaths.has(key))
    return { status: 'failed', srcPath, error: 'RECYCLE_BIN_RESTORE_BUSY' }
  restoringPaths.add(key)

  const sameLibrary = () => dbRoot === store.databaseDir && db === getLibraryDb()
  const assertCurrentRecord = () => {
    if (!sameLibrary()) throw new Error('RECYCLE_BIN_RESTORE_CONTEXT_CHANGED')
    const current = getRecycleBinRecord(recordKey)
    if (
      current?.deletedAtMs !== record.deletedAtMs ||
      current?.originalPlaylistPath !== record.originalPlaylistPath ||
      current?.originalPlaylistUuid !== record.originalPlaylistUuid
    )
      throw new Error('RECYCLE_BIN_RESTORE_RECORD_CHANGED')
  }
  try {
    await waitForRecycleBinCacheTransfers([srcPath])
    assertCurrentRecord()
    const sourceStat = await checkRecycleBinFile(srcPath, recycleRoot)
    if (!sourceStat) {
      assertCurrentRecord()
      deleteRecycleBinRecord(recordKey, record.deletedAtMs)
      return { status: 'missing_file', srcPath }
    }
    const target = await resolveRecycleRestoreTarget({
      record,
      dbRoot,
      recycleRoot,
      targetPlaylistUuid: options.targetPlaylistUuid
    })
    if (!target)
      return { status: 'missing_playlist', srcPath, playlistPath: record.originalPlaylistPath }
    const assertTarget = async () => {
      assertCurrentRecord()
      if (!(await target.verify())) throw new Error('RECYCLE_BIN_RESTORE_PLAYLIST_CHANGED')
      assertCurrentRecord()
    }
    const desiredName = record.originalFileName || path.basename(srcPath)
    const destPath = await moveFileToUniqueDestination(
      srcPath,
      target.directory,
      desiredName,
      async (source, destination) => {
        await assertTarget()
        if (!(await checkRecycleBinFile(srcPath, recycleRoot)))
          throw new Error('RECYCLE_BIN_RESTORE_SOURCE_CHANGED')
        await moveFileWithoutOverwrite(source, destination, sourceStat, assertTarget)
      }
    )
    const result: RecycleBinRestoreResult = {
      status: 'restored',
      srcPath,
      destPath,
      playlistPath: target.playlistPath,
      renamed: path.basename(destPath) !== path.basename(desiredName)
    }
    if (!sameLibrary()) return { ...result, libraryUpdateFailed: true }
    if (!deleteRecycleBinRecord(recordKey, record.deletedAtMs)) result.libraryUpdateFailed = true
    const refresh = async (operation: () => unknown) => {
      try {
        if (!sameLibrary()) throw new Error('RECYCLE_BIN_RESTORE_CONTEXT_CHANGED')
        await operation()
      } catch (error) {
        result.libraryUpdateFailed = true
        log.error('[recycleBin] could not update library after restoring', {
          srcPath,
          destPath,
          error
        })
      }
    }
    await refresh(() =>
      transferTrackCaches({
        fromRoot: recycleRoot,
        toRoot: target.directory,
        fromPath: srcPath,
        toPath: destPath
      })
    )
    await refresh(() =>
      stampPlaylistSongsAddedAt({ listRoot: target.directory, filePaths: [destPath] })
    )
    await refresh(() => syncMixtapeFilePathReference(srcPath, destPath))
    await refresh(() => syncSetFilePathReference(srcPath, destPath))
    await refresh(() => remapTrackVersionFile(srcPath, destPath, { replaceDestination: true }))
    await refresh(() => invalidateKeyAnalysisCache([srcPath, destPath]))
    await refresh(() => notifyCuratedFilePathChanged(srcPath, destPath))
    if (isPathInside(destPath, getCuratedLibraryAbsRoot()))
      await refresh(() => notifyLibraryFsChanged(destPath))
    return result
  } catch (error) {
    log.error('[recycleBin] restore failed', { srcPath, error })
    return { status: 'failed', srcPath, error: getErrorMessage(error) }
  } finally {
    restoringPaths.delete(key)
  }
}

export async function permanentlyDeleteFile(
  filePath: string,
  options: PermanentDeleteFileOptions = {}
): Promise<boolean> {
  if (!filePath) return false
  const { record, recordKey } = options.recordLookup ?? resolveRecordByPath(filePath)
  const libraryRoot = getLibraryRootAbs()
  const srcPath = path.isAbsolute(filePath)
    ? filePath
    : resolveRecycleBinRecordAbsPath(record?.filePath || filePath) || filePath
  const recycleRoot = getRecycleBinRootAbs()
  if (!recycleRoot) return false
  const dbRoot = store.databaseDir
  const removeRecord = () => {
    if (record && recordKey && !options.deferRecordDelete && store.databaseDir === dbRoot) {
      deleteRecycleBinRecord(recordKey, record.deletedAtMs)
    }
  }
  let version: string
  try {
    if (!(await checkRecycleBinFile(srcPath, recycleRoot))) {
      removeRecord()
      return true
    }
    const source = await readAudioFileVersion(srcPath, false)
    if (!source || (options.expectedVersion && source.version !== options.expectedVersion))
      return false
    version = source.version
  } catch (error) {
    log.error('[recycleBin] invalid permanent delete source', { filePath: srcPath, error })
    return false
  }
  await waitForRecycleBinCacheTransfers([srcPath])
  if (store.databaseDir !== dbRoot) return false
  let referencedMixtapePath = options.referencedMixtapePath
  if (referencedMixtapePath === undefined) {
    const mixtapeRefs = listMixtapeItemsByFilePath(srcPath)
    referencedMixtapePath = mixtapeRefs.length > 0 ? srcPath : null
    if (
      !referencedMixtapePath &&
      record?.originalPlaylistPath &&
      record?.originalFileName &&
      libraryRoot
    ) {
      const originalPath = resolveRecycleBinRecordAbsPath(
        `${toPosixRelative(record.originalPlaylistPath)}/${record.originalFileName}`
      )
      if (originalPath && listMixtapeItemsByFilePath(originalPath).length > 0) {
        referencedMixtapePath = originalPath
      }
    }
  }
  if (referencedMixtapePath) {
    try {
      if (!(await checkRecycleBinFile(srcPath, recycleRoot))) {
        removeRecord()
        return true
      }
      if ((await readAudioFileVersion(srcPath, false))?.version !== version) return false
      const moveResult = await moveReferencedMixtapeFileToVault(
        srcPath,
        record?.originalFileName || null
      )
      if (!moveResult.moved) {
        if (moveResult.error === 'source file missing') {
          removeRecord()
          return true
        }
        log.error('[recycleBin] move referenced mixtape file to vault failed', {
          filePath: srcPath,
          error: moveResult.error || 'unknown error'
        })
        return false
      }
      if (referencedMixtapePath !== srcPath && moveResult.destPath) {
        syncMixtapeFilePathReference(referencedMixtapePath, moveResult.destPath)
        syncSetFilePathReference(referencedMixtapePath, moveResult.destPath)
      }
      removeRecord()
      return true
    } catch (error) {
      log.error('[recycleBin] move referenced mixtape file to vault failed', {
        filePath: srcPath,
        error
      })
      return false
    }
  }
  try {
    await unlinkRecycleBinFile(srcPath, recycleRoot, version)
  } catch (error) {
    log.error('[recycleBin] delete file failed', { filePath: srcPath, error })
    return false
  }
  removeRecord()
  try {
    await clearTrackCache(srcPath)
  } catch {}
  if (record?.originalPlaylistPath && record?.originalFileName && libraryRoot) {
    const originalPath = resolveRecycleBinRecordAbsPath(
      `${toPosixRelative(record.originalPlaylistPath)}/${record.originalFileName}`
    )
    if (originalPath && !sameAbsPath(originalPath, srcPath)) {
      try {
        await purgeCoverCacheForTrack(originalPath)
      } catch {}
    }
  }
  remapTrackVersionFile(srcPath, '')
  return true
}
