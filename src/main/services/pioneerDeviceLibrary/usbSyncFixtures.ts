import { pdbTrack, pdbFixture, pdbEntry, pdbExportMetadata, pdbPlaylist } from './usbPdbFixtures'
import { readDeviceCatalog } from './usbDeviceCatalog'
import { buildDocument } from './usbAnlzContainer'

export function testUsbCatalog(members = [1, 2, 1]) {
  const device = pdbFixture([
    { type: 0, rows: [pdbTrack(1), pdbTrack(2)] },
    { type: 7, rows: [pdbPlaylist(1, 'Set')] },
    { type: 8, rows: members.map((id, i) => pdbEntry(1, id, i + 1)) },
    { type: 19, rows: [pdbExportMetadata(2)] }
  ])
  return readDeviceCatalog(device)
}

export function testUsbGridFiles() {
  const header = Buffer.alloc(12)
  header.write('PMAI')
  header.writeUInt32BE(12, 4)
  const tag = (name: string, size: number, len: number) => {
    const bytes = Buffer.alloc(size + len)
    bytes.write(name)
    bytes.writeUInt32BE(size, 4)
    bytes.writeUInt32BE(bytes.length, 8)
    return { kind: name, bytes }
  }
  const primary = tag('PQTZ', 24, 80),
    cache = tag('PQT2', 56, 20),
    detail = tag('PWV3', 24, 750)
  primary.bytes.writeUInt32BE(0x80000, 16)
  primary.bytes.writeUInt32BE(10, 20)
  for (let i = 0; i < 10; i++) {
    primary.bytes.writeUInt16BE((i % 4) + 1, 24 + i * 8)
    primary.bytes.writeUInt16BE(12000, 26 + i * 8)
    primary.bytes.writeUInt32BE(i * 500 + 100, 28 + i * 8)
  }
  cache.bytes.writeUInt32BE(0x01000002, 16)
  cache.bytes.writeUInt32BE(10, 40)
  cache.bytes.writeUInt32BE(4, 48)
  detail.bytes.writeUInt32BE(1, 12)
  detail.bytes.writeUInt32BE(750, 16)
  detail.bytes.writeUInt32BE(150 << 16, 20)
  return [
    buildDocument({ header: Buffer.from(header), sections: [primary] }),
    buildDocument({ header: Buffer.from(header), sections: [cache, detail] })
  ]
}
