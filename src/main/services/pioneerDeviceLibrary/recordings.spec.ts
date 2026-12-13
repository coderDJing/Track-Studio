import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { copyUsbRecording, listUsbRecordings } from './recordings'

let root: string
let library: string
let dir: string
const verify = async () => {}
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'usb-recordings-'))
  library = path.join(root, 'local')
  dir = path.join(root, 'PIONEER REC')
})
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

it('lists only visible WAV files in the recording directory in descending numeric order', async () => {
  await fs.writeFile(path.join(root, 'track.wav'), 'track')
  expect(await listUsbRecordings(root)).toEqual([])
  await fs.mkdir(dir)
  for (const name of ['REC2.wav', 'REC10.WAV', '._REC2.wav', 'track.mp3'])
    await fs.writeFile(path.join(dir, name), 'data')
  await fs.mkdir(path.join(dir, 'folder.wav'))
  expect((await listUsbRecordings(root)).map((row) => row.name)).toEqual(['REC10.WAV', 'REC2.wav'])
})

it('copies without replacing a local recording or changing the original', async () => {
  await fs.mkdir(dir)
  await fs.writeFile(path.join(dir, 'REC001.WAV'), 'new')
  await fs.mkdir(library)
  await fs.writeFile(path.join(library, 'REC001.wav'), 'old')
  const [row] = await listUsbRecordings(root)
  const name = await copyUsbRecording(root, row, library, verify)
  expect(name).toBe('REC001 (2).wav')
  expect(await fs.readFile(path.join(library, name), 'utf8')).toBe('new')
  expect(await fs.readFile(path.join(library, 'REC001.wav'), 'utf8')).toBe('old')
  expect(await fs.readFile(row.filePath, 'utf8')).toBe('new')
})

it('rejects traversal and stale files and removes a copy if drive verification fails', async () => {
  await fs.mkdir(dir)
  await fs.writeFile(path.join(dir, 'REC001.WAV'), 'audio')
  const [row] = await listUsbRecordings(root)
  await expect(
    copyUsbRecording(root, { ...row, name: '../other.wav' }, library, verify)
  ).rejects.toThrow('Invalid')
  await expect(
    copyUsbRecording(root, row, library, async () => {
      throw new Error('removed')
    })
  ).rejects.toThrow('removed')
  expect(await fs.readdir(library)).toEqual([])
  await fs.appendFile(row.filePath, 'more')
  await expect(copyUsbRecording(root, row, library, verify)).rejects.toThrow('changed')
  expect(await fs.readdir(library)).toEqual([])
})
