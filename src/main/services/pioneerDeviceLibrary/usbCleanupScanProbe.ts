import type { FileHandle } from 'node:fs/promises'
import { cleanupKey } from './usbCleanupInventory'

// Independent of the playback cache. Inspect container bounds and the small headers
// that describe the waveform, without decoding an image or loading a full waveform.
async function readBytes(handle: FileHandle, offset: number, length: number) {
  const bytes = Buffer.allocUnsafe(length)
  let done = 0
  while (done < length) {
    const { bytesRead } = await handle.read(bytes, done, length - done, offset + done)
    if (!bytesRead) throw new Error('文件读取不完整')
    done += bytesRead
  }
  return bytes
}

export async function validCleanupArtwork(handle: FileHandle, size: number) {
  if (size < 24) return false
  const head = await readBytes(handle, 0, Math.min(size, 32))
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    const bound = Math.min(size, 4096)
    const tail = await readBytes(handle, size - bound, bound)
    return tail.includes(Buffer.from([0xff, 0xd9]))
  }
  if (head.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    return (
      size >= 45 &&
      head.toString('ascii', 12, 16) === 'IHDR' &&
      head.readUInt32BE(16) > 0 &&
      head.readUInt32BE(20) > 0 &&
      (await readBytes(handle, size - 8, 4)).toString('ascii') === 'IEND'
    )
  }
  if (head.toString('ascii', 0, 4) === 'RIFF') {
    return head.toString('ascii', 8, 12) === 'WEBP' && head.readUInt32LE(4) + 8 === size
  }
  return (
    /^GIF8[79]a/.test(head.toString('ascii', 0, 6)) &&
    (await readBytes(handle, size - 1, 1))[0] === 0x3b
  )
}

export type AnalysisCheck = { owner?: string; hasCue: boolean; valid: boolean }

function parseOwner(bytes: Buffer, recorded?: ReadonlyMap<string, { path: string }>) {
  const value = bytes.swap16().toString('utf16le').replace(/\0+$/, '')
  if (!value || /[:\0]/.test(value) || /(^|[\\/])\.{1,2}([\\/]|$)/.test(value)) return
  const key = cleanupKey(value)
  if (value.includes('\ufffd') && recorded?.get(key)?.path !== value.replace(/^\//, '')) return
  return key
}

export async function inspectCleanupAnalysis(
  handle: FileHandle,
  size: number,
  signal: AbortSignal,
  recorded?: ReadonlyMap<string, { path: string }>
): Promise<AnalysisCheck> {
  const result: AnalysisCheck = { hasCue: false, valid: false }
  if (size < 24 || size > 0xffffffff) return result
  // Most DAT files fit in this first read. Large EXT payloads are skipped by length.
  const first = await readBytes(handle, 0, Math.min(size, 4096))
  if (first.toString('ascii', 0, 4) !== 'PMAI' || first.readUInt32BE(8) !== size) return result
  let at = first.readUInt32BE(4)
  if (at < 12 || at + 12 > size) return result
  let count = 0
  while (at < size) {
    signal.throwIfAborted()
    if (at + 12 > size || ++count > 2048) return result
    const header =
      at + 24 <= first.length || first.length === size
        ? first.subarray(at, at + 24)
        : await readBytes(handle, at, Math.min(24, size - at))
    const kind = header.toString('latin1', 0, 4)
    const headerBytes = header.readUInt32BE(4)
    const length = header.readUInt32BE(8)
    if (headerBytes < 12 || length < headerBytes || at + length > size) return result
    if (kind === 'PPTH') {
      if (headerBytes !== 16) return result
      const bytes = header.readUInt32BE(12)
      if (bytes % 2 || bytes < 2 || bytes > 65536 || bytes + 16 > length) return result
      const data =
        at + 16 + bytes <= first.length
          ? Buffer.from(first.subarray(at + 16, at + 16 + bytes))
          : await readBytes(handle, at + 16, bytes)
      const owner = parseOwner(data, recorded)
      if (!owner || (result.owner && result.owner !== owner)) return result
      result.owner = owner
    } else if (kind === 'PCOB' || kind === 'PCO2') {
      const offset = kind === 'PCOB' ? 18 : 16
      if (headerBytes < offset + 2) return result
      const cues = header.readUInt16BE(offset)
      if (cues && length === headerBytes) return result
      result.hasCue ||= cues > 0
    } else if (/^PWV[357]$/.test(kind)) {
      if (headerBytes !== 24) return result
      const width = header.readUInt32BE(12),
        samples = header.readUInt32BE(16)
      if (!samples || !width || width * samples !== length - headerBytes) return result
    }
    at += length
  }
  result.valid = true
  return result
}
