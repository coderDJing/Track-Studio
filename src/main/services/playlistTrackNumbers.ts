import type { Stats } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import store from '../store'
import { getCoreFsDirName } from '../coreLibraries'
import { runWithConcurrency } from '../nodeTaskUtils'
import { collectPlaylistAudioFiles } from './playlistAudioFiles'
import * as LibraryCacheDb from '../libraryCacheDb'
import { findSongListRootByPath } from '../libraryTreeDb'
import type { SongCacheEntry } from '../libraryCacheDb/types'
import type { ISongInfo } from '../../types/globals'
import { buildLiteSongInfo, applyLiteDefaults } from './songInfoLite'

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const pendingTrackNumberWrites = new Map<string, Promise<unknown>>()

type PlaylistTrackNumberEnsureResult = {
  changed: boolean
  initialized: boolean
  repaired: boolean
}

const normalizePath = (value: string) => {
  const resolved = path.resolve(String(value || ''))
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export const normalizePlaylistTrackNumber = (value: unknown): number | undefined => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return undefined
  const rounded = Math.floor(numeric)
  if (rounded <= 0) return undefined
  return rounded
}

const compareStableFilePath = (listRoot: string, leftPath: string, rightPath: string) => {
  const leftRelative = path.relative(listRoot, leftPath).replace(/\\/g, '/')
  const rightRelative = path.relative(listRoot, rightPath).replace(/\\/g, '/')
  const relativeCompare = collator.compare(leftRelative, rightRelative)
  if (relativeCompare !== 0) return relativeCompare
  const leftName = path.basename(leftPath)
  const rightName = path.basename(rightPath)
  const nameCompare = collator.compare(leftName, rightName)
  if (nameCompare !== 0) return nameCompare
  return collator.compare(leftPath, rightPath)
}

const compareStableSong = (listRoot: string, left: ISongInfo, right: ISongInfo) =>
  compareStableFilePath(listRoot, left.filePath, right.filePath)

const isSupportedPlaylistTrackNumberListRoot = (listRoot: string) => {
  const dbRoot = String(store.databaseDir || '').trim()
  if (!dbRoot || !listRoot) return false
  const resolvedListRoot = normalizePath(listRoot)
  const coreRoots = [
    path.join(dbRoot, 'library', getCoreFsDirName('FilterLibrary')),
    path.join(dbRoot, 'library', getCoreFsDirName('CuratedLibrary'))
  ].map((item) => normalizePath(item))
  return coreRoots.some(
    (rootPath) =>
      resolvedListRoot === rootPath || resolvedListRoot.startsWith(`${rootPath}${path.sep}`)
  )
}

const hasContinuousTrackNumbers = (songs: ISongInfo[]) => {
  if (songs.length === 0) return true
  const numbers = songs.map((song) => normalizePlaylistTrackNumber(song.playlistTrackNumber))
  if (numbers.some((value) => value === undefined)) return false
  const normalized = numbers as number[]
  const unique = new Set(normalized)
  if (unique.size !== songs.length) return false
  const max = Math.max(...normalized)
  const min = Math.min(...normalized)
  return min === 1 && max === songs.length
}

const buildRepairOrder = (songs: ISongInfo[], listRoot: string) =>
  [...songs].sort((left, right) => {
    const leftNumber = normalizePlaylistTrackNumber(left.playlistTrackNumber)
    const rightNumber = normalizePlaylistTrackNumber(right.playlistTrackNumber)
    if (leftNumber !== undefined && rightNumber !== undefined && leftNumber !== rightNumber) {
      return leftNumber - rightNumber
    }
    if (leftNumber !== undefined && rightNumber === undefined) return -1
    if (leftNumber === undefined && rightNumber !== undefined) return 1
    return compareStableSong(listRoot, left, right)
  })

export const ensurePlaylistTrackNumbers = (
  songs: ISongInfo[],
  listRoot: string
): PlaylistTrackNumberEnsureResult => {
  if (!isSupportedPlaylistTrackNumberListRoot(listRoot) || songs.length === 0) {
    return { changed: false, initialized: false, repaired: false }
  }
  const numberedCount = songs.filter(
    (song) => normalizePlaylistTrackNumber(song.playlistTrackNumber) !== undefined
  ).length
  if (numberedCount === songs.length && hasContinuousTrackNumbers(songs)) {
    return { changed: false, initialized: false, repaired: false }
  }

  const orderedSongs =
    numberedCount <= 0
      ? [...songs].sort((left, right) => compareStableSong(listRoot, left, right))
      : buildRepairOrder(songs, listRoot)

  let changed = false
  orderedSongs.forEach((song, index) => {
    const nextNumber = index + 1
    if (normalizePlaylistTrackNumber(song.playlistTrackNumber) !== nextNumber) {
      changed = true
    }
    song.playlistTrackNumber = nextNumber
  })

  return {
    changed,
    initialized: numberedCount <= 0 && changed,
    repaired: numberedCount > 0 && changed
  }
}

export const sortSongsByPlaylistTrackNumber = (songs: ISongInfo[], listRoot: string) => {
  if (!isSupportedPlaylistTrackNumberListRoot(listRoot)) return [...songs]
  return [...songs].sort((left, right) => {
    const leftNumber = normalizePlaylistTrackNumber(left.playlistTrackNumber)
    const rightNumber = normalizePlaylistTrackNumber(right.playlistTrackNumber)
    if (leftNumber !== undefined && rightNumber !== undefined && leftNumber !== rightNumber) {
      return leftNumber - rightNumber
    }
    if (leftNumber !== undefined && rightNumber === undefined) return -1
    if (leftNumber === undefined && rightNumber !== undefined) return 1
    return compareStableSong(listRoot, left, right)
  })
}

type PlaylistOrderKey = {
  filePath: string
  trackNumber: number | undefined
  relativePath: string
  baseName: string
}

const buildPlaylistOrderKey = (
  filePath: string,
  cacheMapByNormalizedPath: Map<string, SongCacheEntry>,
  listRoot: string
): PlaylistOrderKey => ({
  filePath,
  trackNumber: normalizePlaylistTrackNumber(
    cacheMapByNormalizedPath.get(normalizePath(filePath))?.info?.playlistTrackNumber
  ),
  relativePath: path.relative(listRoot, filePath).replace(/\\/g, '/'),
  baseName: path.basename(filePath)
})

/** 与 `compareStableFilePath` 同序，只是吃预计算好的键。 */
const comparePlaylistOrderKey = (left: PlaylistOrderKey, right: PlaylistOrderKey) => {
  const leftNumber = left.trackNumber
  const rightNumber = right.trackNumber
  if (leftNumber !== undefined && rightNumber !== undefined && leftNumber !== rightNumber) {
    return leftNumber - rightNumber
  }
  if (leftNumber !== undefined && rightNumber === undefined) return -1
  if (leftNumber === undefined && rightNumber !== undefined) return 1
  const relativeCompare = collator.compare(left.relativePath, right.relativePath)
  if (relativeCompare !== 0) return relativeCompare
  const nameCompare = collator.compare(left.baseName, right.baseName)
  if (nameCompare !== 0) return nameCompare
  return collator.compare(left.filePath, right.filePath)
}

/**
 * 排序键先算一遍再排。
 *
 * 原来的比较器在每次比较里现算 `normalizePath`（path.resolve + 小写）和
 * `compareStableFilePath`（path.relative + 正则 + Intl.Collator）。n log n 次比较下，
 * 同一个路径的这些字符串操作会被重复上千次，而它们的值只由路径本身决定。整理几百首的
 * 歌单时这段是秒级收尾里实打实的一块。
 */
const resolveExistingOrder = (
  currentFiles: string[],
  cacheMapByNormalizedPath: Map<string, SongCacheEntry>,
  listRoot: string
) =>
  currentFiles
    .map((filePath) => buildPlaylistOrderKey(filePath, cacheMapByNormalizedPath, listRoot))
    .sort(comparePlaylistOrderKey)
    .map((key) => key.filePath)

const toNormalizedCacheMap = (cacheMap: Map<string, SongCacheEntry>) =>
  new Map(
    [...cacheMap.entries()].map(([filePath, entry]) => [normalizePath(filePath), entry] as const)
  )

const writeTrackNumberOrder = async (
  listRoot: string,
  resolveOrder: (existingOrder: string[], filesByKey: ReadonlyMap<string, string>) => string[],
  requireFullOrder = false
) => {
  if (!isSupportedPlaylistTrackNumberListRoot(listRoot)) {
    return { updated: false, total: 0 }
  }
  const databaseDir = store.databaseDir
  const key = normalizePath(listRoot)
  const previous = pendingTrackNumberWrites.get(key)
  const write = async () => {
    if (databaseDir !== store.databaseDir) return { updated: false, total: 0 }
    const root = await fs.stat(listRoot)
    if (!root.isDirectory()) throw new Error('目标歌单目录已不存在')
    const files = await collectPlaylistAudioFiles(listRoot, store.settingConfig.audioExt || [], {
      failOnReadError: true
    })
    const filesByKey = new Map<string, string>()
    for (const file of files) {
      const filePath = path.resolve(file)
      const key = normalizePath(filePath)
      if (!filesByKey.has(key)) filesByKey.set(key, filePath)
    }
    const { results: stats } = await runWithConcurrency(
      [...filesByKey.values()].map((filePath) => async () => {
        const stat = await fs.stat(filePath)
        if (!stat.isFile()) throw new Error('歌单曲目已变化，请重试')
        return [filePath, stat] as const
      }),
      { concurrency: 8 }
    )
    const fileStats = new Map<string, Stats>()
    for (const result of stats) {
      if (result instanceof Error) throw result
      fileStats.set(...result)
    }
    const currentRoot = await fs.stat(listRoot)
    if (
      !currentRoot.isDirectory() ||
      currentRoot.dev !== root.dev ||
      currentRoot.ino !== root.ino
    ) {
      throw new Error('目标歌单目录已变化，请重试')
    }
    if (databaseDir !== store.databaseDir) return { updated: false, total: 0 }
    const cacheMap = await LibraryCacheDb.loadSongCache(listRoot)
    if (!cacheMap || databaseDir !== store.databaseDir) return { updated: false, total: 0 }
    const cacheByKey = toNormalizedCacheMap(cacheMap)
    const existingOrder = resolveExistingOrder([...filesByKey.values()], cacheByKey, listRoot)
    const finalOrder = resolveOrder(existingOrder, filesByKey)
    const nextEntries = new Map<string, SongCacheEntry>()
    finalOrder.forEach((filePath, index) => {
      const cached = cacheByKey.get(normalizePath(filePath))
      const stat = fileStats.get(filePath)!
      const info = cached?.info
        ? applyLiteDefaults({ ...cached.info }, filePath)
        : buildLiteSongInfo(filePath)
      info.filePath = filePath
      info.playlistTrackNumber = index + 1
      // 序号更新未重新读取标签，旧元数据必须保留原来的文件身份。
      nextEntries.set(filePath, {
        size: cached?.size ?? stat.size,
        mtimeMs: cached?.mtimeMs ?? stat.mtimeMs,
        info
      })
    })
    const updated = await LibraryCacheDb.replaceSongCache(listRoot, nextEntries, {
      update: { kind: 'track-numbers', baseline: cacheMap, requireFullOrder }
    })
    return { updated, total: nextEntries.size }
  }
  const task = previous ? previous.then(write, write) : write()
  pendingTrackNumberWrites.set(key, task)
  try {
    return await task
  } finally {
    if (pendingTrackNumberWrites.get(key) === task) pendingTrackNumberWrites.delete(key)
  }
}

const findOrderedFiles = (order: string[], filesByKey: ReadonlyMap<string, string>) => {
  const matched = new Set<string>()
  for (const file of order) {
    const filePath = filesByKey.get(normalizePath(file))
    if (filePath) matched.add(filePath)
  }
  return matched
}

export const setSongListTrackNumbersByOrder = (params: {
  listRoot: string
  orderedFilePaths: string[]
  requireCompletePlaylist?: boolean
}) => {
  const { listRoot, orderedFilePaths, requireCompletePlaylist } = params
  return writeTrackNumberOrder(
    listRoot,
    (existing, files) => {
      const ordered = findOrderedFiles(orderedFilePaths, files)
      if (
        requireCompletePlaylist &&
        (ordered.size !== files.size || ordered.size !== orderedFilePaths.length)
      ) {
        throw new Error('歌单曲目已变化，请重试')
      }
      return [...ordered, ...existing.filter((filePath) => !ordered.has(filePath))]
    },
    requireCompletePlaylist
  )
}

export const appendSongListTrackNumbers = (params: {
  listRoot: string
  appendedFilePaths: string[]
}) =>
  writeTrackNumberOrder(params.listRoot, (existing, files) => {
    const appended = findOrderedFiles(params.appendedFilePaths, files)
    return [...existing.filter((filePath) => !appended.has(filePath)), ...appended]
  })

// 回收站删除的序号整理可能仍在后台读取旧文件清单。先等它落盘，再迁回原曲缓存。
export async function waitForPlaylistTrackNumberWrites(listRoot: string): Promise<void> {
  const pending = pendingTrackNumberWrites.get(normalizePath(listRoot))
  // 上次整理失败由该操作处理；撤销会独立核对目录，不能把旧错误误报为待恢复文件已变。
  if (pending) await Promise.allSettled([pending])
}

export async function restoreSongListTrackNumber(
  listRoot: string,
  filePath: string,
  trackNumber?: number
): Promise<number> {
  let restoredNumber = 0
  const { updated } = await writeTrackNumberOrder(listRoot, (existing, files) => {
    const restored = files.get(normalizePath(filePath))
    if (!restored) throw new Error('撤销的曲目不在原歌单中')
    existing.splice(existing.indexOf(restored), 1)
    // 原歌单未初始化序号时使用初始文件排序，不能沿用移入精选库后分配的曲序。
    const requested = normalizePlaylistTrackNumber(trackNumber)
    const index = requested
      ? requested - 1
      : existing.findIndex((file) => compareStableFilePath(listRoot, file, restored) > 0)
    restoredNumber = (index < 0 ? existing.length : Math.min(index, existing.length)) + 1
    existing.splice(restoredNumber - 1, 0, restored)
    return existing
  })
  if (!updated) throw new Error('未能恢复原歌单序号')
  return restoredNumber
}

export const compactSongListTrackNumbers = (listRoot: string) =>
  writeTrackNumberOrder(listRoot, (existing) => existing)

export const compactSongListTrackNumbersByFilePaths = async (filePaths: string[]) => {
  const roots = new Map<string, string>()
  // 一批被删文件通常同属一个歌单目录，而 findSongListRootByPath 每调一次都要沿库树做
  // 若干次同步 SQLite 查询。这里按目录在单次调用内去重，避免对每个文件重复解析。
  const rootByDir = new Map<string, string | null>()
  for (const rawPath of Array.isArray(filePaths) ? filePaths : []) {
    const filePath = String(rawPath || '').trim()
    if (!filePath) continue
    const dir = path.dirname(filePath)
    const dirKey = normalizePath(dir)
    let songListRoot = rootByDir.get(dirKey)
    if (songListRoot === undefined) {
      songListRoot = await findSongListRootByPath(dir)
      rootByDir.set(dirKey, songListRoot)
    }
    if (!songListRoot || !isSupportedPlaylistTrackNumberListRoot(songListRoot)) continue
    roots.set(normalizePath(songListRoot), songListRoot)
  }

  let updated = false
  let total = 0
  for (const songListRoot of roots.values()) {
    const result = await compactSongListTrackNumbers(songListRoot)
    updated = updated || Boolean(result.updated)
    total += Number(result.total || 0)
  }

  return {
    updated,
    total,
    roots: roots.size
  }
}

export { isSupportedPlaylistTrackNumberListRoot }
