import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createReadStream } from 'node:fs'
import { numberField as n, textField as s, type CatalogRow, type UsbCatalog } from './usbCatalog'
import { assertUsbFileContainment, resolveUsbFile } from './usbWriteFiles'
import { usbPathKey } from './usbWritePlan'
import { mapUsbFiles } from './usbProgress'
import type { UsbImportLibrary } from '../../../shared/usbImport'
import type { CollectionSource } from './usbImportOrigins'

export const importNamespace = 0x54535542
export const fileKey = (name: string) => usbPathKey(name).normalize('NFC')
export type AudioSource = {
  file: string
  hash: string
  key: string
  size: number
  sourceId: number
}
type Match = { library: UsbImportLibrary; row: CatalogRow }
export type MatchedAudio = AudioSource & {
  matches: Partial<Record<UsbImportLibrary, CatalogRow>>
  aliases?: string[]
  collection?: CollectionSource
}

// Refer to the unique media index until each library has allocated its own track IDs.
export function importMemberIndexes(files: string[], matches: MatchedAudio[]) {
  const indexByFile = new Map<string, number>()
  matches.forEach((source, index) => {
    indexByFile.set(source.file, index)
    for (const alias of source.aliases ?? []) indexByFile.set(alias, index)
  })
  return files.map((file) => {
    const index = indexByFile.get(file)
    if (index === undefined) throw new Error('歌单来源曲目发生变化，请重新预览')
    return index
  })
}

// File sizes, names and short IDs narrow the search. Compare the complete encoded audio.
// Unsupported tags/containers retain the whole-file hash. Never use a shortened ID as proof.
async function audioRange(file: string, size: number) {
  const handle = await fs.open(file, 'r')
  const read = async (pos: number, len: number) => {
    if (pos < 0 || pos + len > size) return Buffer.alloc(0)
    const bytes = Buffer.alloc(len)
    const result = await handle.read(bytes, 0, len, pos)
    if (result.bytesRead !== len) throw new Error('音频读取期间发生变化')
    return bytes
  }
  try {
    const header = await read(0, 12)
    if (header.length < 12) return
    const kind = path.extname(file).toLowerCase()
    if (kind === '.mp3') {
      let start = 0
      if (header.toString('latin1', 0, 3) === 'ID3') {
        if (![3, 4].includes(header[3]) || header[5] !== 0 || header.readUInt32BE(6) & 0x80808080)
          return
        start = 10 + header.subarray(6, 10).reduce((v, b) => 128 * v + b, 0)
      }
      const frame = await read(start, 4)
      if (frame.length === 4 && (frame.readUInt16BE(0) & 0xffe0) === 0xffe0)
        return { start, end: size, kind }
    }
    if (kind === '.flac' && header.toString('latin1', 0, 4) === 'fLaC') {
      if ((header[4] & 127) !== 0 || header.readUIntBE(5, 3) !== 34) return
      const info = await read(8, 34)
      let start = 4
      for (let i = 0; i < 1024; i++) {
        const block = await read(start, 4)
        if (block.length !== 4) return
        start += 4 + block.readUIntBE(1, 3)
        if (block[0] & 128)
          return start < size ? { start, end: size, kind: kind + info.toString('hex') } : undefined
      }
    }
    if (
      kind === '.wav' &&
      header.toString('latin1', 0, 4) === 'RIFF' &&
      header.toString('latin1', 8) === 'WAVE' &&
      header.readUInt32LE(4) + 8 === size
    ) {
      let fmt = '',
        start = 0,
        end = 0,
        at = 12
      for (let i = 0; i < 4096 && at < size; i++) {
        const chunk = await read(at, 8)
        if (chunk.length !== 8) return
        const tag = chunk.toString('latin1', 0, 4)
        const len = chunk.readUInt32LE(4)
        if (tag === 'fmt ') {
          if (fmt || len > 1024 || len < 16) return
          fmt = (await read(at + 8, len)).toString('hex')
        } else if (tag === 'data') {
          if (start || !len) return
          start = at + 8
          end = start + len
        } else if (!['JUNK', 'LIST', 'ID3 ', 'id3 ', 'PAD ', 'bext', 'fact'].includes(tag)) return
        at += 8 + len + (len % 2)
      }
      if (at === size && fmt && start && end <= size) return { start, end, kind: kind + fmt }
    }
  } finally {
    await handle.close()
  }
}

export async function audioIdentity(file: string): Promise<AudioSource> {
  const before = await fs.stat(file, { bigint: true })
  const size = Number(before.size)
  if (!before.isFile() || size < 1 || size > 0xffffffff)
    throw new Error('音频文件大小不支持 ' + path.basename(file))
  const range = await audioRange(file, size)
  const bytes = createHash('sha256')
  const payload = createHash('sha256').update(range?.kind ?? '')
  let offset = 0
  for await (const chunk of createReadStream(file) as AsyncIterable<Buffer>) {
    bytes.update(chunk)
    if (range && offset < range.end && offset + chunk.length > range.start)
      payload.update(chunk.subarray(Math.max(0, range.start - offset), range.end - offset))
    offset += chunk.length
  }
  const after = await fs.stat(file, { bigint: true })
  if (
    offset !== size ||
    before.mtimeNs !== after.mtimeNs ||
    before.ctimeNs !== after.ctimeNs ||
    before.ino !== after.ino
  )
    throw new Error('音频在读取期间发生变化')
  const hash = bytes.digest('hex')
  const key = range ? payload.digest('hex') : hash
  return { file, hash, key, size, sourceId: parseInt(key.slice(0, 8), 16) || 1 }
}

export async function matchImportAudio(
  files: string[],
  root: string,
  catalogs: Partial<Record<UsbImportLibrary, UsbCatalog>>,
  expected: Map<string, string | null>,
  bind?: (sources: MatchedAudio[]) => Promise<void>
) {
  const byKey = new Map<string, MatchedAudio>()
  const sources = await mapUsbFiles([...new Set(files)], 'files', audioIdentity, 2)
  const names = new Set(
    sources.map((src) => path.basename(src.file).toLowerCase().normalize('NFC'))
  )
  const sizes = new Set(sources.map((src) => src.size))
  const byId = new Map<number, string>()
  for (const src of sources) {
    const prior = byKey.get(src.key)
    if (prior && prior.hash !== src.hash)
      throw new Error('同一批包含标签不同的相同音频，请只保留一个版本')
    if (byId.has(src.sourceId) && byId.get(src.sourceId) !== src.key)
      throw new Error('本批曲目来源编号冲突')
    byId.set(src.sourceId, src.key)
    if (prior) (prior.aliases ??= []).push(src.file)
    else byKey.set(src.key, { ...src, matches: {} })
  }
  const unique = [...byKey.values()]
  await bind?.(unique)
  const desktop = new Map<string, MatchedAudio>()
  for (const source of unique) {
    const ref = source.collection
    if (ref) desktop.set(ref.masterDbId + '/' + ref.masterContentId, source)
  }
  const candidates = new Map<string, Match[]>()
  for (const library of ['deviceLibrary', 'oneLibrary'] as const) {
    for (const row of catalogs[library]?.content ?? []) {
      const relative = s(row, 'path')
      const id = n(row, 'masterContentId')
      const own = n(row, 'masterDbId') === importNamespace && byId.has(id)
      if (
        !own &&
        !desktop.has(n(row, 'masterDbId') + '/' + id) &&
        !sizes.has(n(row, 'fileSize')) &&
        !names.has(path.posix.basename(relative).toLowerCase().normalize('NFC'))
      )
        continue
      const file = resolveUsbFile(root, relative)
      const matches = candidates.get(file) ?? []
      matches.push({ library, row })
      candidates.set(file, matches)
    }
  }
  await mapUsbFiles(
    [...candidates],
    'resources',
    async ([file, rows]) => {
      await assertUsbFileContainment(root, file)
      const media = await audioIdentity(file)
      expected.set(file, media.hash)
      const src = byKey.get(media.key)
      for (const { library, row } of rows) {
        const bound = desktop.get(n(row, 'masterDbId') + '/' + n(row, 'masterContentId'))
        if (bound && bound !== src) throw new Error('收藏来源编号与设备音频不符，请先核对曲库')
        const origin =
          n(row, 'masterDbId') === importNamespace ? byId.get(n(row, 'masterContentId')) : undefined
        if (origin && origin !== media.key) throw new Error('设备来源编号与音频不符，请先核对曲库')
        if (!src) continue
        if (src.matches[library])
          throw new Error('设备中有多条相同音频，无法确定更新目标 ' + path.basename(file))
        if (n(row, 'fileSize') !== media.size)
          throw new Error('设备文件大小与曲库不符，请先检查曲库')
        src.matches[library] = row
      }
    },
    2
  )
  return unique
}
