import { expect, it, afterEach } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { editUsbGrid, UsbTapTempo } from '../../../shared/pioneerUsbGrid'
import { decodeUsbGrid, planUsbGridFamily } from './usbGridWrite'
import { testUsbGridFiles } from './usbSyncFixtures'
import { parseUsbAnlz } from './usbAnlzContainer'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true })
})
it('sets a downbeat and preserves all earlier tuples during local BPM and density edits', () => {
  const grid = decodeUsbGrid(testUsbGridFiles())
  const start = { positionMs: 2080, rangeMs: 2080 }
  const local = editUsbGrid(grid, { ...start, type: 'range' })
  expect(local.marker).toBe(0)
  for (const type of ['bpm', 'double', 'half', 'align', 'spacing', 'shift'] as const) {
    const next = editUsbGrid(local, { type, bpm: 100, deltaMs: 2, ...start })
    expect(next.entries.slice(0, 4)).toEqual(grid.entries.slice(0, 4))
    if (type === 'bpm') expect(next.entries[5].timeMs).toBe(2680)
  }
  const aligned = editUsbGrid(grid, { positionMs: 1598, type: 'align' })
  expect(aligned.entries[3]).toMatchObject({ beatNumber: 1, timeMs: 1598 })
  expect(() => editUsbGrid(grid, { ...start, type: 'shift', deltaMs: -500 })).toThrow()
})
it('uses nearest-even intervals and restores a marked beat after tempo changes', () => {
  const grid = decodeUsbGrid(testUsbGridFiles())
  const next = editUsbGrid(grid, { type: 'bpm', bpm: 192, positionMs: 0 })
  expect(next.entries[next.marker - 1].timeMs).toBe(1600)
  expect(next.entries[next.marker].timeMs).toBe(1912)
  expect(() => editUsbGrid(grid, { type: 'bpm', bpm: 500, positionMs: 0 })).toThrow()
  expect(() => editUsbGrid(grid, { type: 'bpm', bpm: NaN, positionMs: 0 })).toThrow()
})
it('computes cumulative tap tempo and resets on a missed beat', () => {
  const taps = new UsbTapTempo()
  expect([0, 500, 1000, 3000, 3600].map((ms) => taps.tap(ms))).toEqual([null, 120, 120, null, 100])
})
it('round-trips PQTZ and PQT2 together and refuses an obsolete preview', async () => {
  const buffers = testUsbGridFiles(),
    source = decodeUsbGrid(buffers)
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'usb-test-grid-'))
  dirs.push(dir)
  const names = ['DAT', 'EXT'].map((ext) => path.join(dir, 'ANLZ0000.' + ext))
  await Promise.all(names.map((name, i) => fs.writeFile(name, buffers[i])))
  const plan = { revision: source.revision, commands: [{ type: 'double' as const, positionMs: 0 }] }
  const { result, bpm100 } = await planUsbGridFamily(names, plan)
  expect(bpm100).toBe(24000)
  expect(decodeUsbGrid([...result.values()]).marker).toBe(7)
  expect(parseUsbAnlz(result.get(names[1])!).sections[0].bytes.length).toBe(56)
  await fs.writeFile(names[0], result.get(names[0])!)
  await expect(planUsbGridFamily(names, plan)).rejects.toThrow('变化')
})
