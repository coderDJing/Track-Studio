import path = require('path')
import fs = require('fs-extra')
import { ISongInfo } from '../../types/globals'
import { isSongCacheRootNode } from '../libraryTreeDbHelpers'
import store from '../store'
import * as LibraryCacheDb from '../libraryCacheDb'
import { findSongListRootByPath, loadLibraryNodes } from '../libraryTreeDb'
import type { LibraryNodeRow } from '../libraryTreeDb'
import {
  getLibraryRootAbs,
  getMixtapeVaultRootAbs,
  isUnderPath,
  removeLibraryStemAssetFiles
} from './libraryStemAssetStorage'
import { removeMixtapeStemAssetsByFilePath } from '../mixtapeStemDb'
import { cancelKeyAnalysisForPaths } from './keyAnalysisQueue'
import { getCoreFsDirName } from '../coreLibraries'
import { resolveCanonicalSongBeatGridV2 } from '../../shared/songAnalysisCompleteness'
import type { TrackReanalysisPlan } from '../../shared/trackReanalysisSelection'
import type { CacheFileStat } from './trackCacheTransfer'
import { getQqDownloadRoot } from '../qqMusic/downloadPath'

export {
  transferTrackCaches,
  transferTrackCoreCache,
  transferTrackDerivedCaches,
  type CacheFileStat,
  type TrackCacheTransferContext,
  type TrackCacheTransferMode,
  type TrackCacheTransferParams
} from './trackCacheTransfer'

const SET_CUSTODY_DIR_NAME = '__set_custody__'

const normalizePath = (value: string): string => {
  if (!value) return ''
  let normalized = path.resolve(value)
  if (process.platform === 'win32') {
    normalized = normalized.toLowerCase()
  }
  return normalized
}

const isCacheStatMatch = (
  entry: { size?: unknown; mtimeMs?: unknown } | null | undefined,
  stat: CacheFileStat
) =>
  Boolean(
    entry &&
    Number(entry.size) === stat.size &&
    Number.isFinite(Number(entry.mtimeMs)) &&
    Math.abs(Number(entry.mtimeMs) - stat.mtimeMs) <= 1
  )

function fixedSongCacheRoots(rootDir: string): string[] {
  const lib = path.join(rootDir, 'library')
  return [
    getQqDownloadRoot(rootDir),
    path.join(lib, getCoreFsDirName('RecycleBin')),
    path.join(lib, getCoreFsDirName('RecordingLibrary')),
    path.join(lib, getCoreFsDirName('SetLibrary'), SET_CUSTODY_DIR_NAME),
    path.join(lib, getCoreFsDirName('NeteaseLibrary')),
    getMixtapeVaultRootAbs(rootDir)
  ].filter((root): root is string => root !== null)
}

async function findSongListRoot(startDir: string): Promise<string | null> {
  if (!startDir) return null
  if (store.databaseDir) {
    const start = normalizePath(startDir)
    for (const root of fixedSongCacheRoots(store.databaseDir)) {
      const key = normalizePath(root)
      if (start === key || start.startsWith(key + path.sep)) return root
    }
  }
  return await findSongListRootByPath(startDir)
}

async function findMixtapeCacheRoot(startDir: string): Promise<string | null> {
  const songListRoot = await findSongListRoot(startDir)
  if (songListRoot) return songListRoot
  const libraryRoot = getLibraryRootAbs()
  if (libraryRoot && isUnderPath(libraryRoot, startDir)) {
    return libraryRoot
  }
  return null
}

function normalizeSongInfoForCache(info: ISongInfo): ISongInfo {
  const baseName = path.basename(info.filePath)
  const ext = path.extname(info.filePath)
  const normalizedExt = ext ? ext.slice(1).toUpperCase() : ''
  return {
    ...info,
    fileName: info.fileName && info.fileName.trim() !== '' ? info.fileName : baseName,
    fileFormat:
      info.fileFormat && info.fileFormat.trim() !== ''
        ? info.fileFormat
        : normalizedExt || info.fileFormat
  }
}

function buildNodePathMap(
  nodes: readonly LibraryNodeRow[],
  root: LibraryNodeRow
): Map<string, string> {
  const childrenMap = new Map<string, LibraryNodeRow[]>()
  for (const row of nodes) {
    if (!row.parentUuid) continue
    const list = childrenMap.get(row.parentUuid)
    if (list) {
      list.push(row)
    } else {
      childrenMap.set(row.parentUuid, [row])
    }
  }
  const pathByUuid = new Map<string, string>()
  pathByUuid.set(root.uuid, root.dirName)
  const queue: LibraryNodeRow[] = [root]
  for (let i = 0; i < queue.length; i += 1) {
    const parent = queue[i]
    const parentPath = pathByUuid.get(parent.uuid)
    if (!parentPath) continue
    const children = childrenMap.get(parent.uuid) || []
    for (const child of children) {
      const childPath = path.join(parentPath, child.dirName)
      if (!pathByUuid.has(child.uuid)) {
        pathByUuid.set(child.uuid, childPath)
        queue.push(child)
      }
    }
  }
  return pathByUuid
}

export async function updateSongCacheEntry(
  filePath: string,
  info: ISongInfo,
  oldFilePath?: string,
  previousStat?: CacheFileStat
) {
  try {
    const songListRoot = await findSongListRoot(path.dirname(filePath))
    if (!songListRoot) return true
    const stat = await fs.stat(filePath)
    const lookupPath = oldFilePath || filePath
    const existingEntry = await LibraryCacheDb.loadSongCacheEntry(songListRoot, lookupPath)
    const existing =
      existingEntry?.info && (!previousStat || isCacheStatMatch(existingEntry, previousStat))
        ? existingEntry.info
        : undefined
    const normalizedInfo = normalizeSongInfoForCache({
      ...existing,
      ...info,
      key: info.key ?? existing?.key,
      bpm: info.bpm ?? existing?.bpm
    })

    const saved = await LibraryCacheDb.upsertSongCacheEntry(
      songListRoot,
      filePath,
      {
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        info: normalizedInfo
      },
      oldFilePath
    )
    if (!saved) return false

    // Update waveform cache stat to match new file stat after metadata update
    // This prevents cache invalidation when FFmpeg rewrites the file
    await LibraryCacheDb.updateWaveformCacheStat(songListRoot, filePath, {
      size: stat.size,
      mtimeMs: stat.mtimeMs
    })
    await LibraryCacheDb.removeCompactVisualWaveformCacheEntry(songListRoot, filePath)
    await LibraryCacheDb.updateUnifiedDisplayWaveformCacheStat(songListRoot, filePath, {
      size: stat.size,
      mtimeMs: stat.mtimeMs
    })
    await LibraryCacheDb.updateWaveformSurfaceCacheStat(songListRoot, filePath, {
      size: stat.size,
      mtimeMs: stat.mtimeMs
    })

    if (oldFilePath && oldFilePath !== filePath) {
      await LibraryCacheDb.removeCompactVisualWaveformCacheEntry(songListRoot, oldFilePath)
      await LibraryCacheDb.removeCompactVisualWaveformCacheEntry(songListRoot, filePath)
      await LibraryCacheDb.removeWaveformCacheEntry(songListRoot, oldFilePath)
      await LibraryCacheDb.removeWaveformCacheEntry(songListRoot, filePath)
      await LibraryCacheDb.moveUnifiedDisplayWaveformCacheEntry(
        songListRoot,
        oldFilePath,
        filePath,
        {
          size: stat.size,
          mtimeMs: stat.mtimeMs
        }
      )
      await LibraryCacheDb.moveWaveformSurfaceCacheEntry(songListRoot, oldFilePath, filePath, {
        size: stat.size,
        mtimeMs: stat.mtimeMs
      })
    }
    return true
  } catch {
    return false
  }
}

export async function purgeCoverCacheForTrack(filePath: string, oldFilePath?: string) {
  try {
    const songListRoot = await findSongListRoot(path.dirname(filePath))
    if (!songListRoot) return true
    const coversDir = path.join(songListRoot, '.frkb_covers')
    const targets = [filePath]
    if (oldFilePath && oldFilePath !== filePath) targets.push(oldFilePath)
    for (const target of targets) {
      const removed = await LibraryCacheDb.removeCoverIndexEntry(songListRoot, target)
      if (removed === undefined) return false
      if (!removed) continue
      const remaining = await LibraryCacheDb.countCoverIndexByHash(songListRoot, removed.hash)
      if (remaining === 0) {
        const coverPath = path.join(coversDir, `${removed.hash}${removed.ext || '.jpg'}`)
        try {
          if (await fs.pathExists(coverPath)) await fs.remove(coverPath)
        } catch {}
      }
    }
    return true
  } catch {
    return false
  }
}

export type TrackCoreAnalysisClearResult =
  | {
      status: 'cleared'
      filePath: string
      listRoot: string
    }
  | {
      status: 'skipped'
      filePath: string
      reason:
        | 'invalid-path'
        | 'unsupported-location'
        | 'missing-song-cache'
        | 'clear-failed'
        | 'nothing-to-clear'
    }

/**
 * 用户主动重新分析时，只清理勾选的核心项。
 * 封面、Stem、Mixtape 独立波形、Cue 和元数据必须保留。
 * 单独重算段落时，只有这首歌已经有可用网格才会清段落。
 */
export async function clearTrackCoreAnalysisForReanalysis(
  filePath: string,
  plan?: TrackReanalysisPlan
): Promise<TrackCoreAnalysisClearResult> {
  const normalizedFilePath = typeof filePath === 'string' ? filePath.trim() : ''
  if (!normalizedFilePath) {
    return { status: 'skipped', filePath: normalizedFilePath, reason: 'invalid-path' }
  }

  const clearKey = plan ? plan.key === true : true
  const clearBeatGrid = plan ? plan.beatGrid === true : true
  const clearEnergy = plan ? plan.energy === true : true
  const clearWaveform = plan ? plan.waveform === true : true
  const requestStructure = plan ? plan.structure === true : true

  const listRoot = await findSongListRoot(path.dirname(normalizedFilePath))
  if (!listRoot) {
    const externalContext = LibraryCacheDb.resolveExternalAnalysisContext(normalizedFilePath)
    if (externalContext) {
      try {
        const stat = await fs.stat(normalizedFilePath)
        const existing = await LibraryCacheDb.loadExternalAnalysisCacheEntry(externalContext, {
          size: stat.size,
          mtimeMs: stat.mtimeMs
        })
        const hasExistingGrid = resolveCanonicalSongBeatGridV2(existing?.info).kind === 'grid'
        const clearStructure = requestStructure && (clearBeatGrid || hasExistingGrid)
        if (!clearKey && !clearBeatGrid && !clearEnergy && !clearWaveform && !clearStructure) {
          return { status: 'skipped', filePath: normalizedFilePath, reason: 'nothing-to-clear' }
        }
        await cancelKeyAnalysisForPaths(normalizedFilePath)
        const cleared = await LibraryCacheDb.clearExternalAnalysisCacheForReanalysis(
          externalContext,
          { size: stat.size, mtimeMs: stat.mtimeMs },
          {
            key: clearKey,
            beatGrid: clearBeatGrid,
            energy: clearEnergy,
            structure: clearStructure
          },
          clearWaveform
        )
        return cleared
          ? { status: 'cleared', filePath: normalizedFilePath, listRoot: '' }
          : { status: 'skipped', filePath: normalizedFilePath, reason: 'clear-failed' }
      } catch {
        return { status: 'skipped', filePath: normalizedFilePath, reason: 'clear-failed' }
      }
    }
    return {
      status: 'skipped',
      filePath: normalizedFilePath,
      reason: 'unsupported-location'
    }
  }

  const existing = await LibraryCacheDb.loadSongCacheEntry(listRoot, normalizedFilePath)
  if (!existing) {
    return {
      status: 'skipped',
      filePath: normalizedFilePath,
      reason: 'missing-song-cache'
    }
  }

  let cacheMatchesFile = false
  try {
    const stat = await fs.stat(normalizedFilePath)
    cacheMatchesFile = isCacheStatMatch(existing, { size: stat.size, mtimeMs: stat.mtimeMs })
  } catch {
    cacheMatchesFile = false
  }
  const hasExistingGrid =
    cacheMatchesFile && resolveCanonicalSongBeatGridV2(existing.info).kind === 'grid'
  const clearStructure = requestStructure && (clearBeatGrid || hasExistingGrid)
  const hasSongClear = clearKey || clearBeatGrid || clearEnergy || clearStructure
  if (!hasSongClear && !clearWaveform) {
    return {
      status: 'skipped',
      filePath: normalizedFilePath,
      reason: 'nothing-to-clear'
    }
  }

  await cancelKeyAnalysisForPaths(normalizedFilePath)

  if (hasSongClear) {
    const analysisFieldsCleared = await LibraryCacheDb.clearSongCacheAnalysisFields(
      listRoot,
      normalizedFilePath,
      {
        key: clearKey,
        beatGrid: clearBeatGrid,
        energy: clearEnergy,
        structure: clearStructure
      }
    )
    if (!analysisFieldsCleared) {
      return {
        status: 'skipped',
        filePath: normalizedFilePath,
        reason: 'clear-failed'
      }
    }
  }

  if (clearWaveform) {
    await Promise.all([
      LibraryCacheDb.removeWaveformCacheEntry(listRoot, normalizedFilePath),
      LibraryCacheDb.removeCompactVisualWaveformCacheEntry(listRoot, normalizedFilePath),
      LibraryCacheDb.removeUnifiedDisplayWaveformCacheEntry(listRoot, normalizedFilePath),
      LibraryCacheDb.removeWaveformSurfaceCacheEntry(listRoot, normalizedFilePath)
    ])
  }

  return { status: 'cleared', filePath: normalizedFilePath, listRoot }
}

/**
 * 文件永久删除/孤儿清理使用的破坏性清理，会移除封面和 Stem 等资产。
 * 用户主动重新分析必须调用 clearTrackCoreAnalysisForReanalysis，禁止复用本函数。
 */
export async function clearTrackCache(filePath: string) {
  try {
    const cacheRoot = await findMixtapeCacheRoot(path.dirname(filePath))
    if (cacheRoot) {
      // 只清除分析相关字段，保留 playlistTrackNumber、addedAtMs 等用户数据
      await LibraryCacheDb.clearSongCacheAnalysisFields(cacheRoot, filePath)
      await LibraryCacheDb.removeWaveformCacheEntry(cacheRoot, filePath)
      await LibraryCacheDb.removeCompactVisualWaveformCacheEntry(cacheRoot, filePath)
      await LibraryCacheDb.removeUnifiedDisplayWaveformCacheEntry(cacheRoot, filePath)
      await LibraryCacheDb.removeWaveformSurfaceCacheEntry(cacheRoot, filePath)
      await LibraryCacheDb.removeMixtapeWaveformCacheEntry(cacheRoot, filePath)
      await LibraryCacheDb.removeMixtapeRawWaveformCacheEntry(cacheRoot, filePath)
      await LibraryCacheDb.removeMixtapeStemWaveformCacheByFilePath(cacheRoot, filePath)
    }

    const libraryRoot = getLibraryRootAbs()
    if (libraryRoot && isUnderPath(libraryRoot, filePath)) {
      const removedAssets = removeMixtapeStemAssetsByFilePath({
        libraryRoot,
        filePath
      })
      if (removedAssets.length > 0) {
        await removeLibraryStemAssetFiles(
          removedAssets.flatMap((item) => [
            item.vocalPath,
            item.instPath,
            item.bassPath,
            item.drumsPath
          ])
        )
      }
    }

    await purgeCoverCacheForTrack(filePath)

    await cancelKeyAnalysisForPaths(filePath)
  } catch {}
}

const emptyPruneResult = {
  songCacheRemoved: 0,
  coverIndexRemoved: 0,
  waveformCacheRemoved: 0,
  compactVisualWaveformCacheRemoved: 0,
  unifiedDisplayWaveformCacheRemoved: 0,
  waveformSurfaceCacheRemoved: 0,
  mixtapeWaveformCacheRemoved: 0,
  mixtapeRawWaveformCacheRemoved: 0,
  mixtapeStemWaveformCacheRemoved: 0
}

export async function pruneOrphanedSongListCaches(dbRoot?: string): Promise<{
  songCacheRemoved: number
  coverIndexRemoved: number
  waveformCacheRemoved: number
  compactVisualWaveformCacheRemoved: number
  unifiedDisplayWaveformCacheRemoved: number
  waveformSurfaceCacheRemoved: number
  mixtapeWaveformCacheRemoved: number
  mixtapeRawWaveformCacheRemoved: number
  mixtapeStemWaveformCacheRemoved: number
}> {
  try {
    const rootDir = dbRoot || store.databaseDir
    const activeRoot = store.databaseDir || store.settingConfig?.databaseUrl
    if (!activeRoot || normalizePath(rootDir) !== normalizePath(activeRoot)) {
      return { ...emptyPruneResult }
    }
    const nodes = loadLibraryNodes(rootDir)
    if (!nodes) return { ...emptyPruneResult }
    const pruneAllLibraryCaches = async () => {
      // 已确认库树为空时，所有现存歌单快照都无法证明仍对应当前树，必须一并清掉。
      LibraryCacheDb.prunePlaylistViewSnapshots(new Set())
      return await LibraryCacheDb.pruneCachesByRoots(new Set())
    }
    if (nodes.length === 0) {
      return await pruneAllLibraryCaches()
    }
    const root = nodes.find((row) => row.parentUuid === null && row.nodeType === 'root')
    if (!root) return { ...emptyPruneResult }
    const pathByUuid = buildNodePathMap(nodes, root)
    if (pathByUuid.size !== nodes.length) return { ...emptyPruneResult }
    const keepRoots = new Set(fixedSongCacheRoots(rootDir))
    // Mixtape 托管音频的波形也可以直接以 library 为根。
    keepRoots.add(path.join(rootDir, root.dirName))
    const keepUuids = new Set<string>()
    const currentListRootsByUuid = new Map<string, string>()
    for (const row of nodes) {
      if (row.uuid) keepUuids.add(String(row.uuid))
      if (!isSongCacheRootNode(row)) continue
      const rel = pathByUuid.get(row.uuid)
      if (!rel) continue
      const abs = path.join(rootDir, rel)
      keepRoots.add(abs)
      if (row.nodeType === 'songList') currentListRootsByUuid.set(row.uuid, abs)
    }
    // 歌单没了就把视图快照一起清掉，否则 UUID 万一被复用会读到上一张歌单的内容。
    // 这里保留所有节点类型的 uuid（不只 songList），避免误删别的节点将来用到的行。
    // 歌单还在但路径已经变了（磁盘改名、云同步搬家）时，list_root / items_json
    // 都是旧绝对路径，必须按当前树路径丢掉，不能只看 uuid 还在就留下。
    LibraryCacheDb.prunePlaylistViewSnapshots(keepUuids, currentListRootsByUuid)
    return await LibraryCacheDb.pruneCachesByRoots(keepRoots)
  } catch {
    return { ...emptyPruneResult }
  }
}

export { findSongListRoot, findMixtapeCacheRoot }
