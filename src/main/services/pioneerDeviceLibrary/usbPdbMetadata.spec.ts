import { expect, it } from 'vitest'
import { readDeviceCatalog } from './usbDeviceCatalog'
import { generateDevice } from './usbDeviceGeneration'
import { initialUsbMerge } from './usbInitialMerge'
import { pdbExportMetadata, pdbFixture } from './usbPdbFixtures'
import { UsbPdbContainer } from './usbPdbContainer'

function withMetadata(row: Buffer) {
  return pdbFixture([
    { type: 0, rows: [] },
    { type: 7, rows: [] },
    { type: 8, rows: [] },
    { type: 19, rows: [row] }
  ])
}

it.each(['', 'Coder', '演出盘🎵', 'X'.repeat(127)])(
  'preserves the DeviceSQL device name %j through an initial merge and rebuild',
  (name) => {
    const device = readDeviceCatalog(withMetadata(pdbExportMetadata(0, name)))
    expect(device.property[0].deviceName).toBe(name)
    const one = readDeviceCatalog(withMetadata(pdbExportMetadata(0)))
    const { catalog } = initialUsbMerge(device, one)
    expect(catalog.property[0].deviceName).toBe(name)
    const { device: bytes, extended } = generateDevice(catalog)
    expect(readDeviceCatalog(bytes, extended).property[0].deviceName).toBe(name)
    const db = new UsbPdbContainer(bytes)
    const header = db.rows(19)[0]
    expect(db.string(header, db.u8(header, 24))).toBe(name)
  }
)

it('keeps the OneLibrary name when the Device Library has no name', () => {
  const device = readDeviceCatalog(withMetadata(pdbExportMetadata(0)))
  const one = structuredClone(device)
  one.property[0].deviceName = 'Coder'
  expect(initialUsbMerge(device, one).catalog.property[0].deviceName).toBe('Coder')
})

it.each([
  [0, 0],
  [8, 1],
  [13, 0],
  [23, 24],
  [24, 31],
  [26, 50],
  [30, 0x42],
  [30, 0xff],
  [32, 0]
])('rejects malformed metadata with byte %i set to %i', (offset, value) => {
  const row = pdbExportMetadata(0, 'Coder')
  row[offset] = value
  expect(() => readDeviceCatalog(withMetadata(row))).toThrow(/USB DeviceSQL database/)
})
