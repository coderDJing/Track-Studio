import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

const mocks = vi.hoisted(() => ({
  items: new Map<string, { id: string; filePath: string }>(),
  db: {},
  store: { databaseDir: '/test-library' },
  move: vi.fn()
}))
vi.mock('../libraryDb', () => ({ getLibraryDb: () => mocks.db }))
vi.mock('../store', () => ({ default: mocks.store }))
vi.mock('./setCustody', () => ({
  resolveSetItemAbsPath: (file: string) => path.resolve(mocks.store.databaseDir, file)
}))
vi.mock('./libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: vi.fn() }))
vi.mock('../recycleBinService', () => ({ moveFileToRecycleBin: mocks.move }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../setListDb', () => ({
  findSetItemsByFilePath: (file: string) =>
    [...mocks.items.values()].filter(
      (item) => path.resolve(mocks.store.databaseDir, item.filePath) === file
    ),
  listSetItemsByIds: (ids: string[]) => ids.flatMap((id) => mocks.items.get(id) ?? []),
  removeSetItemsByIds: (ids: string[]) => ids.filter((id) => mocks.items.delete(id)).length
}))

import { recycleSetSources } from './setSourceRecycle'

let directory: string
let filePath: string
beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-set-recycle-'))
  mocks.store.databaseDir = directory
  filePath = path.join(directory, 'source.wav')
  await fs.writeFile(filePath, 'original')
  mocks.items.clear()
  mocks.move.mockReset()
})
afterEach(() => fs.rm(directory, { recursive: true, force: true }))

it('keeps the file referenced by an unselected SET item and removes only selected rows', async () => {
  mocks.items.set('selected', { id: 'selected', filePath: 'source.wav' })
  mocks.items.set('other', { id: 'other', filePath })
  const result = await recycleSetSources({ items: [{ itemId: 'selected', filePath }] })
  expect(result).toMatchObject({
    removedSetItemIds: ['selected'],
    removedPaths: [],
    recycledCount: 0,
    retained: 1,
    failed: 0
  })
  expect(mocks.move).not.toHaveBeenCalled()
  expect(mocks.items.has('other')).toBe(true)
  expect(await fs.readFile(filePath, 'utf8')).toBe('original')
})

it('does not recycle a changed mapping or drop an item that disappeared before execution', async () => {
  mocks.items.set('changed', { id: 'changed', filePath: 'another.wav' })
  const result = await recycleSetSources({
    items: [
      { itemId: 'changed', filePath },
      { itemId: 'missing', filePath }
    ]
  })
  expect(result).toMatchObject({ total: 2, success: 0, failed: 2, removedSetItemIds: [] })
  expect(mocks.items.get('changed')?.filePath).toBe('another.wav')
  expect(mocks.move).not.toHaveBeenCalled()
})

it('rechecks SET mappings immediately before unlinking after a queued move', async () => {
  mocks.items.set('selected', { id: 'selected', filePath })
  mocks.move.mockImplementationOnce(async (_file, options) => {
    const verification = await options.verifySource()
    mocks.items.set('other', { id: 'other', filePath })
    await verification.beforeUnlink()
    throw new Error('should have blocked moving the file')
  })
  const result = await recycleSetSources({ items: [{ itemId: 'selected', filePath }] })
  expect(result).toMatchObject({ failed: 1, removedSetItemIds: [], removedPaths: [] })
  expect(mocks.items.has('selected')).toBe(true)
  expect(mocks.items.has('other')).toBe(true)
})
