import { Readable } from 'node:stream'
import store from '../store'
type Metadata = { statusCode: number; headers: Record<string, string>; mimeType: string }
type Entry = Metadata & { bytes: Buffer }
const entries = new Map<string, Entry>()
let used = 0
let reserved = 0
let generation = 0
const pendingBuffers = new Set<Buffer[]>()
const limit = () =>
  Math.min(128, Math.max(0, store.settingConfig?.qqMusicPreviewCacheMiB ?? 32)) * 1024 * 1024
function enforce(extra = 0) {
  for (const [key, e] of entries) {
    if (used + reserved + extra <= limit()) break
    entries.delete(key)
    used -= e.bytes.length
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
    generation++
    entries.clear()
    for (const chunks of pendingBuffers) chunks.length = 0
    pendingBuffers.clear()
    reserved = 0
    used = 0
  },
  capture(key: string, source: Readable, meta: Metadata) {
    const size = Number(meta.headers['content-length'])
    if (!Number.isSafeInteger(size) || size <= 0 || size + reserved > limit()) return source
    enforce(size)
    const epoch = generation
    return Readable.from(
      (async function* () {
        if (epoch !== generation || size + reserved > limit()) {
          yield* source
          return
        }
        reserved += size
        let count = 0
        const chunks: Buffer[] = []
        pendingBuffers.add(chunks)
        try {
          for await (const chunk of source) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            count += buffer.length
            if (count <= size && generation === epoch) chunks.push(buffer)
            yield buffer
          }
          if (count === size && epoch === generation && size <= limit() && !entries.has(key)) {
            entries.set(key, { ...meta, bytes: Buffer.concat(chunks, size) })
            used += size
          }
        } finally {
          pendingBuffers.delete(chunks)
          if (epoch === generation) reserved -= size
          enforce()
          source.destroy()
        }
      })(),
      { objectMode: false }
    )
  }
}
