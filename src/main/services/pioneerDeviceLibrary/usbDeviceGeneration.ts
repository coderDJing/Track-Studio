import {
  catalogIndex,
  type UsbCatalog,
  type CatalogRow,
  numberField as n,
  textField as s,
  validateCatalog
} from './usbCatalog'
import { trackWords, trackShorts, trackText, readDeviceCatalog } from './usbDeviceCatalog'
import { UsbPdbContainer, type UsbPdbRow } from './usbPdbContainer'
import { packDeviceDictionary, packDeviceTrack } from './usbPdbTrackLayout'
import { exportHistoryRecord } from './usbPdbExportHistory'

function words(...values: number[]) {
  const bytes = Buffer.alloc(values.length * 4)
  values.forEach((v, i) => bytes.writeUInt32LE(v, 4 * i))
  return bytes
}
function short(v: number) {
  const b = Buffer.alloc(2)
  b.writeUInt16LE(v)
  return b
}
const bytesOf = (...values: number[]) => {
  if (values.some((v) => v < 0 || v > 255 || !Number.isInteger(v)))
    throw new Error('设备字段超出字节范围')
  return Buffer.from(values)
}
function align(parts: Buffer[], trailing = 0) {
  const size = parts.reduce((total, part) => total + part.length, trailing)
  return Buffer.concat(parts, Math.ceil(size / 4) * 4)
}
export function deviceText(value: string) {
  if (
    value.includes('\0') ||
    /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(value)
  ) {
    throw new Error('设备名称包含无效字符')
  }
  const ascii = /^[\x00-\x7f]*$/.test(value)
  const text = Buffer.from(value, ascii ? 'ascii' : 'utf16le')
  if (text.length + 4 > 0xffff) throw new Error('设备文本超出 DeviceSQL 长度上限')
  if (ascii && text.length <= 126) return Buffer.concat([bytesOf(text.length * 2 + 3), text])
  return Buffer.concat([bytesOf(ascii ? 0x40 : 0x90), short(text.length + 4), bytesOf(0), text])
}
export function deviceTrackRecord(row: CatalogRow) {
  const head = Buffer.concat([
    words(0x24, ...trackWords.map((key) => n(row, key))),
    ...trackShorts.map((key) => short(n(row, key))),
    bytesOf(n(row, 'color_id'), n(row, 'rating')),
    short(n(row, 'fileType')),
    bytesOf(3, 0)
  ])
  const strings = trackText.map((key, i) => {
    const value = !key
      ? ''
      : i >= 2 && i <= 4
        ? row[key]
          ? String(row[key])
          : ''
        : i === 6 || i === 7
          ? n(row, key)
            ? 'ON'
            : ''
          : s(row, key)
    return key === 'isrc' && /^[!-~]{12}$/.test(value)
      ? Buffer.concat([bytesOf(0x90, 18, 0, 0, 3), Buffer.from(value, 'ascii'), bytesOf(0)])
      : deviceText(value)
  })
  return packDeviceTrack(head, strings)
}
/** Existing records may contain noncanonical counts and opaque frames.
 * Encode only explicitly changed strings, including on a re-import. */
export function rebuildPdbTrackRowWithOverrides(
  db: UsbPdbContainer,
  row: UsbPdbRow,
  options: {
    headMutator?: (head: Buffer) => void
    stringSlots?: ReadonlyMap<number, string>
  }
) {
  db.requireRowBytes(row, 0, 136)
  const head = Buffer.from(db.rowBytes(row, 0, 94))
  options.headMutator?.(head)
  const strings = trackText.map((_, i) => {
    const override = options.stringSlots?.get(i)
    return override !== undefined
      ? deviceText(override)
      : db.rawStringBytes(row, db.u16(row, 94 + i * 2))
  })
  return packDeviceTrack(head, strings)
}

export const playlistRecord = (
  id: number,
  parent: number,
  order: number,
  folder: boolean,
  name: string
) => align([words(parent, 0, order, id, Number(folder)), deviceText(name)])
const named = (row: CatalogRow, key: string) =>
  align([words(n(row, key)), deviceText(s(row, 'name'))])

export const deviceDictionaries = [
  { type: 1, table: 'genre', encode: (r: CatalogRow) => named(r, 'genre_id') },
  {
    type: 2,
    table: 'artist',
    encode: (r: CatalogRow) =>
      packDeviceDictionary(
        Buffer.concat([words(0x60, n(r, 'artist_id')), bytesOf(3, 10)]),
        deviceText(s(r, 'name'))
      )
  },
  {
    type: 3,
    table: 'album',
    encode: (r: CatalogRow) =>
      packDeviceDictionary(
        Buffer.concat([words(0x80, 0, n(r, 'artist_id'), n(r, 'album_id'), 0), bytesOf(3, 22)]),
        deviceText(s(r, 'name'))
      )
  },
  { type: 4, table: 'label', encode: (r: CatalogRow) => named(r, 'label_id') },
  {
    type: 13,
    table: 'image',
    encode: (r: CatalogRow) => align([words(n(r, 'image_id')), deviceText(s(r, 'path'))])
  }
]
function cueRecord(r: CatalogRow) {
  const start = n(r, 'inUsec') / 1000,
    end = n(r, 'outUsec') === -1 ? 0xffffffff : n(r, 'outUsec') / 1000
  const kind = n(r, 'kind')
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    start >= 0xffffffff ||
    !(kind === 101 ? end > start : kind >= 0 && kind <= 8 && end === start)
  )
    throw new Error('标点结构不能无损转换为旧曲库')
  return words(
    0,
    0,
    n(r, 'out150FramePerSec'),
    end,
    0,
    0,
    n(r, 'in150FramePerSec'),
    start,
    n(r, 'content_id'),
    n(r, 'cue_id'),
    kind
  )
}

// Bank slots are independent snapshots. An import can only append a new bank.
// Keep existing IDs, member slots and opaque payloads in place on older drives.
export function appendDeviceBanks(db: UsbPdbContainer, c: UsbCatalog, before?: UsbCatalog) {
  const previous = new Set(before?.hotCueBankList.map((r) => n(r, 'hotCueBankList_id')))
  const added = new Set<number>()
  for (const r of c.hotCueBankList) {
    const id = n(r, 'hotCueBankList_id')
    if (previous.has(id)) continue
    if (r.attribute || r.hotCueBankList_id_parent) throw new Error('无法转换嵌套 Bank')
    db.appendRow(9, playlistRecord(id, 0, n(r, 'sequenceNo'), false, s(r, 'name')))
    added.add(id)
  }
  if (before && !added.size) return
  const previousCues = new Set(before?.cue.map((r) => n(r, 'cue_id')))
  const owners = new Map<number, number>()
  for (const r of c.cue) {
    const id = n(r, 'cue_id')
    owners.set(id, n(r, 'content_id'))
    if (!before || (r.kind === 101 && !previousCues.has(id))) db.appendRow(15, cueRecord(r))
  }
  for (const r of c.hotCueBankList_cue) {
    const bank = n(r, 'hotCueBankList_id')
    if (!added.has(bank)) continue
    const id = n(r, 'cue_id')
    db.appendRow(10, words(id, n(r, 'sequenceNo'), owners.get(id)!, bank))
  }
}

function seed(extended: boolean, hasInitialRecord = true) {
  const count = extended ? 9 : 20
  const data = Buffer.alloc(count * 8192)
  // A populated template's first row belongs to the same generation as
  // its index pages. An empty extension has only the index generation.
  words(0, 4096, count, count * 2 + 1, 5, hasInitialRecord ? 1 : 2).copy(data)
  for (let t = 0; t < count; t++) {
    const page = t * 2 + 1,
      base = page * 4096
    words(t, page + 1, page, page).copy(data, 28 + t * 16)
    words(
      0,
      page,
      t,
      page + 1,
      1,
      0,
      0x64000000,
      0,
      0x1fff1fff,
      1004,
      page,
      0x03ffffff,
      0x03ffffff,
      0,
      0x1fff0000
    ).copy(data, base)
    data.fill(words(0x1ffffff8), base + 60, base + 60 + 1004 * 4)
  }
  return new UsbPdbContainer(data, 'export')
}
const extRow = (kind: number, id: number, offsets: number[]) =>
  align(
    [words(kind, 0, 0, 0, 0, 0, id), bytesOf(3, ...offsets), Buffer.alloc(offsets.length, 3)],
    kind === 0x700 ? 20 : 12
  )
const extensionTrack = (id: number) => extRow(0x6e0, id, [33, 34, 35, 36])

// On a 7.2.16 append, legacy table 6 remains a subset of main track IDs.
// Every present record must still be unique and use the exact, empty format.
// Unknown payloads may carry player metadata.
export function checkExtensionTracks(db: UsbPdbContainer, originalIds: readonly number[]) {
  const rows = db.rows(6)
  if (!rows.length) return rows
  const remaining = new Set(originalIds)
  for (const row of rows) {
    const id = db.u32(row, 24)
    const record = extensionTrack(id)
    if (
      !remaining.delete(id) ||
      row.end - row.offset !== record.length ||
      (db.u32(row, 0) & 0x1fffff) !== record.readUInt32LE(0) ||
      !record.subarray(4).every((value, index) => db.u8(row, index + 4) === value)
    )
      throw new Error('扩展库曲目含未知信息，已停止写入')
  }
  return rows
}
export function appendExtensionTracks(bytes: Buffer, before: UsbCatalog, after: UsbCatalog) {
  const db = new UsbPdbContainer(bytes)
  const original = before.content.map((row) => n(row, 'content_id'))
  if (!checkExtensionTracks(db, original).length) return bytes
  const current = catalogIndex(after.content, 'content_id')
  if (original.some((id) => !current.has(id))) throw new Error('追加曲目时旧曲目编号丢失')
  // New tracks do not receive empty table 6 rows, even if older ones have
  // them. With no tag changes there is no extension transaction to publish.
  return bytes
}
export function generateDeviceExtension(c: UsbCatalog) {
  const owner = n(c.property[0], 'myTagMasterDBID')
  const db = seed(true, !!owner)
  if (owner) db.appendRow(7, extRow(0x700, owner, [34, 35, 36, 37, 38]), true)
  db.finishTransaction()
  for (const r of c.myTag) {
    const name = deviceText(s(r, 'name'))
    db.appendRow(
      3,
      align(
        [
          words(0x680, 0, 0, n(r, 'myTag_id_parent'), n(r, 'sequenceNo'), n(r, 'myTag_id')),
          bytesOf(0, 0, 0, n(r, 'attribute'), 3, 31, 31 + name.length),
          name,
          bytesOf(3)
        ],
        8
      ),
      true
    )
  }
  db.finishTransaction()
  for (const r of c.myTag_content)
    db.appendRow(4, words(0, n(r, 'content_id'), n(r, 'myTag_id'), 3))
  // 7.2.16 does not populate table 6 for ordinary new exports.
  return db.toBuffer()
}

/** A first export assigns the next page at first use of a table. New
 * dictionaries, the track + export count, artwork and the track's artwork
 * link are distinct commits. In particular the two writes of an illustrated
 * track can land in different slots or even on different pages. */
export function createTrackExporter(db: UsbPdbContainer, c: UsbCatalog, before?: UsbCatalog) {
  const dictionaries = [
    ...deviceDictionaries,
    {
      type: 5,
      table: 'key',
      encode: (r: CatalogRow) =>
        align([words(n(r, 'key_id'), n(r, 'key_id')), deviceText(s(r, 'name'))])
    }
  ]
  const pending = new Map(
    dictionaries.map(({ type, table, encode }) => {
      const key = table + '_id'
      const rows = catalogIndex(c[table], key)
      for (const old of before?.[table] ?? []) rows.delete(n(old, key))
      return [table, { type, encode, rows }] as const
    })
  )
  const insert = (table: string, id: number) => {
    const { type, encode, rows } = pending.get(table)!
    const row = rows.get(id)
    if (!row) return
    db.appendRow(type, encode(row), type === 2 || type === 3)
    db.finishTransaction()
    rows.delete(id)
  }
  let count = before?.content.length ?? 0
  return {
    add(track: CatalogRow) {
      if (before && !count) db.activateExportHistory(true)
      for (const field of [
        'artist_id_artist',
        'artist_id_composer',
        'artist_id_remixer',
        'artist_id_originalArtist'
      ])
        insert('artist', n(track, field))
      insert('genre', n(track, 'genre_id'))
      const album = n(track, 'album_id')
      const albumRow = pending.get('album')!.rows.get(album)
      if (albumRow) insert('artist', n(albumRow, 'artist_id'))
      insert('album', album)
      insert('label', n(track, 'label_id'))
      insert('key', n(track, 'key_id'))
      const image = n(track, 'image_id')
      const record = deviceTrackRecord(track)
      record.writeUInt32LE(0, 28)
      const [counter] = db.rows(19)
      if (!counter || db.u32(counter, 4) !== count) throw new Error('设备曲目计数不一致')
      const row = db.appendRow(0, record, true)
      db.replaceRecord(counter, { 4: ++count }, true)
      db.finishTransaction()
      if (image) {
        insert('image', image)
        if (db.u32(row, 72) !== n(track, 'content_id')) throw new Error('设备曲目封面关联失败')
        // A recycled slot may be wider than the actual serialized track.
        // Carrying its slack into a new allocation changes later page breaks.
        db.deleteRow(row)
        record.writeUInt32LE(image, 28)
        db.appendRow(0, record, true)
        db.finishTransaction()
      }
    },
    finish() {
      // Retain unreferenced dictionaries during a complete conversion.
      for (const [table, { rows }] of pending) for (const id of rows.keys()) insert(table, id)
    }
  }
}

function writeInitialTracks(db: UsbPdbContainer, c: UsbCatalog) {
  const pending = catalogIndex(c.content, 'content_id')
  const tracks = createTrackExporter(db, c)
  const members = new Map<number, CatalogRow[]>()
  for (const row of c.playlist_content) {
    const id = n(row, 'playlist_id')
    const list = members.get(id) ?? []
    list.push(row)
    members.set(id, list)
  }
  for (const row of c.playlist) {
    const id = n(row, 'playlist_id')
    db.appendRow(
      7,
      playlistRecord(
        id,
        n(row, 'playlist_id_parent'),
        n(row, 'sequenceNo'),
        !!row.attribute,
        s(row, 'name')
      )
    )
    db.finishTransaction()
    const list = members.get(id) ?? []
    for (const member of list.sort((a, b) => n(a, 'sequenceNo') - n(b, 'sequenceNo'))) {
      const trackId = n(member, 'content_id')
      const track = pending.get(trackId)
      if (track) {
        tracks.add(track)
        pending.delete(trackId)
      }
      db.appendRow(8, words(n(member, 'sequenceNo'), trackId, id))
      db.finishTransaction()
    }
  }
  for (const track of pending.values()) tracks.add(track)
  tracks.finish()
}

export function generateDevice(c: UsbCatalog) {
  validateCatalog(c)
  if (c.recommendedLike.length) throw new Error('旧曲库尚不能转换推荐关联')
  const db = seed(false)
  const write = (type: number, table: string, encode: (row: CatalogRow) => Buffer) => {
    for (const r of c[table]) db.appendRow(type, encode(r), [0, 2, 3].includes(type))
  }
  const date = deviceText(s(c.property[0], 'createdDate'))
  const name = s(c.property[0], 'deviceName')
  db.appendRow(19, exportHistoryRecord(0, date, deviceText(name)), true)
  db.finishTransaction()
  write(6, 'color', (r) =>
    align([words(0), bytesOf(n(r, 'color_id'), n(r, 'color_id'), 0, 0), deviceText(s(r, 'name'))])
  )
  db.finishTransaction()
  write(16, 'menuItem', (r) =>
    align([short(n(r, 'menuItem_id')), short(n(r, 'kind')), deviceText(s(r, 'name'))])
  )
  db.finishTransaction()
  const shortcuts = new Map([
    [2, 2],
    [3, 3],
    [4, 1],
    [5, 5],
    [14, 4],
    [15, 6]
  ])
  const orderedSettings = (table: 'category' | 'sort') =>
    c[table]
      .slice()
      .sort(
        (a, b) =>
          n(a, 'sequenceNo') - n(b, 'sequenceNo') || n(a, table + '_id') - n(b, table + '_id')
      )
  for (const r of orderedSettings('category')) {
    const id = n(r, 'menuItem_id')
    const flags = r.isVisible ? (id === 27 ? 2 : 0) : id === 22 && r.sequenceNo ? 5 : 1
    db.appendRow(
      17,
      Buffer.concat([
        short(id),
        short(n(r, 'category_id')),
        bytesOf(shortcuts.get(id) ?? 99, flags),
        short(n(r, 'sequenceNo'))
      ])
    )
  }
  db.finishTransaction()
  for (const r of orderedSettings('sort')) {
    const flags = !r.isVisible ? 1 : r.isSelectedAsSubColumn ? 2 : 0
    db.appendRow(
      18,
      Buffer.concat([
        short(n(r, 'menuItem_id')),
        short(n(r, 'sort_id')),
        bytesOf(flags, n(r, 'sequenceNo')),
        short(0)
      ])
    )
  }
  db.finishTransaction()
  // Expand a named template to the blank initial record and the following
  // name transaction. This also checks space for its first count update.
  if (name && !db.activateExportHistory(true)) throw new Error('设备名称初始化失败')
  writeInitialTracks(db, c)
  appendDeviceBanks(db, c)
  write(11, 'history', (r) => named(r, 'history_id'))
  write(12, 'history_content', (r) =>
    words(n(r, 'content_id'), n(r, 'history_id'), n(r, 'sequenceNo'))
  )
  const device = db.toBuffer(),
    extended = generateDeviceExtension(c)
  const saved = readDeviceCatalog(device, extended)
  if (saved.property[0].deviceName !== s(c.property[0], 'deviceName'))
    throw new Error('设备名称写入后核对失败')
  return { device, extended }
}
