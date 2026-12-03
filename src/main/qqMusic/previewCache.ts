import { pipeline, Readable, Transform } from 'node:stream'
import store from '../store'
type Metadata = { statusCode: number; headers: Record<string, string>; mimeType: string }
type Entry = Metadata & { bytes: Buffer }
const entries = new Map<string, Entry>()
let used = 0
let reserved = 0
const pendingBuffers = new Map<Buffer[], number>()
const limit = () =>
  Math.min(128, Math.max(0, store.settingConfig?.qqMusicPreviewCacheMiB ?? 32)) * 1024 * 1024
function release(chunks: Buffer[]) {
  const size = pendingBuffers.get(chunks)
  if (size === undefined) return
  pendingBuffers.delete(chunks)
  chunks.length = 0
  reserved -= size
}

function responseSize(meta: Metadata) {
  const length = Number(meta.headers['content-length'])
  if (!Number.isSafeInteger(length) || length <= 0) return 0
  if (meta.statusCode === 200) return meta.headers['content-range'] ? 0 : length
  if (meta.statusCode !== 206) return 0
  const match = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(meta.headers['content-range'] ?? '')
  if (!match) return 0
  const start = Number(match[1])
  const end = Number(match[2])
  const total = match[3] === '*' ? null : Number(match[3])
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end - start + 1 !== length) {
    return 0
  }
  return total === null || (Number.isSafeInteger(total) && end < total) ? length : 0
}

function enforce(extra = 0) {
  for (const [key, e] of entries) {
    if (used + reserved + extra <= limit()) break
    entries.delete(key)
    used -= e.bytes.length
  }
  for (const chunks of pendingBuffers.keys()) {
    if (used + reserved + extra <= limit()) break
    release(chunks)
  }
}
export const previewCache = {
  read(key: string) {
    enforce()
    const entry = entries.get(key)
    if (entry) {
      entries.delete(key)
      entries.set(key, entry)
    }
    return entry
  },
  usage() {
    enforce()
    return used
  },
  clear() {
    entries.clear()
    for (const chunks of pendingBuffers.keys()) release(chunks)
    used = 0
  },
  capture(key: string, source: Readable, meta: Metadata) {
    const size = responseSize(meta)
    enforce()
    if (!size || size + reserved > limit()) return source
    enforce(size)
    const chunks: Buffer[] = []
    let count = 0
    reserved += size
    pendingBuffers.set(chunks, size)

    const playback = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        count += chunk.length
        if (pendingBuffers.has(chunks)) {
          if (count > size || size > limit()) release(chunks)
          else chunks.push(chunk)
        }
        callback(null, chunk)
      },
      flush(callback) {
        if (pendingBuffers.has(chunks) && count === size && size <= limit() && !entries.has(key)) {
          entries.set(key, { ...meta, bytes: Buffer.concat(chunks, size) })
          used += size
        }
        release(chunks)
        enforce()
        callback()
      },
      destroy(error, callback) {
        release(chunks)
        callback(error)
      }
    })
    pipeline(source, playback, () => {
      // pipeline 将错误传给播放器，并在播放器提前关闭时销毁上游。
    })
    return playback
  }
}
