// Run: pnpm exec vitest run src/main/ipc/filesystemLibraryProbe.spec.ts
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import fs = require('fs-extra')
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { registerFilesystemHandlers } from './filesystemHandlers'
import { MANIFEST_FILE_NAME } from '../databaseManifest'

const handlers = vi.hoisted(
  () => new Map<string, (event: unknown, dir: string, kind?: 'directory') => Promise<unknown>>()
)
vi.mock('electron', () => ({
  ipcMain: {
    handle: (
      channel: string,
      fn: (event: unknown, dir: string, kind?: 'directory') => Promise<unknown>
    ) => handlers.set(channel, fn),
    on: vi.fn()
  }
}))
vi.mock('../layoutConfig', () => ({}))
vi.mock('../fingerprintStore', () => ({}))
vi.mock('../log', () => ({ log: {} }))

let root: string
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'frkb-library-probe-'))
  registerFilesystemHandlers()
})
afterEach(() => rm(root, { recursive: true, force: true }))

it('distinguishes an absent target from a file occupying its path', async () => {
  const target = path.join(root, 'target')
  const probe = handlers.get('probe-database-dir')!
  expect(await probe(null, target)).toEqual({ hasManifest: false, isLegacy: false, isEmpty: true })
  await writeFile(target, 'existing file')
  await expect(probe(null, target)).rejects.toMatchObject({ code: 'ENOTDIR' })
})

it('only accepts directories when checking an export destination', async () => {
  const file = path.join(root, 'file.txt')
  await writeFile(file, 'existing')
  const exists = handlers.get('check-path-exists')!
  expect(await exists(null, file)).toBe(true)
  expect(await exists(null, file, 'directory')).toBe(false)
  expect(await exists(null, root, 'directory')).toBe(true)
  expect(await exists(null, path.join(root, 'missing'), 'directory')).toBe(false)
})

it('detects the enclosing library beyond thirty nested folders', async () => {
  await writeFile(path.join(root, MANIFEST_FILE_NAME), '{}')
  const child = path.join(root, ...Array<string>(32).fill('d'))
  await mkdir(child, { recursive: true })
  expect(await handlers.get('find-db-root-upwards')!(null, child)).toBe(root)
})

it('rejects a directory occupying the library manifest path', async () => {
  await mkdir(path.join(root, MANIFEST_FILE_NAME))
  const probe = handlers.get('probe-database-dir')!
  await expect(probe(null, root)).rejects.toThrow(MANIFEST_FILE_NAME)
  await expect(handlers.get('find-db-root-upwards')!(null, root)).rejects.toThrow(
    MANIFEST_FILE_NAME
  )
})

it('propagates a permission error while listing a selected directory', async () => {
  const read = vi
    .spyOn(fs, 'readdir')
    .mockRejectedValueOnce(Object.assign(new Error('access denied'), { code: 'EACCES' }))
  try {
    await expect(handlers.get('probe-database-dir')!(null, root)).rejects.toMatchObject({
      code: 'EACCES'
    })
  } finally {
    read.mockRestore()
  }
})
