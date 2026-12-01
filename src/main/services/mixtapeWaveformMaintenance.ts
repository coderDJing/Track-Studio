import path from 'node:path'
import fs = require('fs-extra')
import { clearTrackCache, findMixtapeCacheRoot } from './cacheMaintenance'
import * as LibraryCacheDb from '../libraryCacheDb'
import { listMixtapeFilePathsInUse } from '../mixtapeDb'
import { getMixtapeVaultRootAbs, isUnderPath } from './libraryStemAssetStorage'
import store from '../store'
import { createLibraryDirectoryCheck, readManagedAudioReferences } from './managedAudioReferences'
import { log } from '../log'
import { mainFilePathKey } from '../filePathComparison'

const normalizeUniquePaths = (values: unknown[]): string[] => {
  if (!Array.isArray(values)) return []
  return Array.from(
    new Set(
      values
        .filter((value) => typeof value === 'string')
        .map((value) => String(value).trim())
        .filter(Boolean)
    )
  )
}

export async function cleanupMixtapeWaveformCache(filePaths: string[]): Promise<void> {
  const normalizedPaths = normalizeUniquePaths(filePaths)
  if (normalizedPaths.length === 0) return
  const inUse = new Set(
    listMixtapeFilePathsInUse(normalizedPaths).map((filePath) => mainFilePathKey(filePath))
  )
  const unused = normalizedPaths.filter((filePath) => !inUse.has(mainFilePathKey(filePath)))
  if (unused.length === 0) return

  for (const filePath of unused) {
    try {
      const listRoot = await findMixtapeCacheRoot(path.dirname(filePath))
      if (!listRoot) continue
      await LibraryCacheDb.removeMixtapeWaveformCacheEntry(listRoot, filePath)
      await LibraryCacheDb.removeMixtapeRawWaveformCacheEntry(listRoot, filePath)
      await LibraryCacheDb.removeMixtapeStemWaveformCacheByFilePath(listRoot, filePath)
    } catch {}
  }
}

export async function cleanupOrphanedMixtapeVaultFiles(filePaths: string[]): Promise<void> {
  const vaultRoot = getMixtapeVaultRootAbs()
  if (!vaultRoot) return
  const normalizedPaths = normalizeUniquePaths(filePaths).filter((filePath) =>
    isUnderPath(vaultRoot, filePath)
  )
  if (normalizedPaths.length === 0) return

  const isPhysicalDirectory = await createLibraryDirectoryCheck(store.databaseDir)
  const protects = readManagedAudioReferences()
  for (const filePath of normalizedPaths) {
    if (
      (await protects(filePath)) ||
      mainFilePathKey(path.resolve(filePath)) === mainFilePathKey(path.resolve(vaultRoot))
    )
      continue
    try {
      if (
        !(await isPhysicalDirectory(path.dirname(filePath))) ||
        !(await fs.lstat(filePath)).isFile()
      )
        continue
      await fs.unlink(filePath)
      await clearTrackCache(filePath)
    } catch (error) {
      // set_items/mixtape_items 的删除事务已经登记下次启动重新核对。
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        log.error('[mixtape] 回收托管音频失败', { filePath, error })
      }
    }
  }
}
