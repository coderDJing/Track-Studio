import { describe, expect, it } from 'vitest'
import { readDeviceCatalog } from './usbDeviceCatalog'
import { deviceTrackRecord, generateDevice } from './usbDeviceGeneration'
import { emptyUsbCatalog } from './usbImportCatalog'
import { UsbPdbContainer } from './usbPdbContainer'

const PAGE = 4096
const reserved = (bytes: Buffer, type: number) => bytes.readUInt32LE(32 + type * 16)
const generation = (bytes: Buffer, page: number) => bytes.readUInt32LE(page * PAGE + 16)

describe('DeviceSQL first export', () => {
  it('rejects an oversized name before it prevents a safe count update', () => {
    const c = emptyUsbCatalog()
    c.property[0].deviceName = '音'.repeat(1100)
    expect(() => generateDevice(c)).toThrow('device label too large')
  })

  it('commits the template in first-use order and keeps its reserved pages empty', () => {
    const { device, extended } = generateDevice(emptyUsbCatalog())
    const tables = [19, 6, 16, 17, 18]
    expect(tables.map((t) => reserved(device, t))).toEqual([41, 42, 43, 44, 45])
    expect(tables.map((t) => generation(device, t * 2 + 2))).toEqual([1, 2, 3, 4, 5])
    expect(device.readUInt32LE(20)).toBe(6)
    expect(device.length).toBe(41 * PAGE)
    expect(device.subarray(2 * PAGE, 3 * PAGE).every((byte) => !byte)).toBe(true)
    expect(extended.readUInt32LE(20)).toBe(2)
  })

  it('commits a cover after the track and counts repeated memberships individually', () => {
    const c = emptyUsbCatalog()
    Object.assign(c.property[0], { numberOfContents: 2, myTagMasterDBID: 52 })
    c.myTag = [{ myTag_id: 1, name: 'Test' }]
    c.myTag_content = [{ myTag_id: 1, content_id: 9 }]
    c.artist = [{ artist_id: 1, name: 'Artist' }]
    c.key = [{ key_id: 6, name: 'C' }]
    c.image = [{ image_id: 7, path: '/img.jpg' }]
    c.playlist = [{ playlist_id: 99, name: 'Set' }]
    c.content = [
      { content_id: 1, path: '/b.wav', artist_id_artist: 1 },
      { content_id: 9, path: '/a.wav', artist_id_artist: 1, key_id: 6, image_id: 7 }
    ]
    c.playlist_content = [9, 1, 9].map((content_id, i) => ({
      content_id,
      sequenceNo: i + 1,
      playlist_id: 99
    }))
    const { device, extended } = generateDevice(c)
    expect([7, 2, 5, 0, 13, 8].map((t) => reserved(device, t))).toEqual([46, 47, 48, 49, 50, 51])
    expect([16, 6, 12, 28, 2, 40, 18].map((p) => generation(device, p))).toEqual([
      6, 7, 8, 10, 13, 13, 15
    ])
    expect(device.readUInt32LE(20)).toBe(16)
    const db = new UsbPdbContainer(device)
    expect(db.rows(0).map((row) => row.slot)).toEqual([1, 2])
    expect(device.readUInt32LE(2 * PAGE + 40 + 28)).toBe(0)
    expect(db.u32(db.rows(0)[0], 28)).toBe(7)
    expect(db.u32(db.rows(19)[0], 4)).toBe(2)
    expect([7, 3, 4].map((t) => reserved(extended, t))).toEqual([19, 20, 21])
    expect([16, 8, 10].map((p) => generation(extended, p))).toEqual([1, 2, 3])
    const saved = readDeviceCatalog(device, extended)
    expect(saved.playlist_content).toEqual(c.playlist_content)
    expect(saved.myTag_content).toEqual(c.myTag_content)
    expect(saved.property[0].myTagMasterDBID).toBe(52)
  })

  it('re-registers a newly retired slot after the last settled hole is consumed', () => {
    const db = new UsbPdbContainer(generateDevice(emptyUsbCatalog()).device, 'export')
    const original = (id: number) =>
      deviceTrackRecord({
        content_id: id,
        path: '/a',
        title: '曲'.repeat(485),
        djComment: 'abcdef'
      })
    const replacement = deviceTrackRecord({ content_id: 4, path: '/b', title: '曲'.repeat(360) })
    const rows = [1, 2, 3].map((id) => db.appendRow(0, original(id), true))
    db.finishTransaction()
    db.deleteRow(rows[0])
    db.deleteRow(rows[1])
    db.finishTransaction()
    const recycled = db.appendRow(0, replacement, true)
    expect(recycled.slot).toBe(0)
    expect(db.rowBytes(recycled, 153, 3).toString('ascii')).toBe('abc')
    db.finishTransaction()
    db.deleteRow(recycled)
    expect(db.appendRow(0, replacement, true).slot).toBe(1)
    const bytes = db.toBuffer()
    expect(bytes.readUInt16LE(PAGE + 38)).toBe(2)
    expect(bytes.readUInt32LE(PAGE + 60)).toBe((2 << 3) | 5)
    expect(bytes.readUInt32LE(PAGE + 64)).toBe((2 << 3) | 3)
    expect(new UsbPdbContainer(bytes).rows(0).map((r) => r.slot)).toEqual([1, 2])
  })
})
