import path from 'node:path'
import { realpath } from 'node:fs/promises'
import store from '../store'
import { isNeteasePendingPath } from '../../shared/netease'
import { mainFilePathKey } from '../filePathComparison'
import { getLibraryDb } from '../libraryDb'

// 旧库会留下迁移前的绝对路径，也有相对 library 的记录。两个平台读过的库均须保护。
// 此处大小写或 Unicode 等价只会多保留文件，不会把一个引用错判为已失效。
const portable = (value: string) =>
  path.posix.normalize(value.replace(/\\/g, '/')).normalize('NFC').toLowerCase()
const managedKey = (value: string) => {
  const normalized = '/' + portable(value)
  for (const marker of ['/__set_custody__/', '/.mixtape_vault/', '/.store/']) {
    const offset = normalized.indexOf(marker)
    if (offset >= 0) return normalized.slice(offset)
  }
  return normalized
}

const recoveryName = (value: string) => {
  const name = path.posix.parse(portable(value))
  return name.name.replace(/\s*\(\d+\)$/, '') + name.ext
}

export function readManagedAudioReferences() {
  const db = getLibraryDb()
  if (!db) throw new Error('音乐库不可读，无法核对托管音频引用')
  const keys = new Set<string>()
  const recoveryNames = new Set<string>()
  const playlistPaths = new Set<string>()
  const library = path.resolve(store.databaseDir, 'library')
  for (const row of db
    .prepare<{ file_path: string; mixtape: number }>(
      `
    SELECT file_path, 1 AS mixtape FROM mixtape_items
    UNION ALL SELECT file_path, 0 FROM set_items
    UNION ALL SELECT location_path, -1 FROM curated_sync_files WHERE location = 'custody' AND location_path IS NOT NULL
    UNION ALL SELECT relative_path, -1 FROM track_version_files WHERE relative_path IS NOT NULL
    UNION ALL SELECT file_path, -1 FROM netease_file
    UNION ALL SELECT asset.value, -1
      FROM mixtape_projects AS project,
           json_each(CASE WHEN json_valid(project.info_json) THEN project.info_json END,
                     '$.studioSampleAssets') AS asset
      WHERE asset.type = 'text'
  `
    )
    .iterate()) {
    const key = managedKey(row.file_path)
    keys.add(key)
    // Mixtape 的历史路径恢复会按原文件名及 "(序号)" 后缀寻找托管副本。
    if (row.mixtape >= 0 && !isNeteasePendingPath(row.file_path)) {
      playlistPaths.add(path.resolve(library, row.file_path.replace(/\\/g, '/')))
    }
    if (row.mixtape === 1 && !key.startsWith('/.mixtape_vault/')) {
      recoveryNames.add(recoveryName(row.file_path))
    }
  }
  // 用户的歌单可能通过目录链接或文件链接引用这份音频。仅在存在候选残留时查盘。
  async function resolvePlaylistLinks() {
    const paths = [...playlistPaths]
    for (let index = 0; index < paths.length; index += 32) {
      await Promise.all(
        paths.slice(index, index + 32).map(async (file) => {
          try {
            keys.add(managedKey(await realpath(file)))
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code
            if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error
          }
        })
      )
    }
  }
  let links: Promise<void> | undefined
  return async (filePath: string) => {
    const key = managedKey(filePath)
    if (
      keys.has(key) ||
      (key.startsWith('/.mixtape_vault/') && recoveryNames.has(recoveryName(filePath)))
    )
      return true
    links ??= resolvePlaylistLinks()
    await links
    return keys.has(key)
  }
}

/** 库根本身可以有别名；其下的目录链接不能作为自动回收的目标。 */
export async function createLibraryDirectoryCheck(root: string) {
  const physicalRoot = await realpath(root)
  return async (directory: string) => {
    const relative = path.relative(root, directory)
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
      return false
    try {
      return (
        mainFilePathKey(await realpath(directory)) ===
        mainFilePathKey(path.join(physicalRoot, relative))
      )
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  }
}
