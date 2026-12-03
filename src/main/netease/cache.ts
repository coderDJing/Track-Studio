import path from 'node:path'
import { createWriteStream } from 'node:fs'
import { readdir, rename, stat, unlink, utimes } from 'node:fs/promises'
import { Readable, Transform } from 'node:stream'
import fsExtra = require('fs-extra')
import { statIfPresent } from '../fileStat'
import store from '../store'
import { log } from '../log'
import { getNeteasePreviewCacheDir } from './paths'

/**
 * 试听缓存（磁盘 LRU）。
 *
 * 目的只有一个：同一首歌来回试听时不要每次都从 CDN 重新拉。
 * 它与 `.store`（「已下载」）是两回事——这里的东西随时可以被清掉，
 * 不影响任何列表状态，所以可以大方地设 10GB 上限。
 *
 * 只在**从第 0 字节开始的整段请求**上落缓存：音频元素 seek 时发的是
 * `bytes=NNN-` 的局部请求，那类请求直接透传，否则会把半截文件当成完整缓存。
 *
 * 文件名带上音质档位（`<songId>.v2.<level>.<ext>`）：下载要判断"缓存里这份
 * 是不是我想要的规格"，只看 songId 会把 MP3 当成无损拷进 `.store`。
 */

const DEFAULT_LIMIT_BYTES = 10 * 1024 * 1024 * 1024
const MIN_LIMIT_BYTES = 256 * 1024 * 1024

type CacheEntry = { path: string; level: string }

/** songId → 缓存文件；启动后第一次用到时扫描一次 */
type CacheIndex = Map<string, CacheEntry[]>
let index: { dir: string; entries: Promise<CacheIndex> } | null = null
const activeWrites = new Map<string, { controller: AbortController; done: Promise<void> }>()
const clearing = new Map<string, number>()
const scheduledEnforcement = new Set<string>()

export function getPreviewCacheLimitBytes(): number {
  const configured = Number(store.settingConfig?.neteasePreviewCacheBytes || 0)
  if (!Number.isFinite(configured) || configured <= 0) return DEFAULT_LIMIT_BYTES
  return Math.max(MIN_LIMIT_BYTES, Math.floor(configured))
}

const extFromContentType = (contentType: string): string => {
  const value = String(contentType || '').toLowerCase()
  if (value.includes('flac')) return 'flac'
  if (value.includes('mpeg') || value.includes('mp3')) return 'mp3'
  if (value.includes('mp4') || value.includes('m4a') || value.includes('aac')) return 'm4a'
  return ''
}

/** `<songId>.v2.<level>.<ext>`；旧缓存按请求档位命名，无法证明实际音质，只供离线试听 */
const parseCacheName = (name: string): { songId: string; level: string } | null => {
  const parts = name.split('.')
  if (parts.length < 2) return null
  const songId = parts[0]
  if (!songId) return null
  const level = parts.length === 4 && parts[1] === 'v2' ? parts[2] : ''
  return { songId, level }
}

async function scanIndex(dir: string): Promise<CacheIndex> {
  const map: CacheIndex = new Map()
  try {
    const entries = await readdir(dir)
    for (const name of entries) {
      if (name.endsWith('.part')) continue
      const parsed = parseCacheName(name)
      if (!parsed) continue
      const entry = { path: path.join(dir, name), level: parsed.level }
      const siblings = map.get(parsed.songId)
      if (siblings) siblings.push(entry)
      else map.set(parsed.songId, [entry])
    }
  } catch {
    // 目录还不存在：当作空缓存
  }
  return map
}

export function invalidatePreviewCacheIndex(): void {
  index = null
}

/**
 * 命中时顺带 touch 一下 mtime，LRU 才有意义。
 * 传了 `preferredLevel` 就只在档位一致时命中——下载复用要的是"同规格的那份"。
 */
export async function findPreviewCacheFile(
  songId: string,
  preferredLevel?: string,
  dir = getNeteasePreviewCacheDir()
): Promise<string | null> {
  if (index?.dir !== dir) index = { dir, entries: scanIndex(dir) }
  const map = await index.entries
  const entries = map.get(String(songId))
  if (!entries) return null
  const candidates = preferredLevel
    ? entries.filter((entry) => entry.level === preferredLevel)
    : [...entries.filter((entry) => entry.level), ...entries.filter((entry) => !entry.level)]
  for (const entry of candidates) {
    const info = await stat(entry.path).catch(() => null)
    if (info?.isFile() && info.size > 0) {
      const now = new Date()
      await utimes(entry.path, now, now).catch(() => {})
      return entry.path
    }
    const currentIndex = entries.indexOf(entry)
    if (currentIndex >= 0) entries.splice(currentIndex, 1)
  }
  return null
}

/**
 * 把上游流原样转发给播放器，同时写一份到 `finalPath`。
 *
 * 落盘的时序是这个函数唯一容易做错的地方：
 *   `end` → 文件流 flush → rename
 *   `close`（正常结束时紧跟在 `end` 之后）
 * 如果 `close` 也走"清理"逻辑，它会在 rename 之前把 `finalized` 置位并删掉 `.part`，
 * 于是缓存**永远落不了盘**——文件写完了、改名被跳过、临时文件还被删了。
 *
 * 因此：`close` 只在"没读完就断了"时清理；字节数到齐时把落盘完全交给 `end`。
 */
export function teeStreamToFile(options: {
  finalPath: string
  source: Readable
  expectedBytes: number
  signal?: AbortSignal
  onSettled?: (ok: boolean) => void
}): Readable {
  const { finalPath, source, expectedBytes } = options
  const partPath = `${finalPath}.part`
  const fileStream = createWriteStream(partPath)

  let bytes = 0
  let settled = false
  let cacheBroken = false
  let publishing = false

  const settle = (ok: boolean) => {
    if (settled) return
    settled = true
    options.signal?.removeEventListener('abort', abort)
    options.onSettled?.(ok)
  }

  const abort = () => {
    if (settled || publishing) return
    settled = true
    cacheBroken = true
    options.signal?.removeEventListener('abort', abort)
    // Windows 上 destroy() 不会立刻放开文件句柄，先等 close 再删，否则 .part 会留下。
    const removePart = () => {
      void unlink(partPath)
        .catch(() => {})
        .finally(() => options.onSettled?.(false))
    }
    const writable = fileStream as typeof fileStream & { closed?: boolean }
    if (writable.closed) {
      removePart()
      return
    }
    fileStream.once('close', removePart)
    fileStream.destroy()
  }

  options.signal?.addEventListener('abort', abort, { once: true })
  if (options.signal?.aborted) abort()

  // 缓存写失败绝不能影响播放：出错就闭嘴，继续把字节转发给播放器。
  fileStream.on('error', (error) => {
    cacheBroken = true
    log.warn('[netease] 试听缓存写入失败，改为纯流式', error)
  })

  const finish = () => {
    if (settled) return
    if (cacheBroken || bytes !== expectedBytes) {
      abort()
      return
    }
    publishing = true
    void rename(partPath, finalPath)
      .then(() => settle(true))
      .catch((error) => {
        log.warn('[netease] 试听缓存落盘失败', error)
        publishing = false
        abort()
      })
  }

  const tee = new Transform({
    transform(chunk, _encoding, callback) {
      bytes += chunk.length
      if (cacheBroken) {
        callback(null, chunk)
        return
      }
      let flushed = false
      try {
        flushed = fileStream.write(chunk)
      } catch {
        cacheBroken = true
      }
      if (flushed || cacheBroken) {
        callback(null, chunk)
        return
      }
      // 磁盘跟不上网络时把上游一起刹住：不管 write() 的返回值，
      // 一首 130MB 的无损会把整块文件堆在内存里（而且是边播边堆）。
      // 等到 drain 再放行；这个期间播放器只是暂时拿不到数据，不会卡死。
      const resume = () => {
        fileStream.off('drain', resume)
        fileStream.off('close', resume)
        fileStream.off('error', resume)
        callback(null, chunk)
      }
      fileStream.once('drain', resume)
      fileStream.once('close', resume)
      fileStream.once('error', resume)
    }
  })

  tee.on('end', () => {
    // 正常读完：等文件流把缓冲刷完再改名
    try {
      fileStream.end(() => finish())
    } catch {
      abort()
    }
  })
  tee.on('close', () => {
    // 正常结束这一路已经交给 'end' 了，别在这里抢着删
    if (settled) return
    if (tee.readableEnded) return
    abort()
  })
  tee.on('error', abort)
  source.once('error', (error) => tee.destroy(error))
  source.once('close', () => {
    if (!source.readableEnded && !tee.destroyed)
      tee.destroy(new Error('Preview stream closed before completion'))
  })
  tee.once('close', () => {
    if (!source.destroyed && !source.readableEnded) source.destroy()
  })

  return source.pipe(tee) as unknown as Readable
}

/**
 * 给试听流挂上缓存。
 *
 * 只有"看起来是完整文件"时才改名生效：字节数对不上（用户 seek 打断了、网络断了）
 * 就把 `.part` 删掉。判断依据是上游给的 content-length——没有这个头就不缓存，
 * 宁可少缓存也不要留半截文件。容器认不出来（`.bin`）同样不缓存：
 * 那种文件既放不出来也认不出，留着只会占地方。
 */
export function teeToPreviewCache(
  songId: string,
  level: string,
  contentType: string,
  source: Readable,
  expectedBytes: number,
  dir = getNeteasePreviewCacheDir()
): NodeJS.ReadableStream {
  if (clearing.has(dir) || !Number.isFinite(expectedBytes) || expectedBytes <= 0) return source
  const ext = extFromContentType(contentType)
  if (!ext) return source

  try {
    fsExtra.ensureDirSync(dir)
  } catch {
    return source
  }
  const safeLevel = /^[a-z0-9]+$/i.test(level) ? level.toLowerCase() : 'unknown'
  const finalPath = path.join(dir, `${songId}.v2.${safeLevel}.${ext}`)

  const writeKey = path.join(dir, songId)
  if (activeWrites.has(writeKey)) return source
  const controller = new AbortController()
  let finishWrite!: () => void
  const done = new Promise<void>((resolve) => {
    finishWrite = resolve
  })
  activeWrites.set(writeKey, { controller, done })

  return teeStreamToFile({
    finalPath,
    source,
    expectedBytes,
    signal: controller.signal,
    onSettled: async (ok) => {
      try {
        if (!ok || controller.signal.aborted) return
        await removeSiblingCacheFiles(songId, finalPath)
        if (index?.dir === dir) {
          const map = await index.entries
          map.set(String(songId), [{ path: finalPath, level: safeLevel }])
        }
        scheduleEnforce(dir)
      } finally {
        activeWrites.delete(writeKey)
        finishWrite()
      }
    }
  })
}

async function removeSiblingCacheFiles(songId: string, keepPath: string): Promise<void> {
  const dir = path.dirname(keepPath)
  try {
    const names = await readdir(dir)
    for (const name of names) {
      if (name.endsWith('.part')) continue
      const parsed = parseCacheName(name)
      if (!parsed || parsed.songId !== String(songId)) continue
      const abs = path.join(dir, name)
      if (abs === keepPath) continue
      // 播放器可能正读着这份，删不掉就算了
      await unlink(abs).catch(() => {})
    }
  } catch {}
}

function scheduleEnforce(dir: string): void {
  if (scheduledEnforcement.has(dir)) return
  scheduledEnforcement.add(dir)
  const timer = setTimeout(() => {
    scheduledEnforcement.delete(dir)
    void enforcePreviewCacheLimit(dir).catch((error) =>
      log.error('[netease] 试听缓存容量清理失败', error)
    )
  }, 2000)
  timer.unref?.()
}

/** 超过上限就按 mtime 从旧到新删，直到降回上限的 90% */
export async function enforcePreviewCacheLimit(
  dir = getNeteasePreviewCacheDir()
): Promise<{ removed: number; freedBytes: number }> {
  const limit = getPreviewCacheLimitBytes()
  const now = Date.now()
  let entries: Array<{ filePath: string; size: number; mtimeMs: number }> = []
  for (const name of await listPreviewCacheFiles(dir)) {
    const filePath = path.join(dir, name)
    const info = await statIfPresent(filePath)
    if (!info?.isFile()) continue
    if (name.endsWith('.part')) {
      const songId = parseCacheName(name)?.songId
      if (songId && activeWrites.has(path.join(dir, songId))) continue
      if (now - info.mtimeMs < 5 * 60 * 1000) continue
    }
    entries.push({ filePath, size: info.size, mtimeMs: info.mtimeMs })
  }

  const total = entries.reduce((sum, item) => sum + item.size, 0)
  if (total <= limit) return { removed: 0, freedBytes: 0 }

  const target = Math.floor(limit * 0.9)
  entries = entries.sort((left, right) => left.mtimeMs - right.mtimeMs)
  let current = total
  let removed = 0
  let freedBytes = 0
  let firstError: unknown
  for (const entry of entries) {
    if (current <= target) break
    try {
      await unlink(entry.filePath)
      current -= entry.size
      removed += 1
      freedBytes += entry.size
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') current -= entry.size
      else firstError ??= error
    }
  }
  if (index?.dir === dir) invalidatePreviewCacheIndex()
  if (current > limit && firstError) throw firstError
  return { removed, freedBytes }
}

async function listPreviewCacheFiles(dir: string) {
  try {
    return await readdir(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

export async function clearPreviewCache(): Promise<{ removed: number; freedBytes: number }> {
  const dir = getNeteasePreviewCacheDir()
  let removed = 0
  let freedBytes = 0
  let firstError: unknown
  clearing.set(dir, (clearing.get(dir) ?? 0) + 1)
  try {
    const writes = Array.from(activeWrites)
      .filter(([key]) => path.dirname(key) === dir)
      .map(([, write]) => write)
    for (const write of writes) write.controller.abort()
    await Promise.all(writes.map((write) => write.done))
    for (const name of await listPreviewCacheFiles(dir)) {
      const filePath = path.join(dir, name)
      try {
        const info = await statIfPresent(filePath)
        if (!info?.isFile()) continue
        await unlink(filePath)
        removed += 1
        freedBytes += info.size
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') firstError ??= error
      }
    }
    if (firstError) throw firstError
    return { removed, freedBytes }
  } finally {
    const remaining = clearing.get(dir)! - 1
    if (remaining) clearing.set(dir, remaining)
    else clearing.delete(dir)
    if (index?.dir === dir) invalidatePreviewCacheIndex()
  }
}

export async function getPreviewCacheUsage(): Promise<{ count: number; bytes: number }> {
  const dir = getNeteasePreviewCacheDir()
  let count = 0
  let bytes = 0
  for (const name of await listPreviewCacheFiles(dir)) {
    const info = await statIfPresent(path.join(dir, name))
    if (!info?.isFile()) continue
    count += 1
    bytes += info.size
  }
  return { count, bytes }
}
