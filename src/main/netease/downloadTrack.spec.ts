// Run: pnpm exec vitest run src/main/netease/downloadTrack.spec.ts
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import store from '../store'
import { neteaseClient } from './client'
import { downloadTrack } from './library'
import { ensureNeteaseDirs, getNeteaseStoreDir } from './paths'

vi.mock('../libraryDb', () => ({ getLibraryDb: () => null }))
vi.mock('../recycleBinService', () => ({}))
vi.mock('./session', () => ({}))
vi.mock('./tags', () => ({}))
vi.mock('./cache', () => ({ findPreviewCacheFile: async () => null }))
vi.mock('./cdn', () => ({}))
vi.mock('./storeReplace', () => ({}))
vi.mock('./client', () => ({ neteaseClient: { songUrl: vi.fn() } }))

it('requests a fresh download when an interrupted attempt left a part file', async () => {
  const previousDir = store.databaseDir
  const dir = await mkdtemp(path.join(tmpdir(), 'frkb-interrupted-download-'))
  try {
    store.databaseDir = dir
    await ensureNeteaseDirs()
    const tempPath = path.join(getNeteaseStoreDir(), '123.lossless.part')
    await writeFile(tempPath, 'fLaC')
    vi.mocked(neteaseClient.songUrl).mockRejectedValueOnce(new Error('offline'))
    await expect(downloadTrack('123', 'lossless', { tempPath, force: true })).rejects.toThrow(
      'offline'
    )
    expect(neteaseClient.songUrl).toHaveBeenCalledWith('123', 'lossless')
  } finally {
    store.databaseDir = previousDir
    await rm(dir, { recursive: true, force: true })
  }
})
