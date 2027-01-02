import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { UsbCleanupIssueTrack, UsbCleanupItem } from '../../../shared/pioneerUsbCleanup'
import { reliableCalendarDate } from '../../../shared/playHistory'
import {
  engineDatabasePath,
  inside,
  legacyEngineDatabasePath,
  readLibrary
} from '../engineDj/database'
import { baseName, extName, oneName, pdbName } from './usbCatalogFiles'
import { readUsbCatalogSources } from './usbCatalogStage'
import { usbRecovery } from './usbLocalRecovery'
import { readUsbOneLibrarySnapshot } from './usbOneLibrary'
import { openUsbOneLibraryDatabase, usbOneLibrarySchema } from './usbOneLibraryConnection'
import { UsbPdbContainer } from './usbPdbContainer'
import { UsbPdbEditor } from './usbPdbEditor'
import { readUsbPdbExportMetadata } from './usbPdbSettings'
import { loadSyncDisk, planDisk } from './usbSyncDisk'
import { assertUsbFileContainment, resolveUsbFile, usbRelativePath } from './usbWriteFiles'
import type { UsbLibrarySnapshot } from './usbWriteModel'
import { usbPathKey } from './usbWritePlan'

type Metadata = Pick<UsbCleanupItem, 'title' | 'artist' | 'durationSec' | 'playCount' | 'hasCue'>
type History = NonNullable<UsbCleanupItem['history']>[number]
type Library = NonNullable<UsbCleanupItem['libraryType']>
type FileInfo = { fileSize?: number; fileName?: string }
export type CleanupAudioRecord = FileInfo & {
  library: Library
  relative: string
  analysis: string
}
type LibraryData = {
  source: Library
  snapshot: UsbLibrarySnapshot
  metadata: Map<number, Metadata & FileInfo>
  histories: Map<number, Map<string, History[]>>
  images: string[]
}

export type CleanupTrack = Metadata & {
  libraryType: Library
  trackId: number
  path: string
  assigned: boolean
  protection?: string
  history: History[]
  analyzePath?: string
  artworkPath?: string
}

export const cleanupKey = (relative: string) => usbPathKey(relative).normalize('NFC')

export function issueTrack(file: string, info?: Metadata): UsbCleanupIssueTrack {
  return { title: info?.title?.trim() || path.posix.basename(file), artist: info?.artist?.trim() }
}

function cleanupRelative(root: string, raw: string, audio = false) {
  // A literal U+FFFD can be part of an exported filename. Only defer that
  // case to the raw directory comparison in collectFiles, never a folder.
  if (
    !raw ||
    /^[\\/]{2}/.test(raw) ||
    raw.includes('\0') ||
    (raw.includes('\ufffd') &&
      (!audio ||
        !/^\/?Contents\//i.test(raw.replace(/\\/g, '/')) ||
        path.posix.dirname(raw.replace(/\\/g, '/')).includes('\ufffd')))
  )
    throw new Error('曲库中存在无效的设备路径')
  return usbRelativePath(root, resolveUsbFile(root, raw)).split(path.sep).join('/')
}

function appendHistory(
  histories: LibraryData['histories'],
  track: number,
  id: number,
  name: string
) {
  const sessions = histories.get(track) ?? new Map<string, History[]>()
  const date = reliableCalendarDate(name)
  const key = JSON.stringify([id, name])
  const entries = sessions.get(key) ?? []
  entries.push({ name: name || '#' + id, ...(date ? { date } : {}) })
  sessions.set(key, entries)
  histories.set(track, sessions)
}

function readDevice(bytes: Buffer): LibraryData {
  const snapshot = new UsbPdbEditor(bytes).snapshot()
  const db = new UsbPdbContainer(bytes)
  const exported = db.rows(19)
  if (exported.length) {
    if (exported.length !== 1 || db.u32(exported[0], 4) !== snapshot.tracks.length)
      throw new Error('Device Library 曲目计数与实际记录不符')
    readUsbPdbExportMetadata(db, exported[0])
  }
  const artists = new Map(db.rows(2).map((r) => [db.u32(r, 4), db.string(r, db.u8(r, 9))]))
  const cues = new Set(db.rows(15).map((row) => db.u32(row, 32)))
  const metadata: LibraryData['metadata'] = new Map()
  for (const row of db.rows(0)) {
    const id = db.u32(row, 0x48)
    metadata.set(id, {
      fileSize: db.u32(row, 16),
      fileName: db.string(row, db.u16(row, 94 + 2 * 19)),
      title: db.string(row, db.u16(row, 94 + 2 * 17)),
      artist: artists.get(db.u32(row, 68)),
      durationSec: db.u16(row, 84),
      playCount: db.u16(row, 78),
      hasCue: cues.has(id)
    })
  }
  const sessions = new Map(db.rows(11).map((r) => [db.u32(r, 0), db.string(r, 4)]))
  if (sessions.size !== db.rows(11).length) throw new Error('Device Library 演出历史编号重复')
  const histories: LibraryData['histories'] = new Map()
  for (const row of db.rows(12)) {
    const id = db.u32(row, 4)
    appendHistory(histories, db.u32(row, 0), id, sessions.get(id) ?? '')
  }
  const images = db.rows(13).map((row) => db.string(row, 4))
  return { source: 'deviceLibrary', snapshot, metadata, histories, images }
}

function readOne(copy: string): LibraryData {
  const snapshot = readUsbOneLibrarySnapshot(copy)
  const db = openUsbOneLibraryDatabase(copy, true)
  try {
    const schema = usbOneLibrarySchema(db)
    const metadata: LibraryData['metadata'] = new Map()
    const histories: LibraryData['histories'] = new Map()
    const members = (sql: string) => db.prepare(sql).all()
    const property = members('SELECT numberOfContents FROM property')
    if (property.length !== 1 || property[0].numberOfContents !== snapshot.tracks.length)
      throw new Error('OneLibrary 曲目计数与实际记录不符')
    const artists = new Map(
      schema.has('artist')
        ? members('SELECT artist_id, name FROM artist').map((r) => [
            r.artist_id,
            String(r.name ?? '')
          ])
        : []
    )
    const columns = schema.get('content')!.map((c) => c.name)
    const selected = [
      'content_id',
      'artist_id_artist',
      'title',
      'length',
      'djPlayCount',
      'fileName',
      'fileSize'
    ].filter((c) => columns.includes(c))
    for (const row of members('SELECT ' + selected.join(',') + ' FROM content')) {
      metadata.set(Number(row.content_id), {
        fileName: String(row.fileName ?? ''),
        fileSize: Number(row.fileSize ?? 0),
        title: String(row.title ?? ''),
        artist: artists.get(row.artist_id_artist),
        durationSec: Number(row.length ?? 0),
        playCount: Number(row.djPlayCount ?? 0)
      })
    }
    if (schema.has('cue')) {
      for (const row of members('SELECT DISTINCT content_id FROM cue')) {
        const info = metadata.get(Number(row.content_id))
        if (info) info.hasCue = true
      }
    }
    if (schema.has('history_content')) {
      const sessions = schema.has('history')
        ? new Map(
            members('SELECT history_id, name FROM history').map((r) => [
              r.history_id,
              String(r.name ?? '')
            ])
          )
        : undefined
      for (const row of members(
        'SELECT history_id, content_id FROM history_content ORDER BY history_id, sequenceNo'
      )) {
        if (sessions && !sessions.has(row.history_id))
          throw new Error('OneLibrary 演出历史场次缺失')
        appendHistory(
          histories,
          Number(row.content_id),
          Number(row.history_id),
          sessions?.get(row.history_id) ?? ''
        )
      }
    }
    const images = members('SELECT path FROM image').map((r) => String(r.path ?? ''))
    return { source: 'oneLibrary', snapshot, metadata, histories, images }
  } finally {
    db.close()
  }
}

type DigestFile = (file: string) => Promise<string | null>

// Read only a clean Engine export. An unresolved transaction could still refer to the audio.
async function enginePaths(root: string, digest: DigestFile) {
  const paths = new Set<string>()
  if (await digest(legacyEngineDatabasePath(root)))
    throw new Error('此盘含旧版 Engine DJ，无法核对全部引用')
  for (const name of ['m.db', 'hm.db', 'sm.db', 'stm.db'] as const) {
    const file = engineDatabasePath(root, name)
    const found = await digest(file)
    for (const suffix of ['-wal', '-journal', '-shm']) {
      if (await digest(file + suffix))
        throw new Error('Engine DJ 存在事务文件，请正常弹出设备后重新连接')
    }
    if (!found) continue
    readLibrary(
      root,
      (db) => {
        if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok')
          throw new Error('Engine DJ 数据库异常')
        for (const { path: value } of db.prepare('SELECT path FROM Track').iterate()) {
          if (typeof value !== 'string' || !value || /[:\0]/.test(value) || /^[\\/]/.test(value))
            throw new Error('无法核对 Engine DJ 音频路径')
          const resolved = path.resolve(root, 'Engine Library', value.replace(/\\/g, '/'))
          if (!inside(root, resolved)) throw new Error('Engine DJ 音频路径超出设备范围')
          paths.add(usbPathKey(usbRelativePath(root, resolved).split(path.sep).join('/')))
        }
      },
      name
    )
  }
  return paths
}

function combine(root: string, libraries: LibraryData[], engine: Set<string>) {
  const referenced = new Set<string>()
  const tracks = new Map<string, CleanupTrack>()
  const audioRecords = new Map<string, CleanupAudioRecord[]>()
  const analysis = new Map<string, { path: string; owners: Set<string> }>()
  const artwork = new Map<string, { path: string; owners: Map<string, UsbCleanupIssueTrack> }>()
  const byTrack = new Map<string, Map<string, History[]>>()
  const protect = (key: string) => {
    referenced.add(key)
    referenced.add(key.normalize('NFC'))
  }
  for (const key of engine) protect(key)
  const engineKeys = new Set(referenced)
  for (const { source, snapshot, metadata, histories, images } of libraries) {
    const assigned = new Set(snapshot.entries.map((row) => row.trackId))
    const banks = new Set(snapshot.protectedTrackIds)
    const seen = new Set<string>()
    for (const raw of images) {
      if (!raw) continue
      const relative = cleanupRelative(root, raw)
      if (!/^pioneer\/(?:rekordbox\/)?artwork\//i.test(relative))
        throw new Error('封面路径不在受支持的设备目录内')
      const key = cleanupKey(relative)
      if (!artwork.has(key)) artwork.set(key, { path: relative, owners: new Map() })
    }
    for (const row of snapshot.tracks) {
      const relative = cleanupRelative(root, row.filePath, true)
      const key = cleanupKey(relative)
      protect(usbPathKey(relative))
      const { fileName, fileSize, ...info } = metadata.get(row.id) ?? {}
      const records = audioRecords.get(key) ?? []
      records.push({
        library: source,
        relative,
        fileName,
        fileSize,
        analysis: row.analyzePath ? cleanupRelative(root, row.analyzePath) : ''
      })
      audioRecords.set(key, records)
      const track: CleanupTrack = tracks.get(key) ?? {
        ...info,
        path: relative,
        libraryType: source,
        trackId: row.id,
        assigned: false,
        history: []
      }
      track.assigned ||= assigned.has(row.id)
      track.hasCue ||= info?.hasCue
      track.playCount = Math.max(track.playCount ?? 0, info?.playCount ?? 0)
      if (engineKeys.has(key)) track.protection = 'Engine DJ'
      if (banks.has(row.id)) track.protection = 'Hot Cue Bank'
      if (seen.has(key)) track.protection = '同一套曲库中有多条记录引用此音频'
      if (key.includes('\ufffd')) {
        if (track.path !== relative || fileName !== path.posix.basename(relative))
          throw new Error('曲库无法确认含特殊字符的文件名')
        track.protection = '保留含特殊字符的原始文件名'
      }
      if (!key.startsWith('contents/') || usbPathKey(track.path) !== usbPathKey(relative))
        track.protection = '非标准音频路径或路径不唯一'
      seen.add(key)
      const sessions = byTrack.get(key) ?? new Map<string, History[]>()
      for (const [id, entries] of histories.get(row.id) ?? []) {
        // Both device formats can describe the same performance. A repeated play within
        // that performance still removes an additional history entry.
        if ((sessions.get(id)?.length ?? 0) < entries.length) sessions.set(id, entries)
      }
      if (sessions.size) byTrack.set(key, sessions)
      if (row.analyzePath) {
        const relative = cleanupRelative(root, row.analyzePath)
        const id = cleanupKey(relative)
        if (!/^pioneer\/usbanlz\/(?:.+\/)?anlz[\da-f]+\.dat$/.test(id))
          throw new Error('分析文件路径不在受支持的设备目录内')
        const group = analysis.get(id) ?? { path: relative, owners: new Set<string>() }
        group.owners.add(key)
        analysis.set(id, group)
        track.analyzePath ??= relative
      }
      if (row.artworkPath) {
        // The same audio may point to different covers in the two catalogs.
        const cover = cleanupRelative(root, row.artworkPath)
        const owners = artwork.get(cleanupKey(cover))?.owners
        if (owners && !owners.has(key))
          owners.set(key, { ...issueTrack(relative, info), audioPath: relative })
        track.artworkPath ??= cover
      }
      tracks.set(key, track)
    }
  }
  for (const [key, sessions] of byTrack) tracks.get(key)!.history = [...sessions.values()].flat()
  return { referenced, tracks, analysis, artwork, engineKeys, audioRecords }
}

export async function catalogStamp(file: string) {
  try {
    const s = await fs.lstat(file, { bigint: true })
    if (!s.isFile() || s.nlink > 1n) throw new Error('设备数据库路径无效')
    return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('/')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export async function readCleanupInventory(root: string, signal: AbortSignal) {
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-cleanup-scan-'))
  const hashes = new Map<string, string | null>()
  const stamps = new Map<string, string | null>()
  const verify = async () => {
    for (const [file, stamp] of stamps) {
      signal.throwIfAborted()
      if ((await catalogStamp(file)) !== stamp)
        throw new Error('扫描期间设备曲库已变化，请重新扫描')
    }
  }
  const digest: DigestFile = async (file) => {
    signal.throwIfAborted()
    await assertUsbFileContainment(root, file)
    let value: string | null = null
    const stamp = await catalogStamp(file)
    stamps.set(file, stamp)
    if (stamp) {
      const hash = createHash('sha256')
      for await (const block of createReadStream(file, { signal })) hash.update(block)
      value = hash.digest('hex')
    }
    hashes.set(usbRelativePath(root, file).split(path.sep).join('/'), value)
    return value
  }
  try {
    const sources = await readUsbCatalogSources(root, digest)
    const found = (name: string) => !!sources.hashes.get(name)
    const libraries: LibraryData[] = []
    if (!found(oneName) && !found(pdbName)) throw new Error('未找到可用的 rekordbox U 盘曲库')
    const proof = await usbRecovery()?.checkpoint(root)
    if (found(baseName) || proof) {
      const disk = await loadSyncDisk(root, stage, sources, proof)
      const { report } = planDisk(disk)
      if (report.state !== 'unified' || disk.errors.length)
        throw new Error(report.detail || '请先在「管理双库」中同步或修复设备曲库')
    } else {
      for (const name of [pdbName, extName, oneName]) {
        if (found(name)) await sources.copy(name, path.join(stage, 'source-' + name))
      }
      if (found(extName)) {
        if (!found(pdbName)) throw new Error('扩展库缺少对应的 Device Library')
        new UsbPdbContainer(await fs.readFile(path.join(stage, 'source-' + extName)))
      }
    }
    signal.throwIfAborted()
    if (found(pdbName))
      libraries.push(readDevice(await fs.readFile(path.join(stage, 'source-' + pdbName))))
    if (found(oneName)) libraries.push(readOne(path.join(stage, 'source-' + oneName)))
    const engine = await enginePaths(root, digest)
    return {
      ...combine(root, libraries, engine),
      hashes,
      stamps,
      verify,
      catalogRevision: JSON.stringify([...sources.hashes])
    }
  } finally {
    await fs.rm(stage, { recursive: true, force: true })
  }
}
