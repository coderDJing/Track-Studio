// pnpm exec vitest run src/main/services/pioneerDeviceLibrary/usbNativeInterop.spec.ts
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { UsbPdbContainer } from './usbPdbContainer'
import { readPioneerPlaylistTracks, validatePioneerExport } from 'rust_package'

// Same generated membership fixture as Track Go's usb_duplicate_members_native/abb.pdb.
const sample = () => readFileSync(join(process.cwd(), 'rust_package/__test__/fixtures/usb-abb.bin'))
function read(bytes: Buffer) {
  const tmp = mkdtempSync(join(tmpdir(), 'track-usb-'))
  try {
    const file = join(tmp, 'export.pdb')
    writeFileSync(file, bytes)
    return readPioneerPlaylistTracks(file, 2)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
it.each(['三号演示曲目ABCDE', '七号演示曲目ABCDE', '心动演示曲目一二三四五'])(
  'decodes %s exactly like the writer',
  (title) => {
    const bytes = sample(),
      db = new UsbPdbContainer(bytes),
      row = db.rows(0)[0],
      offset = db.u16(row, 128)
    const len = db.rawStringBytes(row, offset).length,
      at = row.offset + offset
    expect(4 + Buffer.byteLength(title, 'utf16le')).toBe(len)
    bytes[at] = 0x90
    bytes.writeUInt16LE(len, at + 1)
    bytes[at + 3] = 0
    bytes.write(title, at + 4, len - 4, 'utf16le')
    validatePioneerExport(bytes)
    const result = read(bytes)
    expect(result.partial).toBe(false)
    expect(result.tracks.map((t) => t.trackId)).toEqual([2, 1, 1])
    expect(result.tracks.slice(1).map((t) => t.title)).toEqual([title, title])
    expect(new UsbPdbContainer(bytes).string(row, offset)).toBe(title)
  }
)
it('keeps a good row on the broken page and blocks publication', () => {
  const bytes = sample(),
    db = new UsbPdbContainer(bytes)
  bytes.writeUInt16LE(0xffff, db.rows(0)[0].offset + 128)
  const result = read(bytes)
  expect(result.partial).toBe(true)
  expect(result.tracks.map((t) => t.trackId)).toEqual([2])
  expect(() => validatePioneerExport(bytes)).toThrow()
})
