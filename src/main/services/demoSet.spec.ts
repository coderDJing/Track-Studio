// pnpm exec vitest run src/main/services/demoSet.spec.ts
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { seedDemoSet } from './demoSet'

const insert = vi.hoisted(() => vi.fn(() => true))
const append = vi.hoisted(() => vi.fn((_id: string, items: unknown[]) => items))
vi.mock('../libraryTreeDb', () => ({
  findLibraryNodeByPath: (file: string) =>
    path.basename(file) === 'SetLibrary' ? { uuid: 'root' } : null,
  insertLibraryNode: insert
}))
vi.mock('../setListDb', () => ({ appendSetItems: append }))
vi.mock('../libraryDb', () => ({
  getLibraryDb: () => ({
    prepare: () => ({ get: () => null }),
    transaction: (run: () => void) => run
  })
}))
it('references only seeded tracks and never repopulates the demo', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-demo-'))
  try {
    fs.mkdirSync(path.join(root, 'library', 'SetLibrary'), { recursive: true })
    const sources = ['a', 'b', 'c'].map((id) => ({
      filePath: path.join(root, id),
      originPlaylistUuid: 'playlist-' + id
    }))
    for (const row of sources) fs.writeFileSync(row.filePath, '')
    seedDemoSet(root, [])
    expect(insert).not.toHaveBeenCalled()
    seedDemoSet(root, sources)
    seedDemoSet(root, sources)
    expect(append).toHaveBeenCalledOnce()
    expect(append).toHaveBeenCalledWith('setLibraryDemo1', sources)
    expect(fs.readdirSync(path.join(root, 'library', 'SetLibrary', 'House · Demo SET'))).toEqual([])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
