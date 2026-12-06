import path = require('node:path')
import fs = require('fs-extra')
import type { ISongInfo } from '../../types/globals'
import store from '../store'
import * as LibraryCacheDb from '../libraryCacheDb'
import { normalizePath } from '../libraryCacheDb/pathResolvers'
import { findSongListRootByPath } from '../libraryTreeDb'
import { getCoreFsDirName } from '../coreLibraries'
import { getQqDownloadRoot } from '../qqMusic/downloadPath'
import { getLibraryCacheIoWorkerRoot, runLibraryCacheIoTask } from './libraryCacheIoWorker'
import type { CacheFileStat } from './trackCacheTransfer'
import { getMixtapeVaultRootAbs } from './libraryStemAssetStorage'

const SET_CUSTODY_DIR_NAME = '__set_custody__'

export const isCacheStatMatch = (
  entry: { size?: unknown; mtimeMs?: unknown } | null | undefined,
  stat: CacheFileStat
) =>
  Boolean(
    entry &&
    Number(entry.size) === stat.size &&
    Number.isFinite(Number(entry.mtimeMs)) &&
    Math.abs(Number(entry.mtimeMs) - stat.mtimeMs) <= 1
  )

export function fixedSongCacheRoots(rootDir: string): string[] {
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

export async function findSongListRoot(startDir: string): Promise<string | null> {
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

export async function updateSongCacheEntry(
  filePath: string,
  info: ISongInfo,
  oldFilePath?: string,
  previousStat?: CacheFileStat
): Promise<boolean> {
  try {
    const workerRoot = getLibraryCacheIoWorkerRoot()
    if (workerRoot) {
      const cacheStat = previousStat && { size: previousStat.size, mtimeMs: previousStat.mtimeMs }
      return await runLibraryCacheIoTask(workerRoot, 'update-song-cache', [
        filePath,
        info,
        oldFilePath,
        cacheStat
      ])
    }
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
