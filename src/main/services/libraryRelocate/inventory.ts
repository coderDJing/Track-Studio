import fs from 'fs-extra'
import { open, statfs } from 'node:fs/promises'
import path from 'node:path'
import { MANIFEST_FILE_NAME } from '../../databaseManifest'
import { cueSignature } from '../../setLibrarySync/trackedCues'
import { LEGACY_SCAN_NAME, SCAN_NAME, SCAN_LOCK } from '../../setLibrarySync/scanStorage'
import {
  LIBRARY_RELOCATE_DEST_MARKER,
  LIBRARY_RELOCATE_MERGE_MARKERS,
  LibraryRelocateError
} from './types'
import { isPathInside, pathsEqual, relocateNameKey } from './paths'
import type { LibraryInventory, LibraryInventoryFile } from './types'

const SQLITE_FILE_NAME = 'FRKB.database.sqlite'
const IGNORED_NAMES = new Set([
  LIBRARY_RELOCATE_DEST_MARKER,
  `${LIBRARY_RELOCATE_DEST_MARKER}.tmp`,
  'Thumbs.db',
  'desktop.ini',
  '.DS_Store'
])

export const isIgnoredRelocateName = (name: string): boolean => IGNORED_NAMES.has(name)

// macOS 在 exFAT 上为文件和目录生成 AppleDouble。仅凭 ._ 前缀不能排除用户文件。
const isAppleDouble = async (filePath: string): Promise<boolean> => {
  const file = await open(filePath, 'r')
  try {
    const header = Buffer.alloc(26)
    const { bytesRead } = await file.read(header)
    return (
      bytesRead === header.length &&
      header.readUInt32BE(0) === 0x00051607 &&
      header.readUInt32BE(4) === 0x00020000 &&
      header.readUInt16BE(24) > 0
    )
  } finally {
    await file.close()
  }
}

export const isFrkbLibraryRoot = async (dirPath: string): Promise<boolean> => {
  const root = String(dirPath || '').trim()
  if (!root) return false
  try {
    if (await fs.pathExists(path.join(root, MANIFEST_FILE_NAME))) return true
    const hasSqlite = await fs.pathExists(path.join(root, SQLITE_FILE_NAME))
    const libraryStat = await fs.stat(path.join(root, 'library')).catch(() => null)
    return hasSqlite && !!libraryStat?.isDirectory()
  } catch {
    return false
  }
}

export const findLibraryRootUpwards = async (startDir: string): Promise<string | null> => {
  let current = path.resolve(String(startDir || '').trim())
  for (let i = 0; i < 40; i += 1) {
    if (await isFrkbLibraryRoot(current)) return current
    const parent = path.dirname(current)
    if (!parent || pathsEqual(parent, current)) break
    current = parent
  }
  return null
}

export const hasIncompleteLibraryMergeWork = async (libraryRoot: string): Promise<boolean> => {
  for (const marker of LIBRARY_RELOCATE_MERGE_MARKERS) {
    if (await fs.pathExists(path.join(libraryRoot, marker))) return true
  }
  return false
}

export const collectLibraryInventory = async (
  root: string,
  options: { allowLinks?: boolean } = {}
): Promise<LibraryInventory> => {
  const files: LibraryInventoryFile[] = []
  const directories: string[] = []
  const setCacheRoot = path.join(root, '.set-sync-cache')
  let totalBytes = 0

  const walk = async (dirPath: string): Promise<void> => {
    const entries = await fs.readdir(dirPath, { withFileTypes: true })
    const names = new Set<string>()
    for (const entry of entries) {
      const key = relocateNameKey(entry.name)
      if (names.has(key)) {
        throw new LibraryRelocateError(
          'VERIFY_FAILED',
          `文件名规范化后冲突：${path.join(dirPath, entry.name)}`
        )
      }
      names.add(key)
    }
    for (const entry of entries) {
      if (isIgnoredRelocateName(entry.name)) continue
      // 仅跳过两代 SET 扫描临时目录和空锁文件，保留事务恢复、断点下载等数据。
      if (
        dirPath === setCacheRoot &&
        entry.isDirectory() &&
        (LEGACY_SCAN_NAME.test(entry.name) || SCAN_NAME.test(entry.name))
      ) {
        continue
      }
      const absPath = path.join(dirPath, entry.name)
      const stat = await fs.lstat(absPath)
      if (dirPath === setCacheRoot && entry.name === SCAN_LOCK && stat.isFile() && !stat.size)
        continue
      if (entry.isDirectory() && stat.isDirectory()) {
        if (absPath !== setCacheRoot) directories.push(path.relative(root, absPath))
        await walk(absPath)
        continue
      }
      if (entry.isSymbolicLink() && options.allowLinks) continue
      if (!entry.isFile() || !stat.isFile()) {
        throw new LibraryRelocateError('UNSUPPORTED_ENTRY', absPath)
      }
      if (
        entry.name.startsWith('._') &&
        names.has(relocateNameKey(entry.name.slice(2))) &&
        (await isAppleDouble(absPath))
      ) {
        continue
      }
      files.push({
        relativePath: path.relative(root, absPath),
        absPath,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        signature: cueSignature(stat)
      })
      totalBytes += stat.size
    }
  }

  await walk(root)
  return { files, directories, totalBytes }
}

export const getAvailableBytes = async (targetDir: string): Promise<number | null> => {
  try {
    const stats = await statfs(targetDir)
    const available = Number(stats.bavail) * Number(stats.bsize)
    return Number.isFinite(available) && available >= 0 ? available : null
  } catch {
    return null
  }
}

export const isSameVolume = async (sourcePath: string, parentPath: string): Promise<boolean> => {
  try {
    const sourceStat = await fs.stat(sourcePath)
    const parentStat = await fs.stat(parentPath)
    if (sourceStat.dev !== parentStat.dev) return false
    return pathsEqual(path.parse(sourcePath).root, path.parse(parentPath).root)
  } catch {
    return false
  }
}

export const assertNotNestedRelocate = (
  sourcePath: string,
  destPath: string,
  parentPath: string
) => {
  if (pathsEqual(sourcePath, destPath) || pathsEqual(sourcePath, parentPath)) {
    return 'SAME_PATH' as const
  }
  if (isPathInside(destPath, sourcePath) || isPathInside(parentPath, sourcePath)) {
    return 'NESTED_PATH' as const
  }
  if (isPathInside(sourcePath, destPath)) {
    return 'NESTED_PATH' as const
  }
  return null
}
