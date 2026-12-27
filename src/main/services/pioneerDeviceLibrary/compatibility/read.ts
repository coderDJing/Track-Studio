import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { oneName, pdbName, sidecars } from '../usbCatalogFiles'
import { readUsbCatalogSources } from '../usbCatalogStage'
import { openUsbOneLibraryDatabase } from '../usbOneLibraryConnection'
import { UsbPdbContainer } from '../usbPdbContainer'
import { assertUsbFileContainment, resolveUsbFile, usbRelativePath } from '../usbWriteFiles'
import { usbPathKey } from '../usbWritePlan'
import type {
  CatalogEntry,
  CatalogTrack,
  Library
} from '../../../../shared/usbCompatibilityCatalog'
import type { UsbPlaylistEntry, UsbPlaylistRecord } from '../usbWriteModel'

import { collectSlot, loadSqlCues, readNativeRows, type NativeCues } from './sqlCues'

export type Media = Omit<CatalogTrack, 'entries'> & { entry: CatalogEntry; native?: NativeCues }
export type LibraryData = {
  libraryType: Library
  tracks: Map<number, Media>
  nodes: Map<number, UsbPlaylistRecord>
  members: UsbPlaylistEntry[]
}

function empty(libraryType: Library): LibraryData {
  return { libraryType, tracks: new Map(), nodes: new Map(), members: [] }
}

function relative(root: string, raw: string) {
  if (/^[\\/]{2}|[\u0000\ufffd]/.test(raw)) throw new Error('设备路径无效')
  return usbRelativePath(root, resolveUsbFile(root, raw)).split(path.sep).join('/')
}

function track(
  data: LibraryData,
  root: string,
  trackId: number,
  file: string,
  title: string,
  artist: string,
  durationSec: number,
  bpm100: number,
  analysis: string,
  image: string
) {
  if (!Number.isSafeInteger(trackId) || trackId <= 0 || data.tracks.has(trackId))
    throw new Error('曲目编号无效或重复')
  const name = relative(root, file)
  const entry: CatalogEntry = { trackId }
  if (Number.isSafeInteger(bpm100) && bpm100 > 0) entry.bpm = bpm100 / 100
  if (
    analysis &&
    /^\/?pioneer\/usbanlz\/(?:.+\/)?anlz[\da-f]+\.dat$/i.test(analysis.replace(/\\/g, '/'))
  )
    entry.analyzePath = relative(root, analysis)
  if (image && /^\/?pioneer\/(?:rekordbox\/)?artwork\/.+/i.test(image.replace(/\\/g, '/')))
    entry.artworkPath = relative(root, image)
  data.tracks.set(trackId, {
    id: usbPathKey(name).normalize('NFC'),
    path: name,
    title: title.trim() || path.posix.basename(name),
    artist: artist.trim(),
    durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : undefined,
    entry
  })
}

function node(data: LibraryData, row: UsbPlaylistRecord) {
  if (
    !Number.isSafeInteger(row.id) ||
    row.id <= 0 ||
    data.nodes.has(row.id) ||
    !Number.isSafeInteger(row.parentId) ||
    row.parentId < 0
  )
    throw new Error('歌单编号无效或重复')
  data.nodes.set(row.id, row)
}

function checkCount(data: LibraryData, count: unknown) {
  if (count !== data.tracks.size) throw new Error('实际曲目数量与设备目录不一致')
}

async function readPdb(root: string, bytes: Buffer, signal: AbortSignal, selected?: Set<string>) {
  const db = new UsbPdbContainer(bytes)
  if (![0, 7, 8].every((type) => db.hasTable(type)))
    throw new Error('Device Library 缺少曲目或歌单表')
  const data = empty('deviceLibrary')
  const artists = new Map(db.rows(2).map((r) => [db.u32(r, 4), db.string(r, db.u8(r, 9))]))
  const images = new Map(db.rows(13).map((r) => [db.u32(r, 0), db.string(r, 4)]))
  for (const r of db.rows(0)) {
    if (!(data.tracks.size % 512)) await setImmediate(undefined, { signal })
    db.requireRowBytes(r, 0, 136)
    if (db.u16(r, 0) !== 0x24) throw new Error('Device Library 曲目记录类型未知')
    const str = (slot: number) => db.string(r, db.u16(r, 94 + slot * 2))
    track(
      data,
      root,
      db.u32(r, 72),
      str(20),
      str(17),
      artists.get(db.u32(r, 68)) ?? '',
      db.u16(r, 84),
      db.u32(r, 56),
      str(14),
      images.get(db.u32(r, 28)) ?? ''
    )
  }
  const property = db.rows(19)
  if (property.length) checkCount(data, db.u32(property[0], 4))
  for (const r of db.rows(15)) {
    const id = db.u32(r, 32)
    const kind = db.u32(r, 40)
    if (kind === 101) continue
    collectSlot(data, id, kind)
    const media = data.tracks.get(id)
    if (media && selected?.has(media.id)) {
      const end = db.u32(r, 12)
      readNativeRows(data, [
        {
          content_id: id,
          kind,
          inUsec: db.u32(r, 28) * 1000,
          outUsec: end === 0xffffffff ? -1 : end * 1000
        }
      ])
    }
  }
  for (const r of db.rows(7)) {
    node(data, {
      id: db.u32(r, 12),
      parentId: db.u32(r, 0),
      name: db.string(r, 20),
      isFolder: db.u32(r, 16) !== 0
    })
  }
  for (const r of db.rows(8)) {
    if (!(data.members.length % 4096)) await setImmediate(undefined, { signal })
    data.members.push({ playlistId: db.u32(r, 8), trackId: db.u32(r, 4), entryIndex: db.u32(r, 0) })
  }
  return data
}

async function readOne(root: string, file: string, signal: AbortSignal, selected?: Set<string>) {
  const db = openUsbOneLibraryDatabase(file, true)
  const data = empty('oneLibrary')
  try {
    // Keyset paging bounds synchronous work on large devices.
    const tracks = db.prepare(
      'SELECT c.content_id, c.path, c.title, c.length, c.bpmx100, c.analysisDataFilePath, ' +
        'a.name AS artist, i.path AS image FROM content c LEFT JOIN artist a ON a.artist_id=c.artist_id_artist ' +
        'LEFT JOIN image i ON i.image_id=c.image_id WHERE c.content_id > ? ORDER BY c.content_id LIMIT 512'
    )
    let last = 0
    for (;;) {
      await setImmediate(undefined, { signal })
      const rows = tracks.all(last)
      if (!rows.length) break
      for (const row of rows) {
        const id = Number(row.content_id)
        track(
          data,
          root,
          id,
          String(row.path ?? ''),
          String(row.title ?? ''),
          String(row.artist ?? ''),
          Number(row.length),
          Number(row.bpmx100),
          String(row.analysisDataFilePath ?? ''),
          String(row.image ?? '')
        )
        last = id
      }
    }
    checkCount(data, db.prepare('SELECT numberOfContents FROM property').get()?.numberOfContents)
    await loadSqlCues(db, data, signal, selected)
    for (const row of db.prepare('SELECT * FROM playlist ORDER BY sequenceNo,playlist_id').all()) {
      node(data, {
        id: Number(row.playlist_id),
        parentId: Number(row.playlist_id_parent ?? 0),
        name: String(row.name ?? ''),
        isFolder: row.attribute === 1
      })
    }
    const entries = db.prepare(
      'SELECT playlist_id, content_id, sequenceNo FROM playlist_content ' +
        'WHERE (playlist_id,sequenceNo) > (?,?) ORDER BY playlist_id,sequenceNo LIMIT 4096'
    )
    for (;;) {
      await setImmediate(undefined, { signal })
      const prev = data.members.at(-1)
      const rows = entries.all(prev?.playlistId ?? 0, prev?.entryIndex ?? -1)
      const previousCount = data.members.length
      for (const r of rows) {
        if (!Number.isSafeInteger(r.playlist_id) || !Number.isSafeInteger(r.sequenceNo))
          throw new Error('歌单成员序号无效')
        data.members.push({
          playlistId: Number(r.playlist_id),
          trackId: Number(r.content_id),
          entryIndex: Number(r.sequenceNo)
        })
      }
      const tail = data.members.at(-1)
      if (
        data.members.length > previousCount &&
        tail &&
        prev &&
        (tail.playlistId < prev.playlistId ||
          (tail.playlistId === prev.playlistId && tail.entryIndex <= prev.entryIndex))
      )
        throw new Error('歌单成员序号无效')
      if (rows.length < 4096) break
    }
    if (
      db.prepare('SELECT count(*) AS total FROM playlist_content').get()?.total !==
      data.members.length
    )
      throw new Error('歌单成员序号无效')
    return data
  } finally {
    db.close()
  }
}

async function stamp(root: string, file: string) {
  await assertUsbFileContainment(root, file)
  try {
    const s = await fs.lstat(file, { bigint: true })
    if (!s.isFile() || s.nlink > 1n) throw new Error('曲库路径无效')
    return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('/')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

const oneFiles = new Set([oneName, ...sidecars.map((s) => oneName + s)])

export async function readLibraries(root: string, signal: AbortSignal, selected?: Set<string>) {
  signal.throwIfAborted()
  const dir = path.join(root, 'PIONEER', 'rekordbox')
  const stamps = new Map<string, string | null>()
  const revision = createHash('sha256')
  const errors: string[] = []
  const data: LibraryData[] = []
  const present = async (file: string) => {
    const value = await stamp(root, file)
    stamps.set(file, value)
    return !!value
  }
  for (const name of [pdbName, oneName]) {
    signal.throwIfAborted()
    const file = path.join(dir, name)
    try {
      if (!(await present(file))) continue
      if (name === pdbName) {
        const bytes = await fs.readFile(file, { signal })
        revision.update(name).update(bytes)
        data.push(await readPdb(root, bytes, signal, selected))
        continue
      }
      // Never open SQLite on the volume. Even a readonly connection can create SHM.
      const source = await readUsbCatalogSources(root, async (file) => {
        signal.throwIfAborted()
        if (!oneFiles.has(path.basename(file)) || !(await present(file))) return null
        const hash = createHash('sha256')
        for await (const block of createReadStream(file, { signal })) hash.update(block)
        return hash.digest('hex')
      })
      revision.update(JSON.stringify([...source.hashes]))
      const temp = await fs.realpath(os.tmpdir())
      const rel = path.relative(await fs.realpath(root), temp)
      if (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))
        throw new Error('系统临时目录位于设备内，无法创建本地只读副本')
      const stage = await fs.mkdtemp(path.join(temp, 'frkb-device-check-'))
      try {
        const target = path.join(stage, oneName)
        await source.copy(oneName, target)
        signal.throwIfAborted()
        data.push(await readOne(root, target, signal, selected))
      } finally {
        await fs.rm(stage, { recursive: true, force: true })
      }
    } catch (err) {
      signal.throwIfAborted()
      errors.push(
        (name === pdbName ? 'Device Library' : 'OneLibrary') +
          ' · ' +
          (err instanceof Error ? err.message : String(err))
      )
    }
  }
  const verify = async () => {
    for (const [file, value] of stamps) {
      signal.throwIfAborted()
      if ((await stamp(root, file)) !== value) throw new Error('设备曲库已变化，请重新检查')
    }
  }
  await verify()
  return { data, errors, revision: revision.digest('hex'), verify }
}
