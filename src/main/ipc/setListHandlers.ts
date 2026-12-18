import { ipcMain } from 'electron'
import { cuePathKey, cueSignature, readTrackedCueFiles } from '../setLibrarySync/trackedCues'
import path = require('path')
import fs = require('fs-extra')
import { v4 as uuidV4 } from 'uuid'
import { log } from '../log'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import store from '../store'
import { findSetTrackLocations } from '../services/setTrackLocations'
import {
  createLibraryDirectoryCheck,
  readManagedAudioReferences
} from '../services/managedAudioReferences'
import { getSetCustodyDirAbs, resolveSetItemAbsPath } from '../services/setCustody'
import { recycleSetSources, requestedSetRecycleIds } from '../services/setSourceRecycle'
import type { RecycleSourceGuard } from '../services/djSourceRecycleGuard'
import { moveFileWithoutOverwrite } from '../services/moveFileWithoutOverwrite'
import type { SetSourceRecycleRequest } from '../../shared/djSourceRecycle'
import { appendSetCustodyItems } from '../services/appendSetCustodyItems'
import { withSetCustodyProgress } from './setCustodyProgress'
import { registerSetPreflightHandlers } from './setPreflightHandlers'
import { registerSetDeduplicateHandlers } from './setDeduplicateHandlers'
import { registerSetAutoOrderHandlers } from './setAutoOrderHandlers'
import { registerPastedSetHandlers } from './pastedSetHandlers'
import type { SetCustodyAppendPayload } from '../../shared/setCustody'
import { notifyCuratedFilePathChanged } from '../curatedLibrarySync/identityDb'
import { remapTrackVersionFile } from '../services/trackVersions'
import { getCuratedLibraryAbsRoot, isPathInside } from '../curatedLibrarySync/paths'
import { notifyLibraryFsChanged } from '../libraryTreeWatcher'
import { loadLibraryNodes, type LibraryNodeRow } from '../libraryTreeDb'
import { discardStaleAnalysisFields, scanSongList } from '../services/scanSongs'
import { runWithConcurrency } from '../utils'
import {
  combineCurrentSetSongCache,
  loadSetSongCacheCandidates,
  pickCurrentSetSongCache,
  readMissingSetComments,
  setSongCacheLookupKey
} from '../services/setListCachedSongScan'
import { findSongListRoot, transferTrackCaches } from '../services/cacheMaintenance'
import { moveFileToRecycleBin } from '../recycleBinService'
import * as LibraryCacheDb from '../libraryCacheDb'
import { normalizeSongHotCues } from '../../shared/hotCues'
import { toOptionalTrackColorId, toOptionalTrackRating } from '../../shared/trackAttributes'
import { normalizeSongMemoryCues } from '../../shared/memoryCues'
import { hasUsableSongEnergyAnalysis } from '../../shared/songEnergy'
import {
  hasRequiredSongStructureAnalysis,
  hasUsableKeyAnalysis
} from '../../shared/songAnalysisCompleteness'
import { preserveBestAvailableSongStructure } from '../services/songStructureCachePolicy'
import type { ISongInfo } from '../../types/globals'
import { normalizeAddedAtMs } from '../../shared/songAddedAt'
import { normalizeFilePathForComparison } from '../../shared/filePathComparison'
import { isQqPendingPath } from '@shared/qqMusic'
import { isQqSetDownloading } from '../qqMusic/setPending'
import { isNeteasePendingPath, parseNeteasePendingSongId } from '../../shared/netease'
import { buildSetAnalysisSnapshot } from '../services/setAnalysisSnapshot'
import { mergeSetSongGridAnalysis } from '../services/setSongGridAnalysis'
import {
  listSetItemsByPlaylist,
  loadSetOrderBlocks,
  listSetItemsByIds,
  appendSetItems,
  removeSetItemsByIds,
  removeSetItemsByPlaylist,
  reorderSetPlaylistItems,
  countSetItemsByPlaylist,
  countSetItemsByPlaylists,
  findSetItemsByFilePath,
  findSetItemsByFilePaths,
  updateSetItemFilePath,
  updateSetItemAnalysisSnapshot,
  normalizeSetItemOrder,
  type SetItemRecord
} from '../setListDb'

export { SET_CUSTODY_DIR_NAME } from '../services/setCustody'

type SetMappingWithPlaylistName = SetItemRecord & {
  playlistName: string
}

export function normalizeSetFilePathKey(filePath: string): string {
  const trimmed = typeof filePath === 'string' ? filePath.trim() : ''
  if (!trimmed) return ''
  return normalizeFilePathForComparison(path.normalize(trimmed), process.platform === 'win32')
}

function normalizeRequestedFilePaths(filePaths: string[]): string[] {
  const byKey = new Map<string, string>()
  for (const filePath of Array.isArray(filePaths) ? filePaths : []) {
    if (typeof filePath !== 'string') continue
    const trimmed = filePath.trim()
    const key = normalizeSetFilePathKey(trimmed)
    if (!trimmed || !key || byKey.has(key)) continue
    byKey.set(key, trimmed)
  }
  return [...byKey.values()]
}

const hasFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)
const hasPositiveInteger = (value: unknown): value is number =>
  hasFiniteNumber(value) && Math.floor(value) === value && value > 0

const hasCompleteKeyAnalysis = (info: Partial<ISongInfo> | null | undefined) =>
  hasUsableKeyAnalysis(info)

function parseSetItemAnalysisJson(raw: unknown): Partial<ISongInfo> | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as Partial<ISongInfo>
  } catch {
    return null
  }
}

function persistSetAnalysisSnapshotIfChanged(
  item: SetItemRecord,
  snapshot: Record<string, unknown> | null
) {
  const nextJson = snapshot ? JSON.stringify(snapshot) : ''
  if (String(item.analysisJson || '') === nextJson) return
  updateSetItemAnalysisSnapshot(item.id, snapshot)
}

function mergeSetAnalysisFields(target: ISongInfo, source: Partial<ISongInfo> | null): ISongInfo {
  if (!source) return target
  const next = mergeSetSongGridAnalysis({ ...target }, source)
  if (!hasCompleteKeyAnalysis(next) && hasCompleteKeyAnalysis(source)) {
    next.key = source.key as string
    if (hasPositiveInteger(source.keyAnalysisAlgorithmVersion)) {
      next.keyAnalysisAlgorithmVersion = source.keyAnalysisAlgorithmVersion
    }
  }
  if (!hasUsableSongEnergyAnalysis(next) && hasUsableSongEnergyAnalysis(source)) {
    next.energyScore = source.energyScore
    if (hasPositiveInteger(source.energyAlgorithmVersion)) {
      next.energyAlgorithmVersion = source.energyAlgorithmVersion
    }
    next.energyAnalysis = source.energyAnalysis
    if (source.energySourceGridSignature) {
      next.energySourceGridSignature = source.energySourceGridSignature
    }
  }
  preserveBestAvailableSongStructure(next, source)
  if (!Array.isArray(next.hotCues) || next.hotCues.length === 0) {
    const hotCues = normalizeSongHotCues(source.hotCues)
    if (hotCues.length > 0) {
      next.hotCues = hotCues
    }
  }
  if (!Array.isArray(next.memoryCues) || next.memoryCues.length === 0) {
    const memoryCues = normalizeSongMemoryCues(source.memoryCues)
    if (memoryCues.length > 0) {
      next.memoryCues = memoryCues
    }
  }
  if (toOptionalTrackRating(next.rating) === undefined) {
    const rating = toOptionalTrackRating(source.rating)
    if (rating !== undefined) next.rating = rating
  }
  if (toOptionalTrackColorId(next.colorId) === undefined) {
    const colorId = toOptionalTrackColorId(source.colorId)
    if (colorId !== undefined) {
      next.colorId = colorId
      if (typeof source.colorName === 'string' && source.colorName.trim()) {
        next.colorName = source.colorName.trim()
      }
    }
  }
  return next
}

function formatPendingDuration(value: unknown): string {
  if (typeof value === 'string' && value.trim()) return value
  const ms = Number(value)
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function createPendingSetSong(item: SetItemRecord): ISongInfo {
  const meta = (parseSetItemAnalysisJson(item.analysisJson) || {}) as Partial<ISongInfo> & {
    durationMs?: number
  }
  const songId = parseNeteasePendingSongId(item.filePath) || String(meta.neteaseSongId || '')
  const isQq = isQqPendingPath(item.filePath)
  const status = meta.neteasePendingStatus === 'failed' ? 'failed' : 'pending'
  const title = typeof meta.title === 'string' && meta.title.trim() ? meta.title : undefined
  return {
    setItemId: item.id,
    filePath: item.filePath,
    fileName: title || (songId ? `netease-${songId}` : item.filePath),
    fileFormat: '',
    cover: null,
    title,
    artist: typeof meta.artist === 'string' ? meta.artist : undefined,
    album: typeof meta.album === 'string' ? meta.album : undefined,
    duration: formatPendingDuration(meta.duration || meta.durationMs),
    genre: undefined,
    label: undefined,
    bitrate: undefined,
    container: undefined,
    playlistTrackNumber: item.sortOrder,
    addedAtMs: normalizeAddedAtMs(item.createdAtMs),
    neteaseSongId: songId || undefined,
    neteasePendingDownload: true,
    neteasePendingStatus: status,
    neteasePendingError: meta.neteasePendingError,
    qqMusicDownloadIssue:
      isQq && status === 'failed' ? meta.qqMusicDownloadIssue || 'failed' : undefined,
    qqMusicDownloadActive:
      isQq && status === 'pending' ? isQqSetDownloading(item.filePath) : undefined
  }
}

function createMissingSetSong(item: SetItemRecord): ISongInfo {
  return mergeSetAnalysisFields(
    {
      setItemId: item.id,
      filePath: item.filePath,
      fileName: path.basename(item.filePath),
      fileFormat: path.extname(item.filePath).replace('.', '').toLowerCase(),
      cover: null,
      title: undefined,
      artist: undefined,
      album: undefined,
      duration: '',
      genre: undefined,
      label: undefined,
      bitrate: undefined,
      container: undefined,
      playlistTrackNumber: item.sortOrder,
      addedAtMs: normalizeAddedAtMs(item.createdAtMs),
      fileMissing: true
    },
    parseSetItemAnalysisJson(item.analysisJson)
  )
}

function buildLibraryNodePathMap(rows: readonly LibraryNodeRow[]): Map<string, string> {
  const childrenByParent = new Map<string, LibraryNodeRow[]>()
  for (const row of rows) {
    if (!row.parentUuid) continue
    const list = childrenByParent.get(row.parentUuid)
    if (list) {
      list.push(row)
    } else {
      childrenByParent.set(row.parentUuid, [row])
    }
  }
  const root = rows.find((row) => row.parentUuid === null && row.nodeType === 'root')
  if (!root) return new Map()

  const pathByUuid = new Map<string, string>()
  pathByUuid.set(root.uuid, root.dirName)
  const queue: LibraryNodeRow[] = [root]
  for (let i = 0; i < queue.length; i += 1) {
    const current = queue[i]
    const parentPath = pathByUuid.get(current.uuid)
    if (!parentPath) continue
    const children = childrenByParent.get(current.uuid) || []
    for (const child of children) {
      const childPath = path.join(parentPath, child.dirName)
      pathByUuid.set(child.uuid, childPath)
      queue.push(child)
    }
  }
  return pathByUuid
}

function buildPlaylistRootByUuidMap(): Map<string, string> {
  const rows = loadLibraryNodes(store.databaseDir) || []
  const rootByUuid = new Map<string, string>()
  if (!rows.length || !store.databaseDir) return rootByUuid

  const pathByUuid = buildLibraryNodePathMap(rows)
  for (const row of rows) {
    if (
      row.nodeType !== 'songList' &&
      row.nodeType !== 'mixtapeList' &&
      row.nodeType !== 'setList'
    ) {
      continue
    }
    const relPath = pathByUuid.get(row.uuid)
    if (!relPath) continue
    rootByUuid.set(row.uuid, path.join(store.databaseDir, relPath))
  }
  return rootByUuid
}

function normalizeUniqueText(values: Array<string | null | undefined>): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const text = typeof value === 'string' ? value.trim() : ''
    if (!text) continue
    const key = process.platform === 'win32' ? text.toLowerCase() : text
    if (seen.has(key)) continue
    seen.add(key)
    result.push(text)
  }
  return result
}

function isPathUnderDirectory(targetPath: string, parentDir: string): boolean {
  const targetKey = normalizeSetFilePathKey(path.resolve(targetPath))
  const parentKey = normalizeSetFilePathKey(path.resolve(parentDir))
  if (!targetKey || !parentKey) return false
  return targetKey === parentKey || targetKey.startsWith(parentKey + path.sep.toLowerCase())
}

function isCurrentCacheEntry(
  entry: { size: number; mtimeMs: number } | null | undefined,
  stats: { size: number; mtimeMs: number } | null
): boolean {
  if (!entry || !stats) return false
  return (
    Number(entry.size) === stats.size &&
    Number.isFinite(Number(entry.mtimeMs)) &&
    Math.abs(Number(entry.mtimeMs) - stats.mtimeMs) < 1
  )
}

async function readFileStatsForAnalysisSnapshot(
  primaryPath: string,
  fallbackPath = ''
): Promise<{ size: number; mtimeMs: number } | null> {
  for (const filePath of normalizeUniqueText([primaryPath, fallbackPath])) {
    try {
      const fileStats = await fs.stat(filePath)
      return { size: fileStats.size, mtimeMs: fileStats.mtimeMs }
    } catch {}
  }
  return null
}

async function loadSetAnalysisSnapshotFromCache(
  item: SetItemRecord,
  filePath: string,
  statPath: string,
  playlistRootByUuid: Map<string, string>,
  statsOverride?: { size: number; mtimeMs: number } | null
): Promise<{ found: boolean; snapshot: Record<string, unknown> | null }> {
  const stats = statsOverride || (await readFileStatsForAnalysisSnapshot(statPath, filePath))
  const originRoot = item.originPlaylistUuid
    ? playlistRootByUuid.get(item.originPlaylistUuid) || ''
    : ''
  const sourceListRoot = (await findSongListRoot(path.dirname(filePath))) || ''
  const roots = normalizeUniqueText([originRoot, sourceListRoot])
  for (const root of roots) {
    const cached = await LibraryCacheDb.loadSongCacheEntry(root, filePath).catch(() => null)
    if (!cached?.info || !isCurrentCacheEntry(cached, stats)) continue
    return { found: true, snapshot: buildSetAnalysisSnapshot(cached.info) }
  }
  return { found: false, snapshot: null }
}

async function enrichSetSongFromSourceAnalysis(
  item: SetItemRecord,
  song: ISongInfo,
  playlistRootByUuid: Map<string, string>,
  persistSnapshot = true
): Promise<ISongInfo> {
  let next = song
  const stats = await readFileStatsForAnalysisSnapshot(song.filePath)

  const originRoot = item.originPlaylistUuid
    ? playlistRootByUuid.get(item.originPlaylistUuid) || ''
    : ''
  const custodyRoot = getSetCustodyDirAbs()
  const sourceListRoot = (await findSongListRoot(path.dirname(song.filePath))) || ''
  const waveformPreviewListRoot = isPathUnderDirectory(song.filePath, custodyRoot)
    ? custodyRoot
    : originRoot || sourceListRoot
  if (waveformPreviewListRoot) {
    next = {
      ...next,
      waveformPreviewListRoot
    }
  }
  const roots = normalizeUniqueText([waveformPreviewListRoot, originRoot, sourceListRoot])
  const fileCandidates = normalizeUniqueText([song.filePath, item.filePath])
  let foundCurrentCache = false
  for (const root of roots) {
    for (const filePath of fileCandidates) {
      const cached = await LibraryCacheDb.loadSongCacheEntry(root, filePath).catch(() => null)
      if (!cached?.info || !isCurrentCacheEntry(cached, stats)) continue
      foundCurrentCache = true
      next = mergeSetAnalysisFields(next, cached.info)
      if (persistSnapshot)
        persistSetAnalysisSnapshotIfChanged(item, buildSetAnalysisSnapshot(cached.info))
      if (
        hasCompleteKeyAnalysis(next) &&
        hasUsableSongEnergyAnalysis(next) &&
        hasRequiredSongStructureAnalysis(next)
      ) {
        break
      }
    }
    if (
      hasCompleteKeyAnalysis(next) &&
      hasUsableSongEnergyAnalysis(next) &&
      hasRequiredSongStructureAnalysis(next)
    ) {
      break
    }
  }

  return foundCurrentCache
    ? next
    : mergeSetAnalysisFields(next, parseSetItemAnalysisJson(item.analysisJson))
}

function toCachedSetSong(info: ISongInfo, filePath: string, waveformRoot: string): ISongInfo {
  const fileName = typeof info.fileName === 'string' ? info.fileName.trim() : ''
  const fileFormat = typeof info.fileFormat === 'string' ? info.fileFormat.trim() : ''
  const container = typeof info.container === 'string' ? info.container.trim() : ''
  const next: ISongInfo = {
    ...info,
    filePath,
    fileName: fileName ? info.fileName : path.basename(filePath),
    fileFormat: (fileFormat || path.extname(filePath).slice(1) || container).toUpperCase(),
    waveformPreviewListRoot: waveformRoot || undefined
  }
  delete next.setItemId
  delete next.playlistTrackNumber
  delete next.addedAtMs
  delete next.fileMissing
  // 排歌块属于歌单，不属于文件缓存；缓存里残留的旧值会让解除后的块标记继续显示。
  delete next.orderBlockId
  if (!waveformRoot) delete next.waveformPreviewListRoot
  return discardStaleAnalysisFields(next)
}

function isSetCustodyFilePath(filePath: string): boolean {
  const fileKey = normalizeSetFilePathKey(path.resolve(filePath || ''))
  const custodyKey = normalizeSetFilePathKey(path.resolve(getSetCustodyDirAbs()))
  return fileKey === custodyKey || fileKey.startsWith(`${custodyKey}/`)
}

// 导入 SET 包时每个包有自己的子目录；文件回收后把空掉的子目录一并清掉，托管根目录保留。
async function removeEmptySetCustodySubdirs(filePath: string): Promise<void> {
  const custodyKey = normalizeSetFilePathKey(path.resolve(getSetCustodyDirAbs()))
  let dir = path.dirname(path.resolve(filePath))
  while (normalizeSetFilePathKey(dir).startsWith(`${custodyKey}/`)) {
    const entries = await fs.readdir(dir).catch(() => null)
    if (!entries || entries.length > 0) return
    await fs.rmdir(dir)
    dir = path.dirname(dir)
  }
}

export async function recycleOrphanedSetCustodyFiles(items: SetItemRecord[]): Promise<void> {
  const candidatePaths = normalizeRequestedFilePaths(
    items.map((item) => item.filePath).filter((filePath) => isSetCustodyFilePath(filePath))
  )
  if (!candidatePaths.length) return
  const isPhysicalDirectory = await createLibraryDirectoryCheck(store.databaseDir)
  const protects = readManagedAudioReferences()
  for (const filePath of candidatePaths) {
    try {
      if ((await protects(filePath)) || findSetItemsByFilePath(filePath).length > 0) continue
      if (!(await isPhysicalDirectory(path.dirname(filePath)))) continue
      if (!(await fs.lstat(filePath)).isFile()) continue
      const result = await moveFileToRecycleBin(filePath, {
        originalPlaylistPath: null,
        sourceType: 'set_custody_orphan'
      })
      if (result.status === 'failed') {
        log.error('[setList] recycle orphan custody file failed', {
          filePath,
          error: result.error
        })
        continue
      }
      await removeEmptySetCustodySubdirs(filePath)
    } catch (error) {
      log.error('[setList] recycle orphan custody file failed', { filePath, error })
    }
  }
}

async function removeSetItemWithCustodyCleanup(id: string): Promise<boolean> {
  const removed = await removeSetItemsByIdsWithCustodyCleanup([id])
  return removed > 0
}

export async function removeSetItemsByIdsWithCustodyCleanup(ids: string[]): Promise<number> {
  const items = listSetItemsByIds(ids)
  const removed = removeSetItemsByIds(ids)
  if (removed > 0) {
    await recycleOrphanedSetCustodyFiles(items)
  }
  return removed
}

export async function removeSetItemsByPlaylistWithCustodyCleanup(
  playlistUuid: string
): Promise<number> {
  const items = listSetItemsByPlaylist(playlistUuid)
  const removed = removeSetItemsByPlaylist(playlistUuid)
  if (removed > 0) {
    await recycleOrphanedSetCustodyFiles(items)
  }
  return removed
}

function buildPlaylistUuidToNameMap(): Map<string, string> {
  const nodes = loadLibraryNodes()
  const map = new Map<string, string>()
  if (!nodes) return map
  for (const node of nodes) {
    map.set(node.uuid, node.dirName)
  }
  return map
}

export function findSetReferencesForFiles(filePaths: string[]): SetMappingWithPlaylistName[] {
  const nameMap = buildPlaylistUuidToNameMap()
  const results: SetMappingWithPlaylistName[] = []
  const seen = new Set<string>()
  const items = findSetItemsByFilePaths(normalizeRequestedFilePaths(filePaths))
  for (const item of items) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    results.push({
      ...item,
      playlistName: nameMap.get(item.playlistUuid) || item.playlistUuid
    })
  }
  return results
}

type SetCustodyResult = {
  movedMap: Map<string, string>
  sourceStats: Map<string, { size: number; mtimeMs: number }>
  failures: Array<{ filePath: string; error: string }>
}

type SetDeleteProtectionResult = {
  protectedFiles: Array<{
    filePath: string
    movedTo: string
    playlists: string[]
    success: boolean
    error?: string
  }>
  unprotectedFiles: string[]
}

async function moveFilesToSetCustody(
  filePaths: string[],
  verifySource?: RecycleSourceGuard
): Promise<SetCustodyResult> {
  const movedMap = new Map<string, string>()
  const sourceStats = new Map<string, { size: number; mtimeMs: number }>()
  const failures: Array<{ filePath: string; error: string }> = []
  const custodyDir = getSetCustodyDirAbs()
  await fs.ensureDir(custodyDir)
  for (const filePath of filePaths) {
    try {
      if (!(await fs.pathExists(filePath))) {
        failures.push({ filePath, error: 'file not found' })
        continue
      }
      const sourceFsStat = await fs.stat(filePath)
      sourceStats.set(filePath, { size: sourceFsStat.size, mtimeMs: sourceFsStat.mtimeMs })
      const fileName = path.basename(filePath)
      let destPath = path.join(custodyDir, fileName)
      if (await fs.pathExists(destPath)) {
        const ext = path.extname(fileName)
        const base = path.basename(fileName, ext)
        destPath = path.join(custodyDir, `${base}_${uuidV4().slice(0, 8)}${ext}`)
      }
      if (verifySource) {
        const { stat, beforeUnlink } = await verifySource(filePath)
        await moveFileWithoutOverwrite(filePath, destPath, stat, beforeUnlink)
      } else {
        await fs.move(filePath, destPath, { overwrite: false })
      }
      movedMap.set(filePath, destPath)
      remapTrackVersionFile(filePath, destPath)
      try {
        notifyCuratedFilePathChanged(filePath, destPath)
      } catch {}
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error('[setList] move to custody failed', { filePath, error })
      failures.push({ filePath, error: msg })
    }
  }
  return { movedMap, sourceStats, failures }
}

async function updateSetMappingsForMovedFiles(
  movedMap: Map<string, string>,
  sourceStats?: Map<string, { size: number; mtimeMs: number }>
): Promise<number> {
  let updated = 0
  const playlistRootByUuid = buildPlaylistRootByUuidMap()
  const custodyRoot = getSetCustodyDirAbs()
  const transferredCacheKeys = new Set<string>()
  for (const [oldPath, newPath] of movedMap) {
    const sourceStat = sourceStats?.get(oldPath) || null
    const items = findSetItemsByFilePath(oldPath)
    for (const item of items) {
      const snapshotLookup = await loadSetAnalysisSnapshotFromCache(
        item,
        oldPath,
        newPath,
        playlistRootByUuid,
        sourceStat
      )
      if (snapshotLookup.found) {
        persistSetAnalysisSnapshotIfChanged(item, snapshotLookup.snapshot)
      }
      const originRoot = item.originPlaylistUuid
        ? playlistRootByUuid.get(item.originPlaylistUuid) || ''
        : ''
      const sourceListRoot = (await findSongListRoot(path.dirname(oldPath))) || ''
      for (const fromRoot of normalizeUniqueText([originRoot, sourceListRoot])) {
        const transferKey = `${normalizeSetFilePathKey(fromRoot)}::${normalizeSetFilePathKey(oldPath)}::${normalizeSetFilePathKey(newPath)}`
        if (transferredCacheKeys.has(transferKey)) continue
        transferredCacheKeys.add(transferKey)
        await transferTrackCaches({
          fromRoot,
          toRoot: custodyRoot,
          fromPath: oldPath,
          toPath: newPath,
          fromStat: sourceStat
        })
      }
      if (updateSetItemFilePath(item.id, newPath)) {
        updated++
      }
    }
  }
  return updated
}

function findMovedDestination(movedMap: Map<string, string>, filePath: string): string {
  const direct = movedMap.get(filePath)
  if (direct) return direct
  const key = normalizeSetFilePathKey(filePath)
  for (const [sourcePath, destPath] of movedMap) {
    if (normalizeSetFilePathKey(sourcePath) === key) return destPath
  }
  return ''
}

export async function protectSetReferencedFilesForDeletion(
  filePaths: string[],
  verifySource?: RecycleSourceGuard
): Promise<SetDeleteProtectionResult> {
  const normalizedPaths = normalizeRequestedFilePaths(filePaths)
  if (normalizedPaths.length === 0) {
    return { protectedFiles: [], unprotectedFiles: [] }
  }

  const references = findSetReferencesForFiles(normalizedPaths)
  const refsByFile = new Map<string, SetMappingWithPlaylistName[]>()
  for (const ref of references) {
    const key = normalizeSetFilePathKey(ref.filePath)
    const list = refsByFile.get(key) || []
    list.push(ref)
    refsByFile.set(key, list)
  }

  const protectedPaths: string[] = []
  const unprotectedPaths: string[] = []
  for (const filePath of normalizedPaths) {
    if (refsByFile.has(normalizeSetFilePathKey(filePath))) {
      protectedPaths.push(filePath)
    } else {
      unprotectedPaths.push(filePath)
    }
  }

  let movedMap = new Map<string, string>()
  const custodyFailures: Array<{ filePath: string; error: string }> = []
  if (protectedPaths.length > 0) {
    const custodyResult = await moveFilesToSetCustody(protectedPaths, verifySource)
    movedMap = custodyResult.movedMap
    custodyFailures.push(...custodyResult.failures)
    await updateSetMappingsForMovedFiles(movedMap, custodyResult.sourceStats)
    if (
      [...movedMap.keys()].some((filePath) => isPathInside(filePath, getCuratedLibraryAbsRoot()))
    ) {
      notifyLibraryFsChanged()
    }
  }

  const protectedFiles = protectedPaths.map((filePath) => {
    const key = normalizeSetFilePathKey(filePath)
    const refs = refsByFile.get(key) || []
    const playlists = [...new Set(refs.map((r) => r.playlistName))]
    const failed = custodyFailures.find((f) => normalizeSetFilePathKey(f.filePath) === key)
    const movedTo = findMovedDestination(movedMap, filePath)
    return {
      filePath,
      movedTo: movedTo || filePath,
      playlists,
      success: !failed && !!movedTo,
      error: failed?.error
    }
  })

  return { protectedFiles, unprotectedFiles: unprotectedPaths }
}

export async function loadSetPlaylistSongs(
  playlistUuid: string,
  persistSnapshot = true,
  options?: { requireComplete?: boolean }
): Promise<{ scanData: ISongInfo[]; songListUUID: string }> {
  const databaseDir = store.databaseDir
  try {
    const items = listSetItemsByPlaylist(playlistUuid, options)
    if (items.length === 0) return { scanData: [], songListUUID: playlistUuid }
    if (persistSnapshot && items.some((item, index) => item.sortOrder !== index + 1)) {
      normalizeSetItemOrder(playlistUuid)
      items.forEach((item, index) => {
        item.sortOrder = index + 1
      })
    }

    const audioExts = store.settingConfig?.audioExt || []
    const pendingIndices = new Set<number>()
    const located = items.map((item, index) => {
      if (isQqPendingPath(item.filePath) || isNeteasePendingPath(item.filePath)) {
        pendingIndices.add(index)
        return { item, absPath: '' }
      }
      return { item, absPath: resolveSetItemAbsPath(item.filePath) }
    })
    // 文件是否还在只看 stat。缓存对得上的曲目不再读标签；只有没命中的才扫描。
    // 待下载占位路径不是磁盘文件，不能去 stat，否则会被当成丢失变成红线。
    const statResults = await runWithConcurrency(
      located.map((entry, index) => async () => {
        if (pendingIndices.has(index)) return null
        try {
          const stats = await fs.stat(entry.absPath)
          if (!stats.isFile()) return null
          return { size: stats.size, mtimeMs: stats.mtimeMs, signature: cueSignature(stats) }
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          if (options?.requireComplete && code !== 'ENOENT' && code !== 'ENOTDIR') throw error
          return null
        }
      }),
      { concurrency: 16 }
    )
    const existing: Array<{ index: number; absPath: string; size: number; mtimeMs: number }> = []
    const missingIndices = new Set<number>()
    for (let index = 0; index < located.length; index += 1) {
      const stat = statResults.results[index]
      if (stat instanceof Error && options?.requireComplete) throw stat
      if (!stat || stat instanceof Error) {
        missingIndices.add(index)
        continue
      }
      existing.push({
        index,
        absPath: located[index].absPath,
        size: stat.size,
        mtimeMs: stat.mtimeMs
      })
    }

    const cacheCandidates = await loadSetSongCacheCandidates(existing.map((file) => file.absPath))
    const playlistRootByUuid = buildPlaylistRootByUuidMap()
    const waveformRootByDir = new Map<string, Promise<string>>()
    const waveformRootFor = (filePath: string, originRoot: string) => {
      const custodyRoot = getSetCustodyDirAbs()
      if (isPathUnderDirectory(filePath, custodyRoot)) return Promise.resolve(custodyRoot)
      if (originRoot) return Promise.resolve(originRoot)
      const dirKey = normalizeSetFilePathKey(path.dirname(filePath))
      const pending = waveformRootByDir.get(dirKey)
      if (pending) return pending
      const created = findSongListRoot(path.dirname(filePath)).then((root) => root || '')
      waveformRootByDir.set(dirKey, created)
      return created
    }
    const cachedByIndex = new Map<number, { song: ISongInfo; sourceInfo: ISongInfo }>()
    const parsePaths: string[] = []
    const parseKeys = new Set<string>()
    for (const file of existing) {
      const item = items[file.index]
      const originRoot = item.originPlaylistUuid
        ? playlistRootByUuid.get(item.originPlaylistUuid) || ''
        : ''
      const candidates = cacheCandidates.get(setSongCacheLookupKey(file.absPath)) || []
      const picked = pickCurrentSetSongCache(candidates, file, originRoot)
      if (!picked) {
        const key = normalizeSetFilePathKey(file.absPath)
        if (!parseKeys.has(key)) {
          parseKeys.add(key)
          parsePaths.push(file.absPath)
        }
        continue
      }
      const waveformRoot = await waveformRootFor(file.absPath, originRoot)
      const sourceInfo = combineCurrentSetSongCache(
        picked,
        candidates,
        file,
        mergeSetAnalysisFields
      )
      cachedByIndex.set(file.index, {
        sourceInfo,
        song: toCachedSetSong(sourceInfo, file.absPath, waveformRoot)
      })
    }

    const scanByPath = new Map<string, ISongInfo>()
    if (parsePaths.length > 0) {
      const result = await scanSongList(parsePaths, audioExts, playlistUuid)
      for (const song of result.scanData) {
        scanByPath.set(normalizeSetFilePathKey(song.filePath), song)
      }
    }

    const comments = await readMissingSetComments(
      Array.from(cachedByIndex.values(), ({ song }) => song)
    )
    const ordered: ISongInfo[] = []
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index]
      if (pendingIndices.has(index)) {
        ordered.push(createPendingSetSong(item))
        continue
      }
      if (missingIndices.has(index)) {
        ordered.push(createMissingSetSong(item))
        continue
      }
      const cached = cachedByIndex.get(index)
      if (cached) {
        if (persistSnapshot)
          persistSetAnalysisSnapshotIfChanged(item, buildSetAnalysisSnapshot(cached.sourceInfo))
        ordered.push({
          ...cached.song,
          comment: cached.song.comment ?? comments.get(setSongCacheLookupKey(cached.song.filePath)),
          setItemId: item.id,
          playlistTrackNumber: item.sortOrder,
          addedAtMs: normalizeAddedAtMs(item.createdAtMs)
        })
        continue
      }
      const scannedSong = scanByPath.get(normalizeSetFilePathKey(located[index].absPath))
      if (!scannedSong) {
        ordered.push(createMissingSetSong(item))
        continue
      }
      ordered.push(
        await enrichSetSongFromSourceAnalysis(
          item,
          {
            ...scannedSong,
            setItemId: item.id,
            playlistTrackNumber: item.sortOrder,
            addedAtMs: normalizeAddedAtMs(item.createdAtMs)
          },
          playlistRootByUuid,
          persistSnapshot
        )
      )
    }

    const blockByItem = new Map<string, string>()
    for (const block of loadSetOrderBlocks(playlistUuid, { persistNormalized: persistSnapshot })) {
      for (const itemId of block.itemIds) blockByItem.set(itemId, block.id)
    }
    // 块状态只认当前库里的块：不再属于任何块的行必须清掉标记，否则解除后标记还挂着。
    const trackedFiles = persistSnapshot ? readTrackedCueFiles() : {}
    for (const [index, song] of ordered.entries()) {
      const tracked = trackedFiles[cuePathKey(song.filePath)]
      const stat = statResults.results[index]
      if (tracked && stat && !(stat instanceof Error) && tracked.signature === stat.signature) {
        if (tracked.hotCues) song.hotCues = tracked.hotCues
        if (tracked.memoryCues) song.memoryCues = tracked.memoryCues
      }
      const blockId = song.setItemId ? blockByItem.get(song.setItemId) : undefined
      if (blockId) song.orderBlockId = blockId
      else delete song.orderBlockId
    }
    if (options?.requireComplete && databaseDir !== store.databaseDir) {
      throw new Error('SET library changed while loading tracks')
    }
    return { scanData: ordered, songListUUID: playlistUuid }
  } catch (error) {
    log.error('[setList] load-items failed', error)
    throw error
  }
}

export function registerSetListHandlers() {
  ipcMain.handle('setList:track-locations', (_event, query) => findSetTrackLocations(query))
  // preload 的 invokePrefixes 已放行 setList:，复制和加入在主进程统一完成。
  registerSetPreflightHandlers()
  registerSetDeduplicateHandlers()
  registerSetAutoOrderHandlers(loadSetPlaylistSongs)
  registerPastedSetHandlers()
  ipcMain.handle(
    'setList:append-custody-items',
    async (event, payload: SetCustodyAppendPayload) => {
      assertLibraryMergeMutationAllowed()
      try {
        return await withSetCustodyProgress(event.sender, (update) =>
          appendSetCustodyItems(payload, update)
        )
      } catch (error) {
        log.error('[setList] append custody items failed', error)
        throw error
      }
    }
  )

  ipcMain.handle(
    'setList:load-items',
    async (_e, playlistUuid: string, options?: { requireComplete?: boolean }) => {
      try {
        const requireComplete = options?.requireComplete === true
        return await loadSetPlaylistSongs(playlistUuid, !requireComplete, { requireComplete })
      } catch (error) {
        if (options?.requireComplete === true) throw error
        return { scanData: [], songListUUID: playlistUuid }
      }
    }
  )

  ipcMain.handle(
    'setList:append-items',
    async (
      _e,
      payload: {
        playlistUuid: string
        items: Array<{
          filePath: string
          originPlaylistUuid?: string | null
          originPathSnapshot?: string | null
          analysis?: Record<string, unknown> | null
        }>
      }
    ) => {
      try {
        assertLibraryMergeMutationAllowed()
        const { playlistUuid, items } = payload || {}
        if (!playlistUuid || !Array.isArray(items) || items.length === 0) {
          return []
        }
        return appendSetItems(
          playlistUuid,
          items.map((item) => ({
            filePath: item.filePath,
            originPlaylistUuid: item.originPlaylistUuid,
            originPathSnapshot: item.originPathSnapshot,
            analysis: buildSetAnalysisSnapshot(item.analysis || null)
          }))
        )
      } catch (error) {
        log.error('[setList] append-items failed', error)
        return []
      }
    }
  )

  ipcMain.handle('setList:remove-item', async (_e, id: string) => {
    try {
      assertLibraryMergeMutationAllowed()
      return await removeSetItemWithCustodyCleanup(id)
    } catch (error) {
      log.error('[setList] remove-item failed', error)
      return false
    }
  })

  ipcMain.handle('setList:remove-items', async (_e, ids: string[]) => {
    try {
      assertLibraryMergeMutationAllowed()
      return await removeSetItemsByIdsWithCustodyCleanup(ids)
    } catch (error) {
      log.error('[setList] remove-items failed', error)
      return 0
    }
  })

  ipcMain.handle('setList:clear-playlist', async (_e, playlistUuid: string) => {
    try {
      assertLibraryMergeMutationAllowed()
      return await removeSetItemsByPlaylistWithCustodyCleanup(playlistUuid)
    } catch (error) {
      log.error('[setList] clear playlist failed', error)
      return 0
    }
  })

  ipcMain.handle(
    'setList:recycle-item-files',
    async (_e, request: SetSourceRecycleRequest | string[]) => {
      try {
        assertLibraryMergeMutationAllowed()
        return await recycleSetSources(request)
      } catch (error) {
        log.error('[setList] recycle item files failed', error)
        const total = requestedSetRecycleIds(request).length
        return { total, success: 0, failed: total, removedPaths: [], removedSetItemIds: [] }
      }
    }
  )

  ipcMain.handle(
    'setList:reorder',
    async (_e, payload: { playlistUuid: string; orderedIds: string[] }) => {
      try {
        assertLibraryMergeMutationAllowed()
        const { playlistUuid, orderedIds } = payload || {}
        if (!playlistUuid || !Array.isArray(orderedIds)) {
          return false
        }
        const success = reorderSetPlaylistItems(playlistUuid, orderedIds)
        if (success) {
          normalizeSetItemOrder(playlistUuid)
        }
        return success
      } catch (error) {
        log.error('[setList] reorder failed', error)
        return false
      }
    }
  )

  ipcMain.handle('setList:count', async (_e, playlistUuid: string) => {
    try {
      return countSetItemsByPlaylist(playlistUuid)
    } catch (error) {
      log.error('[setList] count failed', error)
      return 0
    }
  })

  ipcMain.handle('setList:batchCount', async (_e, playlistUuids?: string[]) => {
    try {
      const uuids = Array.isArray(playlistUuids)
        ? playlistUuids.filter((uuid): uuid is string => typeof uuid === 'string' && !!uuid.trim())
        : []
      return countSetItemsByPlaylists(uuids)
    } catch (error) {
      log.error('[setList] batch count failed', error)
      return {}
    }
  })

  ipcMain.handle('setList:check-refs', async (_e, filePaths: string[]) => {
    try {
      const normalizedPaths = normalizeRequestedFilePaths(filePaths)
      return findSetReferencesForFiles(normalizedPaths)
    } catch (error) {
      log.error('[setList] check-refs failed', error)
      return []
    }
  })

  ipcMain.handle(
    'setList:protect-delete',
    async (_e, filePaths: string[]): Promise<SetDeleteProtectionResult> => {
      try {
        assertLibraryMergeMutationAllowed()
        return await protectSetReferencedFilesForDeletion(filePaths)
      } catch (error) {
        log.error('[setList] protect-delete failed', error)
        return { protectedFiles: [], unprotectedFiles: filePaths }
      }
    }
  )
}
