import { describe, expect, it } from 'vitest'
import { readDeviceCatalog } from './usbDeviceCatalog'
import { generateDevice } from './usbDeviceGeneration'
import { emptyUsbCatalog } from './usbImportCatalog'
import { UsbPdbContainer } from './usbPdbContainer'
import { alignVerifiedUsbSort } from './usbPdbSettings'

function fixture(flags = 1, extra = 0) {
  const one = emptyUsbCatalog()
  const selected = one.sort.find((r) => r.sort_id === 12)!
  one.sort.find((r) => r.sequenceNo === 4)!.sequenceNo = selected.sequenceNo
  selected.sequenceNo = 4
  selected.isSelectedAsSubColumn = 1
  const { device, extended } = generateDevice(one)
  const db = new UsbPdbContainer(device)
  const row = db.rows(18).find((r) => db.u16(r, 2) === 12)!
  const input = Buffer.from(device)
  input.writeUInt8(flags, row.offset + 4)
  input.writeUInt16LE(extra, row.offset + 6)
  return { one, base: structuredClone(one), device, extended, input, db, row }
}

describe('DeviceSQL sort settings on paired writes', () => {
  it.each([
    [1, 0],
    [0, 1]
  ])('repairs a corroborated flag %i and tail %i', (flag, tail) => {
    const { input, one, base, row, device, extended } = fixture(flag, tail)
    const backup = Buffer.from(input)
    const result = alignVerifiedUsbSort(input, one, base)
    expect(input.equals(backup)).toBe(true)
    expect(result.readUInt32LE(16)).toBe(5)
    expect(result.readUInt32LE(row.offset + 4)).toBe(0x0402)
    expect(readDeviceCatalog(result, extended).sort).toEqual(
      readDeviceCatalog(device, extended).sort
    )
    expect(alignVerifiedUsbSort(result, one, base)).toBe(result)
  })

  it('leaves an uncorroborated or ambiguous device choice alone', () => {
    const { input, one, base, device } = fixture()
    expect(alignVerifiedUsbSort(device, one, base)).toBe(device)
    expect(alignVerifiedUsbSort(input, one, undefined)).toBe(input)
    expect(alignVerifiedUsbSort(input, undefined, base)).toBe(input)
    expect(alignVerifiedUsbSort(input, {}, base)).toBe(input)
    expect(alignVerifiedUsbSort(input, one, {})).toBe(input)
    const item = base.sort.find((r) => r.sort_id === 12)!
    item.isSelectedAsSubColumn = 0
    expect(alignVerifiedUsbSort(input, one, base)).toBe(input)
    item.isSelectedAsSubColumn = 1
    base.sort.find((r) => r.sort_id === 3)!.sequenceNo = 8
    expect(alignVerifiedUsbSort(input, one, base)).toBe(input)
    one.sort.find((r) => r.sort_id === 3)!.isSelectedAsSubColumn = 1
    expect(alignVerifiedUsbSort(input, one, structuredClone(one))).toBe(input)
  })

  it('keeps a different native selection, an unknown flag or a malformed tail unchanged', () => {
    for (const [flags, extra] of [
      [0, 0],
      [3, 0],
      [1, 1],
      [0, 2]
    ]) {
      const { input, one, base } = fixture(flags, extra)
      expect(alignVerifiedUsbSort(input, one, base)).toBe(input)
    }
  })

  it('does not guess a missing or duplicated menu position', () => {
    for (const position of [2, 9]) {
      const { input, one, db } = fixture()
      const row = db.rows(18).find((r) => db.u16(r, 2) === 3)!
      input.writeUInt8(position, row.offset + 5)
      one.sort.find((r) => r.sort_id === 3)!.sequenceNo = position
      expect(alignVerifiedUsbSort(input, one, structuredClone(one))).toBe(input)
    }
  })

  it('closes a known companion without changing its sequence number, tables or source', () => {
    const { extended, device } = fixture()
    for (const state of [1, 4]) {
      const input = Buffer.from(extended)
      input.writeUInt32LE(state, 16)
      const output = UsbPdbContainer.closeCompanion(input)
      expect(input.readUInt32LE(16)).toBe(state)
      expect(output.equals(extended)).toBe(true)
      expect(UsbPdbContainer.closeCompanion(output)).toBe(output)
      const main = Buffer.from(device)
      main.writeUInt32LE(state, 16)
      expect(UsbPdbContainer.closeCompanion(main)).toBe(main)
    }
  })
})
