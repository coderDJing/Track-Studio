import { describe, expect, it } from 'vitest'
import { patchDeviceCatalog } from './usbCatalogPatch'
import { readDeviceCatalog } from './usbDeviceCatalog'
import { deviceText, deviceTrackRecord, generateDevice } from './usbDeviceGeneration'
import { emptyUsbCatalog } from './usbImportCatalog'
import { UsbPdbContainer, type UsbPdbRow } from './usbPdbContainer'
import { UsbPdbEditor } from './usbPdbEditor'
import {
  alignedDictionaryRecord,
  inspectDeviceTrackLayout,
  packDeviceDictionary,
  packDeviceTrack
} from './usbPdbTrackLayout'
import { emptyUsbMutation } from './usbWriteModel'

function record(id: number) {
  return deviceTrackRecord({
    content_id: id,
    isrc: 'ZZ0002600001',
    title: '🎧 无损 ' + id,
    path: '/Contents/' + id + '.wav'
  })
}

function compact(full: Buffer) {
  const { used } = inspectDeviceTrackLayout(full)
  return Buffer.from(full.subarray(0, Math.ceil(used / 4) * 4))
}

function source() {
  return new UsbPdbContainer(generateDevice(emptyUsbCatalog()).device)
}
const bytes = (db: UsbPdbContainer, row: UsbPdbRow) => db.rowBytes(row, 0, row.end - row.offset)

function verifyTracks(output: Buffer, ids: number[]) {
  const db = new UsbPdbContainer(output)
  const rows = db.rows(0)
  expect(rows.map((row) => db.u32(row, 72)).sort((a, b) => a - b)).toEqual(ids)
  for (const row of rows) {
    const saved = bytes(db, row)
    const original = record(db.u32(row, 72))
    expect(saved.length).toBeGreaterThanOrEqual(original.length)
    expect(saved.readUInt32LE() >>> 21).toBe(row.slot)
    expect(saved.subarray(4, original.length).equals(original.subarray(4))).toBe(true)
  }
  expect(UsbPdbContainer.preparePublication(output).equals(output)).toBe(true)
}

describe('DeviceSQL record allocation on publication', () => {
  it('budgets each framed string independently from its compact offset', () => {
    const empty = deviceTrackRecord({})
    expect(empty.length).toBe(224)
    expect(inspectDeviceTrackLayout(empty)).toEqual({ used: 157, capacity: 224 })
    expect(compact(empty)).toHaveLength(160)
    const names = ['A', '长名', 'b'.repeat(127), ...Array<string>(18).fill('')].map(deviceText)
    const full = packDeviceTrack(empty.subarray(0, 94), names)
    expect([94, 96, 98, 100].map((n) => full.readUInt16LE(n))).toEqual([136, 140, 148, 279])
    expect(full.length).toBe(140 + 4 + 8 + 132 + 18 * 4)
    expect(() => record(1)).not.toThrow()
    expect(() => deviceTrackRecord({ path: '文'.repeat(2000) })).toThrow(/容量/)
  })

  it('reallocates dense compact pages without changing a slot on a no-op', () => {
    const db = source()
    const ids = Array.from({ length: 92 }, (_, i) => i + 1)
    for (const id of ids) db.appendRow(0, compact(record(id)), true)
    const before = db.toBuffer()
    const copy = Buffer.from(before)
    expect(UsbPdbContainer.preparePublication(before, copy).equals(copy)).toBe(true)
    const saved = UsbPdbContainer.preparePublication(before)
    expect(saved.length).toBeGreaterThan(before.length)
    expect(saved.readUInt32LE(16)).toBe(5)
    verifyTracks(saved, ids)
    expect(before.equals(copy)).toBe(true)
  })

  it('keeps native records at their offsets and preserves their slack in mixed tables', () => {
    const db = source()
    const native = Buffer.concat([record(1), Buffer.alloc(12, 0x77)])
    db.appendRow(0, native, true)
    db.appendRow(0, compact(record(2)), true)
    db.appendRow(0, record(3), true)
    db.appendRow(0, compact(record(4)), true)
    db.finishTransaction()
    const first = db.rows(0)[0]
    db.deleteRow(db.rows(0)[2])
    const saved = UsbPdbContainer.preparePublication(db.toBuffer())
    const after = new UsbPdbContainer(saved)
    expect(after.rows(0)[0]).toEqual(first)
    expect(bytes(after, first).equals(native)).toBe(true)
    verifyTracks(saved, [1, 2, 4])
  })

  it('prepares a dense table before appending without leaving a second deleted copy', () => {
    const db = source()
    const ids = Array.from({ length: 132 }, (_, i) => i + 1)
    for (const id of ids) db.appendRow(0, compact(record(id)), true)
    const old = db.toBuffer()
    expect(UsbPdbContainer.editTracks(old, (input) => Buffer.from(input))).toBe(old)
    const edited = UsbPdbContainer.editTracks(old, (input) => {
      const staged = new UsbPdbContainer(input)
      staged.appendRow(0, record(133), true)
      return staged.toBuffer()
    })
    const saved = UsbPdbContainer.preparePublication(edited, old)
    verifyTracks(saved, [...ids, 133])
    for (const row of new UsbPdbContainer(saved).rows(0)) {
      const packed = saved.readUIntLE(row.pageIndex * 4096 + 24, 3)
      expect(packed & 0x1fff).toBe(packed >>> 13)
    }
  })

  it('preserves unmodelled frames and the original spelling of unedited counters on tag updates', () => {
    const catalog = emptyUsbCatalog()
    catalog.content = [{ content_id: 1, title: 'Before', path: '/Contents/test.wav' }]
    catalog.property[0].numberOfContents = 1
    const { device, extended } = generateDevice(catalog)
    const db = new UsbPdbContainer(device)
    const first = db.rows(0)[0]
    const frames = Array.from({ length: 21 }, (_, i) =>
      db.rawStringBytes(first, db.u16(first, 94 + 2 * i))
    )
    frames[1] = deviceText('opaque')
    frames[3] = deviceText('002')
    frames[18] = deviceText('自定义')
    const header = Buffer.from(db.rowBytes(first, 0, 94))
    header[93] = 42
    db.deleteRow(first)
    db.appendRow(0, packDeviceTrack(header, frames), true)
    const input = db.toBuffer()
    const before = readDeviceCatalog(input, extended)
    const after = structuredClone(before)
    Object.assign(after.content[0], { title: 'After 🎵', trackNo: 14, discNo: 2, rating: 4 })
    const output = patchDeviceCatalog(input, before, after)
    const written = readDeviceCatalog(output, extended).content[0]
    expect(written).toMatchObject({
      title: 'After 🎵',
      trackNo: 14,
      discNo: 2,
      rating: 4,
      informationUpdateCount: 1
    })
    const next = new UsbPdbContainer(output)
    const updated = next.rows(0)[0]
    expect(next.u8(updated, 93)).toBe(42)
    for (const [i, frame] of frames.entries()) {
      if (i === 2 || i === 17) continue
      expect(next.rawStringBytes(updated, next.u16(updated, 94 + 2 * i))).toEqual(frame)
    }
  })

  it('rejects unknown frames, overlapping offsets and nonzero compact tails before changing input', () => {
    const db = source()
    db.appendRow(0, compact(deviceTrackRecord({ content_id: 7 })), true)
    db.finishTransaction()
    const first = db.rows(0)[0]
    for (const [i, value] of [
      [94, 12],
      [96, 136],
      [136, 0x20],
      [136, 1],
      [159, 5]
    ]) {
      const bad = db.toBuffer()
      bad[first.offset + i] = value
      const copy = Buffer.from(bad)
      expect(() => UsbPdbContainer.preparePublication(bad)).toThrow()
      expect(bad.equals(copy)).toBe(true)
    }
  })

  it.each([2, 3] as const)('uses the aligned long name pointer in dictionary %d', (type) => {
    const start = type === 2 ? 10 : 22
    const prefix = Buffer.alloc(start)
    prefix.writeUInt32LE((4 << 21) | (type === 2 ? 0x60 : 0x80))
    prefix[start - 2] = 3
    prefix[start - 1] = start
    const name = deviceText('词典 🎹')
    const short = packDeviceDictionary(prefix, deviceText('short'))
    const long = packDeviceDictionary(prefix, name)
    expect(short[start - 1]).toBe(start)
    expect(long[start - 1]).toBe(start + 2)
    const legacy = Buffer.concat([prefix, name], 4 * Math.ceil((start + name.length) / 4) + 8)
    const result = alignedDictionaryRecord(legacy, type, 4)!
    expect(result.length).toBe(legacy.length)
    expect(result[start - 1]).toBe(start + 2)
    expect(result.subarray(start + 2, start + 2 + name.length)).toEqual(name)
    expect(alignedDictionaryRecord(result, type, 4)).toBeUndefined()
    expect(() => alignedDictionaryRecord(legacy, type, 3)).toThrow()
    legacy[legacy.length - 1] = 1
    expect(() => alignedDictionaryRecord(legacy, type, 4)).toThrow()
  })

  it('keeps repeated tracks distinct through multiple pages of order changes', () => {
    const c = emptyUsbCatalog()
    c.content = [1, 2, 3].map((content_id) => ({
      content_id,
      path: '/Contents/' + content_id + '.wav'
    }))
    c.property[0].numberOfContents = 3
    c.playlist = [{ playlist_id: 1, sequenceNo: 1, attribute: 0, name: 'Set' }]
    const ids = Array.from({ length: 655 }, (_, i) => (i % 3) + 1)
    c.playlist_content = ids.map((content_id, i) => ({
      playlist_id: 1,
      sequenceNo: i + 1,
      content_id
    }))
    const { device } = generateDevice(c)
    let bytes = device
    for (const trackIds of [
      ids.slice().reverse(),
      [...ids.slice(187), ...ids.slice(0, 187)],
      ids
    ]) {
      const editor = new UsbPdbEditor(bytes)
      editor.apply({ ...emptyUsbMutation(), reorders: [{ playlistId: 1, trackIds }] })
      bytes = UsbPdbContainer.preparePublication(editor.toBuffer(), bytes)
      const db = new UsbPdbContainer(bytes)
      expect(new Set(db.rows(8).map((r) => r.pageIndex)).size).toBeGreaterThan(2)
      expect(db.playlistEventIssues()).toEqual([])
      const rows = db.rows(8).sort((a, b) => db.u32(a, 0) - db.u32(b, 0))
      expect(rows.map((row) => db.u32(row, 4))).toEqual(trackIds)
      expect(rows.map((row) => db.u32(row, 0))).toEqual(ids.map((_, i) => i + 1))
    }
  })
})
