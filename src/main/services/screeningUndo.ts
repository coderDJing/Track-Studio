import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ScreeningUndoResult } from '../../shared/screeningUndo'
import { scheduleCuratedLibrarySyncIfUnderCurated } from '../cloudSyncScheduler'
import { getCoreFsDirName } from '../coreLibraries'
import { notifyCuratedFilePathChanged } from '../curatedLibrarySync/identityDb'
import {
  absToLibraryRelative,
  getRecycleBinAbsRoot,
  getSetCustodyAbsRoot,
  isPathInside,
  sameAbsPath
} from '../curatedLibrarySync/paths'
import { broadcastSongCartPathsMoved } from '../ipc/songCartHandlers'
import { getLibraryDb, type SqliteDatabase } from '../libraryDb'
import { findSongListRootByPath } from '../libraryTreeDb'
import { beginLibraryTreeWatcherBulkOperation } from '../libraryTreeWatcher'
import { log } from '../log'
import { deleteRecycleBinRecord, getRecycleBinRecord } from '../recycleBinDb'
import { syncMixtapeFilePathReference } from '../recycleBinService'
import { updateSetItemFilePathReferences } from '../setListDb'
import store from '../store'
import { readAudioFileVersion } from './audioCopyIdentity'
import { transferTrackCaches } from './cacheMaintenance'
import { markGlobalSongSearchDirty } from './globalSongSearch'
import { remapKeyAnalysisTrackedPath } from './keyAnalysisQueue'
import { tryBeginLibraryMaintenanceMutation } from './libraryMerge/mutationGate'
import { moveFileWithoutOverwrite } from './moveFileWithoutOverwrite'
import { readImportMemberBatch, restoreImportMember } from './playlistImportBatchStore'
import {
  compactSongListTrackNumbers,
  waitForPlaylistTrackNumberWrites
} from './playlistTrackNumbers'
import { beginPlaylistViewSnapshotMutationByPaths } from './playlistViewSnapshotService'
import { waitForRecycleBinCacheTransfers } from './recycleBinCacheTransferQueue'
import { beginRecycleBinMutation } from './recycleBinMutation'
import { captureRecyclePlaylistUuid } from './recycleRestoreTarget'
import {
  captureScreeningOrder,
  restoreScreeningOrder,
  type ScreeningOrder
} from './screeningUndoOrder'
import { remapTrackVersionFile } from './trackVersions'

type Destination =
  | { kind: 'curated'; uuid: string }
  | { kind: 'recycle'; key: string; deletedAtMs: number }
  | { kind: 'custody' }

type Origin = {
  db: SqliteDatabase
  root: string
  filePath: string
  sourceRoot: string
  memberPath: string
  playlistUuid: string
  order: ScreeningOrder
  importBatch?: string
}

type UndoEntry = Origin & {
  token: string
  removedPath: string
  destination: Destination
  version: string
  dataVersion: string
}

// 只保存本次打开的数据库中最近一首成功筛选的记录。IPC 不能指定要移动的路径。
let last: UndoEntry | undefined
let undoing = false
const sameLibrary = (entry: Origin) =>
  entry.db === getLibraryDb() && sameAbsPath(entry.root, store.databaseDir)

async function verifiedDirectory(root: string, directory: string) {
  const library = path.join(root, 'library')
  if (!isPathInside(directory, library)) return false
  const [canonicalLibrary, canonicalDirectory] = await Promise.all([
    fs.realpath(library),
    fs.realpath(directory)
  ])
  return sameAbsPath(
    canonicalDirectory,
    path.join(canonicalLibrary, path.relative(library, directory))
  )
}

async function playlistId(
  root: string,
  directory: string,
  library: 'FilterLibrary' | 'CuratedLibrary'
) {
  const libraryRoot = path.join(root, 'library')
  if (
    !isPathInside(directory, path.join(libraryRoot, getCoreFsDirName(library))) ||
    !(await verifiedDirectory(root, directory))
  )
    return null
  return captureRecyclePlaylistUuid(root, path.relative(libraryRoot, directory))
}

async function identifySource(root: string, filePath: string) {
  const directory = path.dirname(filePath)
  const sourceRoot = await findSongListRootByPath(directory, root)
  if (!sourceRoot) return
  // 歌单可递归收录子目录。核实歌单标识的同时防止子目录被替换成指向库外的链接。
  if (!sameAbsPath(directory, sourceRoot) && !(await verifiedDirectory(root, directory))) return
  const playlistUuid = await playlistId(root, sourceRoot, 'FilterLibrary')
  if (!playlistUuid) return
  const memberPath = path.relative(sourceRoot, filePath).split(path.sep).join('/')
  return { sourceRoot, playlistUuid, memberPath }
}

async function identifyDestination(
  origin: Origin,
  moved: string
): Promise<Destination | undefined> {
  const directory = path.dirname(moved)
  const recycled = getRecycleBinAbsRoot()
  const custody = getSetCustodyAbsRoot()
  if (recycled && sameAbsPath(directory, recycled)) {
    const key = absToLibraryRelative(moved)
    const record = key && getRecycleBinRecord(key)
    if (!key || !record || !(await verifiedDirectory(origin.root, directory))) return
    if (record.originalPlaylistUuid && record.originalPlaylistUuid !== origin.playlistUuid) return
    return { kind: 'recycle', key, deletedAtMs: record.deletedAtMs }
  }
  if (custody && sameAbsPath(directory, custody)) {
    if (await verifiedDirectory(origin.root, directory)) return { kind: 'custody' }
    return
  }
  const uuid = await playlistId(origin.root, directory, 'CuratedLibrary')
  if (uuid) return { kind: 'curated', uuid }
}

export async function captureScreeningUndo(filePath: string, trackNumber?: number) {
  const db = getLibraryDb()
  const root = store.databaseDir
  if (!db || !root || typeof filePath !== 'string' || !path.isAbsolute(filePath)) return
  try {
    const source = await identifySource(root, filePath)
    if (!source) return
    const order = await captureScreeningOrder(source.sourceRoot, filePath, trackNumber)
    const importBatch = readImportMemberBatch(db, source.playlistUuid, source.memberPath)
    const origin = { db, root, filePath, ...source, order, importBatch }
    if (!sameLibrary(origin)) return
    return origin
  } catch (error) {
    log.error('[screening] could not capture original playlist position', error)
    return
  }
}

export async function rememberScreeningUndo(origin: Origin | undefined, moved: string | undefined) {
  if (!origin || !moved || !sameLibrary(origin)) return
  last = undefined
  try {
    const destination = await identifyDestination(origin, moved)
    const version = await readAudioFileVersion(moved, false)
    if (!destination || !version || !sameLibrary(origin)) return
    last = {
      ...origin,
      token: randomUUID(),
      destination,
      removedPath: moved,
      version: version.version,
      dataVersion: version.dataVersion
    }
    return last.token
  } catch (error) {
    log.error('[screening] could not identify moved file', error)
    return
  }
}

class ScreeningFileChanged extends Error {}

async function verifyEntry(entry: UndoEntry, linked: boolean) {
  const { removedPath, filePath, destination, root } = entry
  if (entry !== last || !sameLibrary(entry)) throw new ScreeningFileChanged()
  const [source, current, version] = await Promise.all([
    identifySource(root, filePath),
    identifyDestination(entry, removedPath),
    readAudioFileVersion(removedPath, false)
  ])
  if (
    entry !== last ||
    !sameLibrary(entry) ||
    source?.playlistUuid !== entry.playlistUuid ||
    !sameAbsPath(source.sourceRoot, entry.sourceRoot) ||
    current?.kind !== destination.kind ||
    (destination.kind === 'curated' &&
      (current.kind !== 'curated' || current.uuid !== destination.uuid)) ||
    (destination.kind === 'recycle' &&
      (current.kind !== 'recycle' || current.deletedAtMs !== destination.deletedAtMs)) ||
    // 创建硬链接会改变 ctime，删除旧路径前仍须核对 inode、大小、修改时间。
    (linked ? version?.dataVersion !== entry.dataVersion : version?.version !== entry.version)
  )
    throw new ScreeningFileChanged()
}

async function refreshAfterUndo(entry: UndoEntry): Promise<ScreeningUndoResult> {
  const { filePath, removedPath, destination, playlistUuid, importBatch } = entry
  const { sourceRoot, memberPath } = entry
  const movedRoot = path.dirname(removedPath)
  const result: ScreeningUndoResult = { ok: true, filePath, removedPath }
  // 文件已移回，某个派生缓存写入失败也要继续刷新其他引用，不能再次移动。
  const refresh = async (update: () => unknown) => {
    if (!sameLibrary(entry)) {
      result.libraryUpdateFailed = true
      return
    }
    try {
      await update()
    } catch (error) {
      result.libraryUpdateFailed = true
      log.error('[screening] could not refresh restored track', error)
    }
  }
  if (destination.kind === 'recycle') {
    await refresh(() => {
      if (!deleteRecycleBinRecord(destination.key, destination.deletedAtMs))
        result.libraryUpdateFailed = true
    })
  }
  await refresh(() => remapKeyAnalysisTrackedPath(removedPath, filePath))
  await refresh(() => syncMixtapeFilePathReference(removedPath, filePath))
  await refresh(() => updateSetItemFilePathReferences(removedPath, filePath))
  await refresh(() => remapTrackVersionFile(removedPath, filePath))
  if (importBatch) {
    await refresh(() => restoreImportMember(entry.db, playlistUuid, memberPath, importBatch))
  }
  await refresh(() => notifyCuratedFilePathChanged(removedPath, filePath))
  await refresh(() =>
    transferTrackCaches({
      fromRoot: movedRoot,
      toRoot: sourceRoot,
      fromPath: removedPath,
      toPath: filePath,
      mode: 'move'
    })
  )
  await refresh(async () => {
    result.playlistTrackNumber = await restoreScreeningOrder(sourceRoot, filePath, entry.order)
  })
  if (destination.kind === 'curated') {
    await refresh(() => compactSongListTrackNumbers(movedRoot))
    await refresh(() => scheduleCuratedLibrarySyncIfUnderCurated([removedPath, filePath]))
  }
  await refresh(() => markGlobalSongSearchDirty('screening:undo'))
  await refresh(() =>
    broadcastSongCartPathsMoved({
      entries: [{ from: removedPath, to: filePath }],
      targetDirPath: path.relative(entry.root, sourceRoot).split(path.sep).join('/')
    })
  )
  return result
}

export async function undoScreening(token: unknown): Promise<ScreeningUndoResult> {
  const entry = last
  if (!entry || token !== entry.token || !sameLibrary(entry))
    return { ok: false, reason: 'expired' }
  if (undoing) return { ok: false, reason: 'failed' }
  undoing = true
  const { filePath, removedPath, destination } = entry
  let release: (() => void) | null = null
  let releaseView: (() => void) | undefined
  let releaseWatcher: (() => void) | undefined
  try {
    const recycle = destination.kind === 'recycle'
    release = recycle ? beginRecycleBinMutation() : tryBeginLibraryMaintenanceMutation()
    if (!release) return { ok: false, reason: 'failed' }
    if (recycle) await waitForRecycleBinCacheTransfers([removedPath])
    await waitForPlaylistTrackNumberWrites(entry.sourceRoot)
    const stat = await fs.lstat(removedPath)
    await verifyEntry(entry, false)
    releaseView = beginPlaylistViewSnapshotMutationByPaths([filePath, removedPath])
    releaseWatcher = beginLibraryTreeWatcherBulkOperation()
    await moveFileWithoutOverwrite(removedPath, filePath, stat, () => verifyEntry(entry, true))
    if (entry === last) last = undefined
    return await refreshAfterUndo(entry)
  } catch (error) {
    if (
      error instanceof ScreeningFileChanged ||
      ['ENOENT', 'ENOTDIR', 'EEXIST'].includes((error as NodeJS.ErrnoException).code || '')
    ) {
      if (entry === last) last = undefined
      return { ok: false, reason: 'changed' }
    }
    log.error('[screening] undo failed', error)
    return { ok: false, reason: 'failed' }
  } finally {
    undoing = false
    releaseWatcher?.()
    releaseView?.()
    release?.()
  }
}
