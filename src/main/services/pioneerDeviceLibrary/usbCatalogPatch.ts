import { type UsbCatalog, numberField as n, textField as s, catalogIndex } from './usbCatalog'
import { trackShorts, trackText, trackWords } from './usbDeviceCatalog'
import {
  appendDeviceBanks,
  createTrackExporter,
  deviceDictionaries,
  deviceText,
  rebuildPdbTrackRowWithOverrides,
  playlistRecord
} from './usbDeviceGeneration'
import { UsbPdbContainer } from './usbPdbContainer'
import { catalogTree, orderedNodes, same, type UsbNode } from './usbSyncTree'
import { histories } from './usbReconcile'

type ExportEntry = { id: number; playlist: number; position: number }

function memberRecord(list: number, track: number, sequence: number, history: boolean) {
  const data = Buffer.alloc(12)
  data.writeUInt32LE(history ? track : sequence)
  data.writeUInt32LE(history ? list : track, 4)
  data.writeUInt32LE(history ? sequence : list, 8)
  return data
}
function updateMembers(db: UsbPdbContainer, type: 8 | 12, target: Map<number, number[]>) {
  const history = type === 12
  const order = history ? 8 : 0,
    track = history ? 0 : 4,
    owner = history ? 4 : 8
  const counts = new Map<number, number>()
  const rows = db.rows(type).sort((a, b) => db.u32(a, order) - db.u32(b, order))
  for (const row of rows) {
    const id = db.u32(row, owner)
    if (!target.has(id)) continue
    const position = counts.get(id) ?? 0
    const desired = target.get(id)![position]
    if (desired === undefined) db.deleteRow(row)
    else db.replaceRecord(row, { [order]: position + 1, [track]: desired })
    counts.set(id, position + 1)
  }
  for (const [id, members] of target)
    for (let i = counts.get(id) ?? 0; i < members.length; i++)
      db.appendRow(type, memberRecord(id, members[i], i + 1, history))
}

export function patchDeviceTree(
  db: UsbPdbContainer,
  before: UsbNode[],
  after: UsbNode[],
  movedId?: number,
  exportEntries?: ExportEntry[]
) {
  const previous = new Map(before.map((r) => [r.id, r]))
  const nodes = new Map(after.map((r) => [r.id, r]))
  const changes = new Map<number, number[]>()
  const created = after.filter((node) => !previous.has(node.id))
  const added = created.length === 1 ? created[0] : undefined
  // Creating at the head of a folder first allocates the new node at the tail.
  // Existing siblings shift in their old display order, then the new node moves.
  if (added?.order === 0 && before.every((row) => nodes.has(row.id))) {
    const siblings = before.filter((node) => node.parent === added.parent)
    if (siblings.length) {
      const tail = siblings.reduce((n, row) => Math.max(n, row.order + 1), 0)
      db.appendRow(7, playlistRecord(added.id, added.parent, tail, added.folder, added.name))
      db.finishTransaction()
      previous.set(added.id, { ...added, order: tail, members: [] })
      movedId = added.id
    }
  }
  const rows = new Map(db.rows(7).map((r) => [db.u32(r, 12), r]))
  const moved = (node: UsbNode) =>
    Number(node.id === movedId || node.parent !== nodes.get(node.id)?.parent)
  // During export native shifts the siblings in reverse physical order.
  // A manual tree edit processes them in display order. Both move the new row last.
  const ordered = exportEntries
    ? [...rows.keys()]
        .reverse()
        .map((id) => previous.get(id)!)
        .sort((a, b) => moved(a) - moved(b))
    : orderedNodes([...previous.values()]).sort((a, b) => moved(a) - moved(b))
  for (const node of ordered) {
    const row = rows.get(node.id)
    if (!row) throw new Error('设备歌单记录缺失')
    const id = db.u32(row, 12)
    const next = nodes.get(id)
    if (!next) {
      db.deleteRow(row)
      changes.set(id, [])
      continue
    }
    if (db.string(row, 20) !== next.name) {
      const record = playlistRecord(id, next.parent, next.order, next.folder, next.name)
      record.writeUInt32LE(db.u32(row, 4), 4)
      if (node.folder === next.folder) record.writeUInt32LE(db.u32(row, 16), 16)
      db.deleteRow(row)
      db.appendRow(7, record)
    } else db.replaceRecord(row, { 0: next.parent, 8: next.order })
  }
  for (const node of after) {
    if (!previous.has(node.id))
      db.appendRow(7, playlistRecord(node.id, node.parent, node.order, node.folder, node.name))
    const prior = previous.get(node.id)?.members ?? []
    if (same(prior, node.members)) continue
    if (exportEntries && prior.every((id, i) => id === node.members[i])) {
      for (let i = prior.length; i < node.members.length; i++)
        exportEntries.push({ id: node.members[i], playlist: node.id, position: i + 1 })
    } else changes.set(node.id, node.members)
  }
  if (changes.size) updateMembers(db, 8, changes)
}

/** Leave unrelated layout, settings, unknown row bytes and audio untouched. */
export function patchDeviceCatalog(
  bytes: Buffer,
  before: UsbCatalog,
  after: UsbCatalog,
  movedId?: number,
  sourceEdits?: ReadonlySet<number>
) {
  const tracks = catalogIndex(after.content, 'content_id')
  const previousTracks = catalogIndex(before.content, 'content_id')
  const additions = new Map([...tracks].filter(([id]) => !previousTracks.has(id)))
  const exporting = additions.size > 0 || sourceEdits !== undefined
  const db = new UsbPdbContainer(bytes, exporting ? 'export' : 'edit')
  const entries: ExportEntry[] | undefined = exporting ? [] : undefined
  patchDeviceTree(db, catalogTree(before), catalogTree(after), movedId, entries)
  if (entries) db.finishTransaction()
  appendDeviceBanks(db, after, before)
  for (const { type, table, encode } of exporting ? [] : deviceDictionaries) {
    const key = table + '_id'
    const oldIds = new Set(before[table].map((row) => n(row, key)))
    for (const row of after[table])
      if (!oldIds.has(n(row, key))) db.appendRow(type, encode(row), type === 2 || type === 3)
  }
  const old = histories(before),
    next = histories(after)
  const updates = new Map<number, number[]>()
  for (const row of db.rows(11)) {
    const id = db.u32(row, 0)
    const desired = next.get(id)
    if (!desired || desired.row.name !== db.string(row, 4)) db.deleteRow(row)
    if (!desired) updates.set(id, [])
  }
  for (const [id, { row, members }] of next) {
    if (old.get(id)?.row.name !== row.name) {
      const text = deviceText(String(row.name))
      const record = Buffer.alloc(4 + Math.ceil(text.length / 4) * 4)
      record.writeUInt32LE(id)
      text.copy(record, 4)
      db.appendRow(11, record)
    }
    if (!same(old.get(id)?.members, members)) updates.set(id, members)
  }
  if (updates.size) updateMembers(db, 12, updates)
  if (!exporting && db.hasTable(5)) {
    const existingKeys = new Set(db.rows(5).map((row) => db.u32(row, 0)))
    for (const keyRow of after.key) {
      const keyId = n(keyRow, 'key_id')
      if (keyId > 0 && !existingKeys.has(keyId)) {
        const text = deviceText(String(keyRow.name ?? ''))
        const record = Buffer.alloc(8 + Math.ceil(text.length / 4) * 4)
        record.writeUInt32LE(keyId, 0)
        record.writeUInt32LE(keyId, 4)
        text.copy(record, 8)
        db.appendRow(5, record)
        existingKeys.add(keyId)
      }
    }
  }
  if (db.hasTable(6)) {
    const existingColors = new Set(db.rows(6).map((row) => db.u8(row, 4)))
    for (const colorRow of after.color) {
      const colorId = n(colorRow, 'color_id')
      if (colorId >= 1 && colorId <= 8 && !existingColors.has(colorId)) {
        const text = deviceText(String(colorRow.name ?? ''))
        const record = Buffer.alloc(8 + Math.ceil(text.length / 4) * 4)
        record[4] = colorId
        record[5] = colorId
        text.copy(record, 8)
        db.appendRow(6, record)
        existingColors.add(colorId)
      }
    }
  }
  const metadata = [
    'title',
    'artist_id_artist',
    'album_id',
    'genre_id',
    'label_id',
    'trackNo',
    'discNo',
    'releaseYear'
  ]
  for (const row of db.rows(0)) {
    const track = tracks.get(db.u32(row, 0x48))
    if (!track) throw new Error('更新时曲目编号发生变化')
    const old = previousTracks.get(n(track, 'content_id'))!
    const changed = metadata.filter((key) => (track[key] ?? 0) !== (old[key] ?? 0))
    const linked = sourceEdits?.has(n(track, 'content_id'))
    if (linked) changed.push('masterDbId', 'masterContentId')
    if (
      changed.length ||
      track.analysisDataFilePath !== db.string(row, db.u16(row, 94 + 28)) ||
      track.djComment !== db.string(row, db.u16(row, 94 + 32)) ||
      track.color_id !== db.u8(row, 88) ||
      track.rating !== db.u8(row, 89) ||
      track.bpmx100 !== db.u32(row, 56) ||
      n(track, 'key_id') !== db.u32(row, 0x20)
    ) {
      const stringSlots = new Map<number, string>()
      if (changed.length) {
        const count = linked
          ? n(track, 'informationUpdateCount')
          : n(old, 'informationUpdateCount') + 1
        if (!Number.isSafeInteger(count)) throw new Error('曲目更新计数溢出')
        stringSlots.set(trackText.indexOf('informationUpdateCount'), String(count))
      }
      for (const key of ['title', 'analysisDataFilePath', 'djComment']) {
        const i = trackText.indexOf(key)
        if (db.string(row, db.u16(row, 94 + i * 2)) !== s(track, key))
          stringSlots.set(i, s(track, key))
      }
      const record = rebuildPdbTrackRowWithOverrides(db, row, {
        stringSlots,
        headMutator(head) {
          for (const key of [...changed, 'bpmx100', 'key_id']) {
            if (key === 'title') continue
            const word = trackWords.indexOf(key)
            const short = trackShorts.indexOf(key)
            if (word >= 0) head.writeUInt32LE(n(track, key), 4 + word * 4)
            else if (short >= 0) head.writeUInt16LE(n(track, key), 76 + short * 2)
            else throw new Error('设备曲目字段无法安全修改 ' + key)
          }
          head.writeUInt8(n(track, 'color_id'), 88)
          head.writeUInt8(n(track, 'rating'), 89)
        }
      })
      db.deleteRow(row)
      db.appendRow(0, record, true)
    }
  }
  if (entries) {
    db.finishTransaction()
    const exporter = createTrackExporter(db, after, before)
    // Export commits a song before its membership. A repeated SET occurrence
    // writes a second membership without allocating a second track.
    for (const { id, playlist, position } of entries) {
      const track = additions.get(id)
      if (track) {
        exporter.add(track)
        additions.delete(id)
      }
      db.appendRow(8, memberRecord(playlist, id, position, false))
      db.finishTransaction()
    }
    for (const row of additions.values()) exporter.add(row)
    exporter.finish()
  }
  return db.toBuffer()
}
