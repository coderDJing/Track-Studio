// Run: pnpm exec vitest run src/main/setLibrarySync/downloadCache.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { downloadResumableFile } from '../services/resumableHttpDownload'
import {
  clearSetDownloads,
  getSetDownloadDirectory,
  prepareSetDownload,
  writeMergedSetAnalysis
} from './downloadCache'

const user = 'first/user'
const data = Buffer.from('a complete asset from the test server')
const asset = { sha256: createHash('sha256').update(data).digest('hex'), size: data.length }
const signal = new AbortController().signal
let library: string
let root: string
let scan: string
let downloads: string
const prepare = (scanDirectory = scan, key = user) =>
  prepareSetDownload(asset, scanDirectory, key, signal)

beforeEach(async () => {
  library = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-set-downloads-'))
  root = path.join(library, '.set-sync-cache')
  await fs.mkdir(root)
  scan = await fs.mkdtemp(path.join(root, 'scan-'))
  downloads = getSetDownloadDirectory(scan, user)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(library, { recursive: true, force: true })
})

it('keeps a partial download through scan replacement, resumes it and reuses verified bytes', async () => {
  await clearSetDownloads(scan, user)
  expect(await fs.readdir(root)).toEqual([path.basename(scan)])
  const { target } = await prepare()
  expect(target).toBe(
    path.join(root, 'downloads-v1', createHash('sha256').update(user).digest('hex'), asset.sha256)
  )
  await fs.writeFile(target, data.subarray(0, 8))
  await fs.rmdir(scan)
  const next = await fs.mkdtemp(path.join(root, 'scan-'))
  const resumed = await prepare(next)
  expect(resumed).toEqual({ target, ready: false })
  await downloadResumableFile(
    {
      url: 'https://example.invalid/set',
      destinationPath: resumed.target,
      expectedSize: asset.size,
      sha256: asset.sha256,
      maxAttempts: 1
    },
    {
      fetch: async (_url, init) => {
        expect(init?.headers?.Range).toBe('bytes=8-')
        return {
          ok: true,
          status: 206,
          headers: new Headers({ 'Content-Range': `bytes 8-${data.length - 1}/${data.length}` }),
          body: Readable.from([data.subarray(8)])
        }
      }
    }
  )
  expect(await prepare(next)).toEqual({ target, ready: true })
  expect(await fs.readFile(target)).toEqual(data)
  await clearSetDownloads(next, user)
  await expect(fs.lstat(downloads)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('removes a corrupt full download without following names outside the cache', async () => {
  const { target } = await prepare()
  await fs.writeFile(target, Buffer.alloc(asset.size))
  expect(await prepare()).toEqual({ target, ready: false })
  await expect(fs.lstat(target)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(
    prepareSetDownload({ ...asset, sha256: '../tree-journal.json' }, scan, user, signal)
  ).rejects.toThrow('SET_SYNC_UNSAFE_CACHE_PATH')
})

it('clears only current user blobs and retries occupied files on the next successful sync', async () => {
  const { target } = await prepare()
  const other = await prepare(scan, 'second')
  const occupied = path.join(downloads, 'b'.repeat(64))
  const unknown = path.join(downloads, 'track.mp3')
  const journal = path.join(root, 'tree-journal.json')
  const local = path.join(scan, asset.sha256)
  const keep = [other.target, unknown, journal, local]
  for (const file of [target, occupied, ...keep]) await fs.writeFile(file, 'keep')
  const unlink = fs.unlink
  const spy = vi.spyOn(fs, 'unlink').mockImplementation(async (file) => {
    if (file === occupied) throw Object.assign(new Error('in use'), { code: 'EBUSY' })
    await unlink(file)
  })
  await clearSetDownloads(scan, user)
  await expect(fs.lstat(target)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await fs.readFile(occupied, 'utf8')).toBe('keep')
  spy.mockRestore()
  await clearSetDownloads(scan, user)
  await expect(fs.lstat(occupied)).rejects.toMatchObject({ code: 'ENOENT' })
  for (const file of keep) expect(await fs.readFile(file, 'utf8')).toBe('keep')
})

it.each(['root', 'downloads', 'user', 'asset'])(
  'rejects junctions at the %s level',
  async (level) => {
    const outside = path.join(library, 'music')
    const target = path.join(downloads, asset.sha256)
    const junction = { root, downloads: path.dirname(downloads), user: downloads, asset: target }[
      level
    ]!
    if (junction === root) await fs.rename(root, path.join(library, 'saved-root'))
    await fs.mkdir(path.dirname(junction), { recursive: true })
    await fs.mkdir(outside)
    const protectedFile = path.join(outside, path.relative(junction, target) || 'track.wav')
    await fs.mkdir(path.dirname(protectedFile), { recursive: true })
    await fs.writeFile(protectedFile, 'original')
    await fs.symlink(outside, junction, 'junction')
    await expect(prepare()).rejects.toThrow('SET_SYNC_UNSAFE_CACHE_PATH')
    await clearSetDownloads(scan, user)
    expect(await fs.readFile(protectedFile, 'utf8')).toBe('original')
    expect((await fs.lstat(junction)).isSymbolicLink()).toBe(true)
  }
)

it('never appends to or removes a hard link to an original, including merged analysis', async () => {
  const original = path.join(library, 'audio.wav')
  const { target } = await prepare()
  await fs.writeFile(original, 'short')
  await fs.link(original, target)
  const merged = path.join(scan, asset.sha256)
  await fs.link(original, merged)
  await expect(prepare()).rejects.toThrow('SET_SYNC_UNSAFE_CACHE_PATH')
  await expect(writeMergedSetAnalysis(scan, asset.sha256, data)).rejects.toThrow(
    'SET_SYNC_UNSAFE_CACHE_PATH'
  )
  await clearSetDownloads(scan, user)
  for (const file of [original, target, merged])
    expect(await fs.readFile(file, 'utf8')).toBe('short')
})
