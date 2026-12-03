import path from 'node:path'
import fs from 'fs-extra'
import { runWithConcurrency } from '../nodeTaskUtils'
import { uniqueScanPaths } from '../filePathComparison'
import { collectPlaylistAudioFiles, isAudioConversionTempFile } from './playlistAudioFiles'

export type PlaylistFileStat = {
  file: string
  key: string
  size: number
  mtimeMs: number
}

/** 一次"枚举 + stat"的完整产出。perf 字段只用于埋点，别拿去做业务判断。 */
export type PlaylistFileStatScan = {
  files: PlaylistFileStat[]
  /** 未能读取的目录或文件条目数。> 0 说明这份列表不完整，身份摘要不可用。 */
  skipped: number
  /** 'native' = 枚举与 stat 在原生层一遍做完；'js' = 原生模块不可用，走两轮 JS 实现。 */
  mode: 'native' | 'js'
  listMs: number
  /** 单独 stat 的耗时；native 模式恒为 0（已经折进 listMs）。 */
  statMs: number
}

type NativeAudioFileStat = {
  file: string
  size: number
  mtimeMs: number
}

type NativeAudioFileScanResult = {
  files: NativeAudioFileStat[]
  skipped: number
}

type RustPlaylistScanBinding = {
  listAudioFilesWithStat?: (
    dir: string,
    audioExts: string[]
  ) => NativeAudioFileScanResult | Promise<NativeAudioFileScanResult>
}

let rustPlaylistScanBinding: RustPlaylistScanBinding | null | undefined

/**
 * 原生绑定必须在函数里惰性 require：songListScanWorker 走 worker_threads 起线程，
 * 模块顶层 require 会在 nativeModuleSetup 补好 DLL 搜索路径之前就跑。
 */
const loadRustPlaylistScanBinding = (): RustPlaylistScanBinding | null => {
  if (rustPlaylistScanBinding !== undefined) return rustPlaylistScanBinding
  try {
    const binding = require('rust_package') as RustPlaylistScanBinding
    if (typeof binding.listAudioFilesWithStat !== 'function') {
      rustPlaylistScanBinding = null
      return null
    }
    rustPlaylistScanBinding = binding
    return binding
  } catch {
    rustPlaylistScanBinding = null
    return null
  }
}

/** 打开/扫描歌单时的 stat 并发上限，避免机械盘被打满。 */
export const PLAYLIST_STAT_CONCURRENCY = 8

export const normalizePlaylistPathKey = (value: string): string => {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

async function listPlaylistAudioFiles(pathsToScan: string[], audioExt: string[]) {
  const filesByKey = new Map<string, string>()
  let skipped = 0
  const append = (file: string) => {
    const key = normalizePlaylistPathKey(file)
    if (!filesByKey.has(key)) filesByKey.set(key, file)
  }
  for (const filePath of pathsToScan) {
    const stats = await fs.stat(filePath)
    if (stats.isFile()) {
      const ext = path.extname(filePath).toLowerCase()
      if (audioExt.includes(ext) && !isAudioConversionTempFile(filePath)) {
        append(filePath)
      }
    } else if (stats.isDirectory()) {
      const files = await collectPlaylistAudioFiles(filePath, audioExt, {
        onSkippedDirectory: () => {
          skipped += 1
        }
      })
      for (const file of files) append(file)
    }
  }
  return { files: [...filesByKey.values()], skipped }
}

async function statPlaylistAudioFiles(songFileUrls: string[]): Promise<PlaylistFileStat[]> {
  if (songFileUrls.length === 0) return []
  const tasks = songFileUrls.map((file) => async () => {
    const st = await fs.stat(file)
    if (!st.isFile()) return null
    return {
      file,
      key: normalizePlaylistPathKey(file),
      size: st.size,
      mtimeMs: st.mtimeMs
    } satisfies PlaylistFileStat
  })
  const { results } = await runWithConcurrency(tasks, { concurrency: PLAYLIST_STAT_CONCURRENCY })
  const filesStatList: PlaylistFileStat[] = []
  for (const item of results) {
    if (!item || item instanceof Error) continue
    filesStatList.push(item)
  }
  return filesStatList
}

// 系统打开的路径来自用户的任意目录，只读取点名的普通文件。
export async function statExternalPlaybackFiles(
  paths: string[],
  audioExt: string[]
): Promise<PlaylistFileStatScan> {
  const startedAt = Date.now()
  const candidates = paths.filter((file) => audioExt.includes(path.extname(file).toLowerCase()))
  const files = await statPlaylistAudioFiles(candidates)
  return {
    files,
    skipped: paths.length - files.length,
    mode: 'js',
    listMs: 0,
    statMs: Date.now() - startedAt
  }
}

/**
 * 枚举歌单目录并同时拿到每首的 size / mtimeMs。
 *
 * 原生路径（Windows 上 FindFirstFileW 的 find-data 已经带了 size 和时间戳，
 * 取 metadata 不额外发系统调用）把原来"枚举一遍 + 逐个 stat 一遍"压成一遍，
 * 少一轮 libuv 线程池排队和一次跨 JS 边界的往返。
 *
 * 保留 JS 路径不是"兜底掩盖问题"：`.node` 是 gitignore 的按平台产物，没跑过
 * `napi build` 的仓库根本 require 不到原生模块。两条路径的输出必须逐字一致
 * （顺序、size、mtimeMs），`rust_package/__test__/playlist_scan.spec.mjs` 负责对账。
 *
 * 注意 `fs.stat(filePath)` 的抛错必须继续往外抛：歌单目录被删掉时要让上层看到错误，
 * 不能悄悄变成一份"空列表"，否则会被当权威快照存下去。
 */
export async function listPlaylistAudioFilesWithStat(
  scanPath: string | string[],
  audioExt: string[]
): Promise<PlaylistFileStatScan> {
  const startedAt = Date.now()
  const pathsToScan = uniqueScanPaths(
    (Array.isArray(scanPath) ? scanPath : [scanPath]).filter(Boolean)
  )
  const normalizedExts = audioExt.map((ext) => String(ext || '').toLowerCase()).filter(Boolean)
  const binding = loadRustPlaylistScanBinding()
  const listAudioFilesWithStat = binding?.listAudioFilesWithStat
  if (!listAudioFilesWithStat) {
    const listed = await listPlaylistAudioFiles(pathsToScan, normalizedExts)
    const listMs = Date.now() - startedAt
    const statStartedAt = Date.now()
    const files = await statPlaylistAudioFiles(listed.files)
    return {
      files,
      skipped: listed.skipped + listed.files.length - files.length,
      mode: 'js',
      listMs,
      statMs: Date.now() - statStartedAt
    }
  }

  const filesByKey = new Map<string, PlaylistFileStat>()
  const append = (entry: NativeAudioFileStat) => {
    const key = normalizePlaylistPathKey(entry.file)
    if (!filesByKey.has(key) && !isAudioConversionTempFile(entry.file)) {
      filesByKey.set(key, { file: entry.file, key, size: entry.size, mtimeMs: entry.mtimeMs })
    }
  }
  let skipped = 0
  for (const filePath of pathsToScan) {
    const stats = await fs.stat(filePath)
    if (stats.isFile()) {
      if (normalizedExts.includes(path.extname(filePath).toLowerCase())) {
        append({ file: filePath, size: stats.size, mtimeMs: stats.mtimeMs })
      }
      continue
    }
    if (!stats.isDirectory()) continue
    // 原生侧用 Path::join 拼路径，只有分隔符已经规整时才和 path.join 逐字一致。
    const scanned = await listAudioFilesWithStat(path.normalize(filePath), normalizedExts)
    for (const item of scanned.files) append(item)
    skipped += scanned.skipped
  }
  return {
    files: [...filesByKey.values()],
    skipped,
    mode: 'native',
    listMs: Date.now() - startedAt,
    statMs: 0
  }
}

export async function resolvePlaylistCacheRoot(scanPath: string | string[]): Promise<string> {
  const roots =
    typeof scanPath === 'string' ? [scanPath] : uniqueScanPaths(scanPath.filter(Boolean))
  const cacheBase = roots.length === 1 ? roots[0] : ''
  if (!cacheBase) return ''
  try {
    if ((await fs.stat(cacheBase)).isDirectory()) {
      return cacheBase
    }
  } catch {}
  return ''
}
