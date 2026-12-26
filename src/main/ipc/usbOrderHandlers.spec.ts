// pnpm exec vitest run src/main/ipc/usbOrderHandlers.spec.ts
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { type UsbOrderSource, usbOrderKeys, type UsbOrderPrefs } from '../../shared/usbOrder'
import { probeUsbAudio, usbOrderState } from './usbOrderHandlers'
import { publishUsbText } from '../libraryCacheDb/usbCheckedFile'

const disk = vi.hoisted(() => ({
  id: 'test',
  partial: false,
  tracks: [] as { trackId: number; filePath: string }[]
}))
vi.mock('electron', () => ({ ipcMain: {} }))
vi.mock('./setAutoOrderHandlers', () => ({}))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../services/libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: vi.fn() }))
vi.mock('../services/pioneerDeviceLibrary/deviceDetection', () => ({
  isPioneerUsbWriteRoot: () => true
}))
vi.mock('../services/pioneerDeviceLibrary/usbIdentity', () => ({
  readPioneerUsbUuid: () => disk.id
}))
vi.mock('../services/pioneerDeviceLibrary/tree', () => ({
  loadPioneerPlaylistTracksByDrivePath: () => ({
    trackTotal: disk.tracks.length,
    tracks: disk.tracks,
    partial: disk.partial
  })
}))
vi.mock('../services/pioneerDeviceLibrary/usbWrite', () => {
  const run = (_root: string, task: () => Promise<unknown>) => task()
  return { withPioneerUsbRead: run, withPioneerUsbExclusive: run }
})
let root: string
let source: UsbOrderSource
let order: string[]
let prefs: UsbOrderPrefs
let file: string
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ts-usb-ipc-'))
  source = { usbUuid: 'test', playlistId: 27, rootPath: root, libraryType: 'deviceLibrary' }
  disk.id = 'test'
  disk.partial = false
  disk.tracks = [1, 2, 1].map((trackId) => ({
    trackId,
    filePath: path.join(root, 'Contents', trackId + '.wav')
  }))
  order = usbOrderKeys(root, disk.tracks)
  prefs = {
    mode: 'wave',
    priority: 'harmonic',
    harmonyMode: 'fuzzy',
    blocks: [{ id: 'start', itemIds: order.slice(0, 2) }],
    openerKey: order[0]
  }
  file = path.join(root, '.frkb/order/deviceLibrary-27.json')
})
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})
it('checks the saved sequence, preserves a concurrent mobile edit and rejects partial or swapped media', async () => {
  const before = await usbOrderState(source, order)
  expect(before).toEqual({ revision: null, prefs: null })
  const state = await usbOrderState(source, order, { ...before, prefs })
  expect((await usbOrderState(source, order)).prefs).toEqual(prefs)
  const external = JSON.stringify({
    ...JSON.parse(await fs.readFile(file, 'utf8')),
    prefs: { ...prefs, mode: 'peak' }
  })
  await fs.writeFile(file, external)
  await expect(usbOrderState(source, order, state)).rejects.toThrow('settings changed')
  expect(await fs.readFile(file, 'utf8')).toBe(external)
  const changed = await usbOrderState(source, order)
  disk.partial = true
  await expect(usbOrderState(source, order, changed)).rejects.toThrow('playlist changed')
  disk.partial = false
  disk.tracks[0].filePath = path.join(root, 'different.wav')
  await expect(usbOrderState(source, order, changed)).rejects.toThrow('playlist changed')
  disk.id = 'another'
  await expect(usbOrderState(source, order)).rejects.toThrow('unavailable')
  expect(await fs.readFile(file, 'utf8')).toBe(external)
})
it('does not publish over a change between staging and rename', async () => {
  const target = path.join(root, 'manifest.json')
  await fs.writeFile(target, 'old')
  await expect(
    publishUsbText(target, 'old', 'next', () => fs.writeFile(target, 'new'))
  ).rejects.toThrow('changed')
  expect(await fs.readFile(target, 'utf8')).toBe('new')
  expect(await fs.readdir(root)).toEqual(['manifest.json'])
})
it('samples bounded bytes without changing files and refuses a symlink or changed volume', async () => {
  const audio = path.join(root, 'sample.wav')
  await fs.writeFile(audio, Buffer.alloc(1024 * 1024, 7))
  const before = await fs.stat(audio)
  expect((await probeUsbAudio(source, audio, 3)).bytesRead).toBe(256 * 1024)
  expect((await fs.stat(audio)).mtimeMs).toBe(before.mtimeMs)
  expect(await fs.readdir(root)).toEqual(['sample.wav'])
  await expect(probeUsbAudio(source, path.join(root, '..', 'outside.wav'), 0)).rejects.toThrow()
  if (process.platform !== 'win32') {
    await fs.symlink(audio, path.join(root, 'link.wav'))
    await expect(probeUsbAudio(source, path.join(root, 'link.wav'), 0)).rejects.toThrow()
  }
  disk.id = 'another'
  await expect(probeUsbAudio(source, audio, 4)).rejects.toThrow('unavailable')
})
