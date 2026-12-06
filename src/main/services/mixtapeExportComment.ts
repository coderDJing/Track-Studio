import { open } from 'node:fs/promises'
import path from 'node:path'
import type { IAudioMetadata } from 'music-metadata'
import { STUDIO_EXPORT_COMMENT_PREFIX } from '../../shared/mixtapeStudioExport'
import { firstString } from './metadataText'

const utf8 = new TextDecoder('utf-8', { fatal: true })
const headLimit = 64 * 1024

function isExportComment(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(STUDIO_EXPORT_COMMENT_PREFIX)
}

function decodeRiffComment(text: string) {
  // music-metadata maps RIFF INFO bytes as Latin-1. FFmpeg writes these comments in UTF-8.
  try {
    return utf8.decode(Buffer.from(text, 'latin1'))
  } catch {
    return text
  }
}

function readRiffInfoComment(header: Buffer, start: number, end: number) {
  for (let offset = start; offset + 8 <= end;) {
    const id = header.toString('ascii', offset, offset + 4)
    const size = header.readUInt32LE(offset + 4)
    const payload = offset + 8
    if (payload + size > end) return undefined
    if (id === 'ICMT') {
      const value = header
        .toString('utf8', payload, payload + size)
        .replace(/\0+$/, '')
        .trim()
      return isExportComment(value) ? value : undefined
    }
    offset = payload + size + (size % 2)
  }
}

async function readRf64Comment(filePath: string): Promise<string | undefined> {
  const file = await open(filePath, 'r')
  try {
    // The rendered file places LIST/INFO ahead of the audio data, even for files over 4 GiB.
    const head = Buffer.alloc(headLimit)
    const { bytesRead } = await file.read(head, 0, head.length, 0)
    if (
      bytesRead < 12 ||
      head.toString('ascii', 0, 4) !== 'RF64' ||
      head.toString('ascii', 8, 12) !== 'WAVE'
    )
      return undefined
    for (let offset = 12; offset + 8 <= bytesRead;) {
      const id = head.toString('ascii', offset, offset + 4)
      const size = head.readUInt32LE(offset + 4)
      const payload = offset + 8
      if (id === 'data' || payload + size > bytesRead) break
      if (id === 'LIST' && size >= 4 && head.toString('ascii', payload, payload + 4) === 'INFO') {
        const comment = readRiffInfoComment(head, payload + 4, payload + size)
        if (comment) return comment
      }
      offset = payload + size + (size % 2)
    }
  } finally {
    await file.close()
  }
}

export async function readMixtapeExportComment(metadata: IAudioMetadata, filePath: string) {
  const common = firstString(metadata.common.comment)
  if (common) {
    if (
      isExportComment(common) &&
      metadata.native.exif?.some(({ id, value }) => id === 'ICMT' && value === common)
    )
      return decodeRiffComment(common)
    return isExportComment(common) ? common : undefined
  }
  const native = [
    ...(metadata.native['ID3v2.4'] ?? []),
    ...(metadata.native['ID3v2.3'] ?? [])
  ].find(({ id, value }) => id.toLowerCase() === 'txxx:comment' && isExportComment(value))?.value
  if (isExportComment(native)) return native
  if (path.extname(filePath).toLowerCase() === '.wav' && !metadata.format.hasAudio)
    return readRf64Comment(filePath).catch(() => undefined)
}
