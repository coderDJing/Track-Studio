import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createDjSourceRecycleGuard } from './djSourceRecycleGuard'
import { readAudioFileVersion } from './audioCopyIdentity'
import { moveFileWithoutOverwrite } from './moveFileWithoutOverwrite'

const state = vi.hoisted(() => ({ store: { databaseDir: '/library' }, db: {} }))
vi.mock('../store', () => ({ default: state.store }))
vi.mock('../libraryDb', () => ({ getLibraryDb: () => state.db }))

let directory: string
let source: string
let stored: string
let target: string
beforeEach(async () => {
  state.store.databaseDir = '/library'
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-dj-recycle-'))
  source = path.join(directory, 'source.wav')
  stored = path.join(directory, 'stored.wav')
  target = path.join(directory, 'trash.wav')
  await fs.writeFile(source, 'audio')
  await fs.copyFile(source, stored)
})
afterEach(() => fs.rm(directory, { recursive: true, force: true }))

async function guard() {
  const original = (await readAudioFileVersion(source))!
  const copy = (await readAudioFileVersion(stored))!
  return createDjSourceRecycleGuard({
    libraryDir: '/library',
    files: [
      {
        filePath: source,
        version: original.version,
        destinations: [{ filePath: stored, version: copy.version }]
      }
    ]
  })
}

it('keeps a replacement at the same path when the queued move eventually starts', async () => {
  const verify = await guard()
  await fs.rename(source, source + '.old')
  await fs.writeFile(source, 'replacement audio')
  await expect(verify(source)).rejects.toThrow('DJ_RECYCLE_SOURCE_CHANGED')
  expect(await fs.readFile(source, 'utf8')).toBe('replacement audio')
})

it('keeps the source and cleans the staged recycle copy if the destination disappears before unlink', async () => {
  const verify = await guard()
  const { stat, beforeUnlink } = await verify(source)
  await expect(
    moveFileWithoutOverwrite(source, target, stat, async () => {
      await fs.rm(stored)
      await beforeUnlink()
    })
  ).rejects.toThrow('DJ_RECYCLE_DESTINATION_CHANGED')
  expect(await fs.readFile(source, 'utf8')).toBe('audio')
  await expect(fs.access(target)).rejects.toThrow()
})

it('rechecks the current library and allows a valid, confirmed move', async () => {
  const verify = await guard()
  state.store.databaseDir = '/another-library'
  await expect(verify(source)).rejects.toThrow('DJ_RECYCLE_CONTEXT_CHANGED')
  state.store.databaseDir = '/library'
  const { stat, beforeUnlink } = await verify(source)
  await moveFileWithoutOverwrite(source, target, stat, beforeUnlink)
  expect(await fs.readFile(target, 'utf8')).toBe('audio')
  await expect(fs.access(source)).rejects.toThrow()
})
