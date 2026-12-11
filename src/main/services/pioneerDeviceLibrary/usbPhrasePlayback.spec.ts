import { afterEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readUsbPlaybackPhrase, usbPhraseEntries } from './usbPhrasePlayback'
import { writeUsbPhrase, type UsbPhraseDocument } from './usbAnlzPhrase'

vi.mock('../../log', () => ({ log: { error: vi.fn() } }))

const doc: UsbPhraseDocument = {
  mood: 'high',
  endBeat: 9,
  masked: true,
  version: 1,
  bank: 0,
  rows: [
    [1, 1, 2, 0, 1, 0, 0, 0, 0, 0, 256, 3],
    [2, 5, 5, 256, 0, 0, 0, 0, 0, 0, 1, 8]
  ]
}

let dir: string | undefined
afterEach(async () => {
  if (dir) await fs.rm(dir, { recursive: true, force: true })
})

it('loads an original masked EXT by its DAT path, with the original name and timed Fill', async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-phrase-'))
  const dat = path.join(dir, 'ANLZ0000.DAT'),
    ext = path.join(dir, 'ANLZ0000.EXT')
  const grid = Array.from({ length: 8 }, (_, i) => ({
    timeMs: i < 4 ? i * 500 : 2000 + (i - 4) * 400,
    bpm: i < 4 ? 120 : 150
  }))
  expect(await readUsbPlaybackPhrase(dat, grid)).toBeUndefined()
  const header = Buffer.alloc(12)
  header.write('PMAI')
  header.writeUInt32BE(12, 4)
  header.writeUInt32BE(12, 8)
  const bytes = writeUsbPhrase(header, doc)
  await fs.writeFile(ext, bytes)
  expect(await readUsbPlaybackPhrase(dat, grid)).toMatchObject({
    source: 'rekordbox',
    sections: [
      { kind: 'up', variant: 3, startSec: 0, endSec: 2, fillStartSec: null },
      { kind: 'chorus', variant: 2, startSec: 2, endSec: 3.6, fillStartSec: 3.2 }
    ]
  })
  expect(await fs.readFile(ext)).toEqual(bytes)
})

it('retains the mood-specific device variant for each verse', () => {
  const rows = [2, 3, 4, 5, 6, 7].map((code, i) => [
    i + 1,
    4 * i + 1,
    code,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0
  ])
  expect(
    usbPhraseEntries({ ...doc, rows, mood: 'mid', endBeat: 25 }).map((r) => r.variant)
  ).toEqual([1, 2, 3, 4, 5, 6])
  expect(
    usbPhraseEntries({ ...doc, rows, mood: 'low', endBeat: 25 }).map((r) => r.variant)
  ).toEqual([1, 1, 1, 2, 2, 2])
})
