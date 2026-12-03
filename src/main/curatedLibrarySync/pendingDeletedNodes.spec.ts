// Run: pnpm exec vitest run src/main/curatedLibrarySync/pendingDeletedNodes.spec.ts
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeLibraryNode } from '../libraryTreeDb'
import { getNodeAbsPath } from './paths'
import { removeLocalPendingCuratedNodeShell } from './pendingDeletedNodes'

vi.mock('../libraryTreeDb', () => ({ removeLibraryNode: vi.fn() }))
vi.mock('../store', () => ({ default: { settingConfig: { audioExt: ['.mp3'] } } }))
vi.mock('../librarySettingsDb', () => ({ readCuratedLibrarySyncPendingDeletedNodeIds: () => [] }))
vi.mock('./paths', async (original) => ({
  ...(await original<typeof import('./paths')>()),
  getNodeAbsPath: vi.fn()
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
let root: string
let dir: string
let nested: string
const clean = () => removeLocalPendingCuratedNodeShell('list', root)
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-pending-shell-'))
  dir = path.join(root, 'set')
  nested = path.join(dir, 'nested')
  await fs.mkdir(nested, { recursive: true })
  await fs.writeFile(path.join(dir, 'cover.jpg'), 'cover')
  vi.mocked(getNodeAbsPath).mockReturnValue(dir)
  vi.mocked(removeLibraryNode).mockClear()
})
afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(root, { force: true, recursive: true })
})

it('keeps nested audio and its node even when that format is hidden from scans', async () => {
  const song = path.join(nested, 'song.FLAC')
  await fs.writeFile(song, 'audio')
  await clean()
  expect(await fs.readFile(song, 'utf8')).toBe('audio')
  expect(await fs.readFile(path.join(dir, 'cover.jpg'), 'utf8')).toBe('cover')
  expect(removeLibraryNode).not.toHaveBeenCalled()
})

it('keeps files on a directory read error, then removes a cover-only shell on retry', async () => {
  vi.spyOn(fs, 'readdir').mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'EBUSY' }))
  await expect(clean()).rejects.toMatchObject({ code: 'EBUSY' })
  expect(removeLibraryNode).not.toHaveBeenCalled()
  expect(await fs.readFile(path.join(dir, 'cover.jpg'), 'utf8')).toBe('cover')
  await clean()
  await expect(fs.stat(dir)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(removeLibraryNode).toHaveBeenCalledWith('list')
})

it('keeps a track arriving between the scan and directory removal', async () => {
  const song = path.join(nested, 'late.wav')
  const rmdir = fs.rmdir.bind(fs)
  vi.spyOn(fs, 'rmdir').mockImplementationOnce(async (target) => {
    await fs.writeFile(song, 'new audio')
    await rmdir(target)
  })
  await expect(clean()).rejects.toThrow()
  expect(await fs.readFile(song, 'utf8')).toBe('new audio')
  expect(removeLibraryNode).not.toHaveBeenCalled()
})

it('leaves the curated root alone and forgets a genuinely absent child', async () => {
  vi.mocked(getNodeAbsPath).mockReturnValue(root)
  await clean()
  expect(removeLibraryNode).not.toHaveBeenCalled()
  vi.mocked(getNodeAbsPath).mockReturnValue(path.join(root, 'missing'))
  await clean()
  expect(removeLibraryNode).toHaveBeenCalledWith('list')
})

it.each(['', 'nested'])('keeps a new playlist inside the pending path (%s)', async (child) => {
  const markerPath = path.join(dir, child, '.frkb.uuid')
  await fs.writeFile(markerPath, 'replacement')
  await clean()
  expect(await fs.readFile(markerPath, 'utf8')).toBe('replacement')
  expect(removeLibraryNode).not.toHaveBeenCalled()
})
