import { type UsbCatalog, numberField as n, catalogIndex } from './usbCatalog'
import { deviceText, deviceTrackRecord, playlistRecord } from './usbDeviceGeneration'
import { UsbPdbContainer } from './usbPdbContainer'
import { catalogTree, same, type UsbNode } from './usbSyncTree'
import { histories } from './usbReconcile'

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

export function patchDeviceTree(db: UsbPdbContainer, before: UsbNode[], after: UsbNode[]) {
  const previous = new Map(before.map((r) => [r.id, r]))
  const nodes = new Map(after.map((r) => [r.id, r]))
  const changes = new Map<number, number[]>()
  for (const row of db.rows(7)) {
    const id = db.u32(row, 12)
    const next = nodes.get(id)
    if (!next) {
      db.deleteRow(row)
      changes.set(id, [])
      continue
    }
    if (db.string(row, 20) !== next.name) {
      db.deleteRow(row)
      db.appendRow(7, playlistRecord(id, next.parent, next.order, next.folder, next.name))
    } else db.replaceRecord(row, { 0: next.parent, 8: next.order })
  }
  for (const node of after) {
    if (!previous.has(node.id))
      db.appendRow(7, playlistRecord(node.id, node.parent, node.order, node.folder, node.name))
    if (!same(previous.get(node.id)?.members, node.members)) changes.set(node.id, node.members)
  }
  if (changes.size) updateMembers(db, 8, changes)
}

/** Leave unrelated layout, settings, unknown row bytes and audio untouched. */
export function patchDeviceCatalog(bytes: Buffer, before: UsbCatalog, after: UsbCatalog) {
  const db = new UsbPdbContainer(bytes)
  patchDeviceTree(db, catalogTree(before), catalogTree(after))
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
  if (db.hasTable(5)) {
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
  const tracks = catalogIndex(after.content, 'content_id')
  const previousTracks = catalogIndex(before.content, 'content_id')
  // Cleanup can reconnect existing audio to its original ANLZ bundle.
  // Append after walking existing rows so their physical offsets stay valid.
  const additions = [...tracks].filter(([id]) => !previousTracks.has(id))
  for (const row of db.rows(0)) {
    const track = tracks.get(db.u32(row, 0x48))
    if (!track) throw new Error('更新时曲目编号发生变化')
    if (
      track.analysisDataFilePath !== db.string(row, db.u16(row, 94 + 28)) ||
      track.djComment !== db.string(row, db.u16(row, 94 + 32)) ||
      track.color_id !== db.u8(row, 88) ||
      track.rating !== db.u8(row, 89) ||
      track.bpmx100 !== db.u32(row, 56) ||
      track.key_id !== db.u32(row, 0x20)
    ) {
      const old = previousTracks.get(n(track, 'content_id'))!
      const record = deviceTrackRecord({
        ...old,
        color_id: n(track, 'color_id'),
        rating: n(track, 'rating'),
        bpmx100: n(track, 'bpmx100'),
        key_id: n(track, 'key_id'),
        djComment: track.djComment,
        analysisDataFilePath: track.analysisDataFilePath
      })
      db.deleteRow(row)
      db.appendRow(0, record, true)
    }
  }
  if (additions.length) {
    for (const [, row] of additions) db.appendRow(0, deviceTrackRecord(row), true)
    for (const row of db.rows(19)) db.patchU32(row, 4, tracks.size)
  }
  return db.toBuffer()
}
