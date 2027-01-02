import { describe, expect, it } from 'vitest'
import { patchDeviceCatalog } from './usbCatalogPatch'
import { readDeviceCatalog } from './usbDeviceCatalog'
import { deviceTrackRecord, generateDevice } from './usbDeviceGeneration'
import { emptyUsbCatalog } from './usbImportCatalog'
import { UsbPdbContainer } from './usbPdbContainer'

function library(count: number, name = '') {
  const c = emptyUsbCatalog()
  c.property[0].deviceName = name
  c.property[0].numberOfContents = count
  c.content = Array.from({ length: count }, (_, i) => ({
    content_id: i + 1,
    path: '/Contents/' + (i + 1) + '.mp3'
  }))
  return c
}

function history(bytes: Buffer) {
  const db = new UsbPdbContainer(bytes)
  const rows = db.rows(19)
  expect(rows).toHaveLength(1)
  const row = rows[0]
  const start = row.pageIndex * 4096
  const slots = bytes.readUIntLE(start + 24, 3) & 0x1fff
  const live: number[] = []
  const events: number[] = []
  const counts: number[] = []
  for (let slot = 0; slot < slots; slot++) {
    const base = start + 4096 - Math.floor(slot / 16) * 36
    const bit = 1 << (slot % 16)
    if (bytes.readUInt16LE(base - 2) & bit) events.push(slot)
    if (bytes.readUInt16LE(base - 4) & bit) live.push(slot)
    const off = bytes.readUInt16LE(base - 6 - (slot % 16) * 2)
    expect(bytes.readUInt32LE(start + 40 + off) >>> 21).toBe(slot)
    counts.push(bytes.readUInt32LE(start + 44 + off))
  }
  expect(live).toEqual([row.slot])
  expect(counts[row.slot]).toBe(db.rows(0).length)
  expect(bytes.readUInt16LE(start + 32)).toBe(events.length)
  expect(bytes.readUInt16LE(start + 34)).toBe(events[0])
  return { start, row, counts, events, slots, db }
}

describe('DeviceSQL export counter', () => {
  it.each([0, 1, 5, 15, 16, 28, 32, 95])('records each of %i initial additions', (count) => {
    const { device } = generateDevice(library(count))
    const { row, counts, events, start } = history(device)
    expect(counts).toEqual(Array.from({ length: count + 1 }, (_, i) => i))
    expect(row.slot).toBe(count)
    expect(device[start + 27]).toBe(count ? 0x34 : 0x24)
    expect(events).toEqual(count ? [count - 1, count] : [0])
    expect(UsbPdbContainer.preparePublication(device).equals(device)).toBe(true)
  })

  it('reuses the first eligible slot when an unnamed page fills', () => {
    const { device } = generateDevice(library(229))
    const { row, slots, counts, events } = history(device)
    expect(slots).toBe(96)
    expect(row.slot).toBe(1)
    expect(counts.slice(0, 4)).toEqual([228, 229, 2, 3])
    expect(events).toEqual([0, 1])
  })

  it.each(['Coder', 'Live-folder', '演出盘🎧', 'X'.repeat(127)])(
    'keeps the blank template and aligns the device label %s',
    (name) => {
      const { device, extended } = generateDevice(library(185, name))
      const { db, row, events, counts } = history(device)
      expect(events).toHaveLength(2)
      expect(db.u8(row, 24)).toBe(name === 'Coder' || name === 'Live-folder' ? 30 : 32)
      expect(readDeviceCatalog(device, extended).property[0].deviceName).toBe(name)
      if (row.end - row.offset > 40) expect(counts[0]).toBe(0)
      expect(UsbPdbContainer.preparePublication(device).equals(device)).toBe(true)
    }
  )

  it('activates an old single-slot table only on a real write', () => {
    const db = new UsbPdbContainer(generateDevice(library(0)).device)
    const catalog = library(28)
    for (const track of catalog.content) db.appendRow(0, deviceTrackRecord(track), true)
    db.patchU32(db.rows(19)[0], 4, 28)
    const old = db.toBuffer()
    const copy = Buffer.from(old)
    expect(history(old).counts).toEqual([28])
    expect(UsbPdbContainer.editTracks(old, (b) => Buffer.from(b))).toBe(old)
    expect(UsbPdbContainer.preparePublication(old, copy)).toBe(old)
    const updated = UsbPdbContainer.preparePublication(old)
    const result = history(updated)
    expect(result.counts).toEqual(history(generateDevice(catalog).device).counts)
    expect(result.events).toEqual([27, 28])
    expect(copy.equals(old)).toBe(true)
  })

  it.each([0, 28, 95, 96])('preserves the history when appending to %i tracks', (count) => {
    const device = generateDevice(library(count)).device
    const before = readDeviceCatalog(device)
    const next = structuredClone(before)
    next.content.push(...library(count + 33).content.slice(count))
    next.property[0].numberOfContents = count + 33
    const answer = patchDeviceCatalog(device, before, next)
    const expected = generateDevice(library(count + 33)).device
    const got = history(answer)
    const want = history(expected)
    expect(got.counts).toEqual(want.counts)
    expect(got.events).toEqual(want.events)
    expect(answer.subarray(got.start + 24, got.start + 4096)).toEqual(
      expected.subarray(want.start + 24, want.start + 4096)
    )
  })
})
