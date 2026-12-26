import {
  type UsbCatalog,
  type CatalogRow,
  numberField as n,
  textField as s,
  validateCatalog
} from './usbCatalog'
import { trackWords, trackShorts, trackText, readDeviceCatalog } from './usbDeviceCatalog'
import { UsbPdbContainer } from './usbPdbContainer'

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
  let data = Buffer.alloc(0)
  const offsets = trackText.map((key, i) => {
    const value = !key
      ? ''
      : i >= 2 && i <= 4
        ? String(row[key] ?? '')
        : i === 6 || i === 7
          ? n(row, key)
            ? 'ON'
            : ''
          : s(row, key)
    const part =
      key === 'isrc' && /^[!-~]{12}$/.test(value)
        ? Buffer.concat([bytesOf(0x90, 18, 0, 0, 3), Buffer.from(value, 'ascii'), bytesOf(0)])
        : deviceText(value)
    if (!(part[0] & 1)) data = align([data])
    const offset = short(136 + data.length)
    data = Buffer.concat([data, part])
    return offset
  })
  return align([head, ...offsets, data])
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
function header(c: UsbCatalog) {
  const date = deviceText(s(c.property[0], 'createdDate')),
    version = deviceText(s(c.property[0], 'dbVersion'))
  if (date.length !== 11) throw new Error('设备创建日期格式无效')
  return align(
    [
      words(
        0x280,
        c.content.reduce((v, r) => Math.max(v, n(r, 'content_id')), 0),
        0
      ),
      date,
      bytesOf(14 + date.length, 14 + date.length + version.length),
      version,
      deviceText(s(c.property[0], 'deviceName'))
    ],
    7
  )
}
function seed(extended: boolean) {
  const count = extended ? 9 : 20
  const data = Buffer.alloc(count * 8192)
  words(0, 4096, count, count * 2 + 1, 5, 2).copy(data)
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
  return new UsbPdbContainer(data)
}
const extRow = (kind: number, id: number, offsets: number[]) =>
  align(
    [words(kind, 0, 0, 0, 0, 0, id), bytesOf(3, ...offsets), Buffer.alloc(offsets.length, 3)],
    12
  )
const extensionTrack = (id: number) => extRow(0x6e0, id, [33, 34, 35, 36])

// Only accept the exact, empty track-extension layout emitted below, with
// one row per original track. Unknown payloads may carry player metadata.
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
  if (remaining.size) throw new Error('扩展库曲目与主库不匹配')
  return rows
}
export function appendExtensionTracks(bytes: Buffer, before: UsbCatalog, after: UsbCatalog) {
  const db = new UsbPdbContainer(bytes)
  const original = before.content.map((row) => n(row, 'content_id'))
  if (!checkExtensionTracks(db, original).length) return bytes
  const known = new Set(original)
  const ids = after.content.map((row) => n(row, 'content_id'))
  for (const id of ids) if (!known.has(id)) db.appendRow(6, extensionTrack(id), true)
  const result = db.toBuffer()
  checkExtensionTracks(new UsbPdbContainer(result), ids)
  return result
}
export function generateDeviceExtension(c: UsbCatalog) {
  const db = seed(true)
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
  for (const r of c.myTag_content)
    db.appendRow(4, words(0, n(r, 'content_id'), n(r, 'myTag_id'), 3))
  for (const r of c.content) db.appendRow(6, extensionTrack(n(r, 'content_id')), true)
  const owner = n(c.property[0], 'myTagMasterDBID')
  if (owner) db.appendRow(7, extRow(0x700, owner, [34, 35, 36, 37, 38]), true)
  return db.toBuffer()
}
export function generateDevice(c: UsbCatalog) {
  validateCatalog(c)
  if (c.recommendedLike.length) throw new Error('旧曲库尚不能转换推荐关联')
  const db = seed(false)
  const write = (type: number, table: string, encode: (row: CatalogRow) => Buffer) => {
    for (const r of c[table]) db.appendRow(type, encode(r), [0, 2, 3].includes(type))
  }
  write(0, 'content', deviceTrackRecord)
  write(1, 'genre', (r) => named(r, 'genre_id'))
  write(2, 'artist', (r) =>
    align([words(0x60, n(r, 'artist_id')), bytesOf(3, 10), deviceText(s(r, 'name'))], 8)
  )
  write(3, 'album', (r) =>
    align(
      [
        words(0x80, 0, n(r, 'artist_id'), n(r, 'album_id'), 0),
        bytesOf(3, 22),
        deviceText(s(r, 'name'))
      ],
      8
    )
  )
  write(4, 'label', (r) => named(r, 'label_id'))
  write(5, 'key', (r) => align([words(n(r, 'key_id'), n(r, 'key_id')), deviceText(s(r, 'name'))]))
  write(6, 'color', (r) =>
    align([words(0), bytesOf(n(r, 'color_id'), n(r, 'color_id'), 0, 0), deviceText(s(r, 'name'))])
  )
  write(7, 'playlist', (r) =>
    playlistRecord(
      n(r, 'playlist_id'),
      n(r, 'playlist_id_parent'),
      n(r, 'sequenceNo'),
      !!r.attribute,
      s(r, 'name')
    )
  )
  write(8, 'playlist_content', (r) =>
    words(n(r, 'sequenceNo'), n(r, 'content_id'), n(r, 'playlist_id'))
  )
  write(9, 'hotCueBankList', (r) => {
    if (r.attribute || r.hotCueBankList_id_parent) throw new Error('无法转换嵌套 Bank')
    return playlistRecord(n(r, 'hotCueBankList_id'), 0, n(r, 'sequenceNo'), false, s(r, 'name'))
  })
  const owners = new Map(c.cue.map((row) => [row.cue_id, n(row, 'content_id')]))
  write(10, 'hotCueBankList_cue', (r) =>
    words(n(r, 'cue_id'), n(r, 'sequenceNo'), owners.get(r.cue_id)!, n(r, 'hotCueBankList_id'))
  )
  write(11, 'history', (r) => named(r, 'history_id'))
  write(12, 'history_content', (r) =>
    words(n(r, 'content_id'), n(r, 'history_id'), n(r, 'sequenceNo'))
  )
  write(13, 'image', (r) => align([words(n(r, 'image_id')), deviceText(s(r, 'path'))]))
  write(15, 'cue', cueRecord)
  write(16, 'menuItem', (r) =>
    align([short(n(r, 'menuItem_id')), short(n(r, 'kind')), deviceText(s(r, 'name'))])
  )
  const shortcuts = new Map([
    [2, 2],
    [3, 3],
    [4, 1],
    [5, 5],
    [14, 4],
    [15, 6]
  ])
  write(17, 'category', (r) => {
    const id = n(r, 'menuItem_id')
    return Buffer.concat([
      short(id),
      short(n(r, 'category_id')),
      bytesOf(shortcuts.get(id) ?? 99, !r.isVisible ? 1 : id === 27 ? 2 : 0),
      short(n(r, 'sequenceNo'))
    ])
  })
  write(18, 'sort', (r) =>
    Buffer.concat([
      short(n(r, 'menuItem_id')),
      short(n(r, 'sort_id')),
      bytesOf(r.isVisible ? 0 : 1, n(r, 'sequenceNo')),
      short(n(r, 'isSelectedAsSubColumn'))
    ])
  )
  db.appendRow(19, header(c), true)
  const device = db.toBuffer(),
    extended = generateDeviceExtension(c)
  const saved = readDeviceCatalog(device, extended)
  if (saved.property[0].deviceName !== s(c.property[0], 'deviceName'))
    throw new Error('设备名称写入后核对失败')
  return { device, extended }
}
