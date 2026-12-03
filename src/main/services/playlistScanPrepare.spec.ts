import fs from 'node:fs/promises'
import fsExtra from 'fs-extra'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { collectPlaylistAudioFiles } from './playlistAudioFiles'
import { listPlaylistAudioFilesWithStat, resolvePlaylistCacheRoot } from './playlistScanPrepare'

let root: string
const extensions = ['.mp3', '.wav']

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-playlist-enumeration-'))
})

afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(root, { recursive: true, force: true })
})

it('reports a failed directory read and preserves the error for strict callers', async () => {
  const denied = Object.assign(new Error('Directory denied'), { code: 'EACCES' })
  vi.spyOn(fsExtra, 'readdir').mockRejectedValueOnce(denied).mockRejectedValueOnce(denied)
  const onSkippedDirectory = vi.fn()

  await expect(
    collectPlaylistAudioFiles(root, extensions, { onSkippedDirectory })
  ).resolves.toEqual([])
  expect(onSkippedDirectory).toHaveBeenCalledTimes(1)
  await expect(collectPlaylistAudioFiles(root, extensions, { failOnReadError: true })).rejects.toBe(
    denied
  )
})

it('bounds deeply nested directory traversal and reports skipped branches', async () => {
  const nested = path.join(root, ...Array.from({ length: 64 }, () => 'a'))
  await fs.mkdir(nested, { recursive: true })
  await fs.writeFile(path.join(nested, 'deep.mp3'), 'deep')
  const first = path.join(root, 'first.mp3')
  await fs.writeFile(first, 'shallow')
  const onSkippedDirectory = vi.fn()

  await expect(
    collectPlaylistAudioFiles(root, extensions, { onSkippedDirectory })
  ).resolves.toEqual([first])
  expect(onSkippedDirectory).toHaveBeenCalledTimes(1)
  await expect(listPlaylistAudioFilesWithStat(root, extensions)).resolves.toMatchObject({
    files: [expect.objectContaining({ file: first })],
    skipped: 1
  })
})

it('ignores conversion work files without removing them or hiding ordinary hidden audio', async () => {
  const nested = path.join(root, 'nested')
  await fs.mkdir(nested)
  const tempFiles = [
    path.join(root, '.source.wav.tmp.mp3'),
    path.join(nested, '.source.mp3.tmp.wav')
  ]
  const visible = [path.join(root, 'source.wav'), path.join(nested, '.mix.tmp.wav')]
  await Promise.all([...tempFiles, ...visible].map((file) => fs.writeFile(file, 'audio')))

  const expected = [...visible].sort()
  expect((await collectPlaylistAudioFiles(root, extensions)).sort()).toEqual(expected)
  const scan = await listPlaylistAudioFilesWithStat(root, extensions)
  expect(scan.files.map(({ file }) => file).sort()).toEqual(expected)
  expect(scan.skipped).toBe(0)
  for (const file of tempFiles) expect(await fs.readFile(file, 'utf8')).toBe('audio')
})

it('keeps the first occurrence of each track when scan inputs overlap', async () => {
  const nested = path.join(root, 'nested')
  await fs.mkdir(nested)
  const primary = path.join(root, 'primary.mp3')
  const secondary = path.join(nested, 'secondary.mp3')
  await Promise.all([primary, secondary].map((file) => fs.writeFile(file, 'audio')))

  const scan = await listPlaylistAudioFilesWithStat([secondary, root, nested, primary], ['.MP3'])
  expect(scan.files.map(({ file }) => file)).toEqual([secondary, primary])
})

it('only assigns a cache root to a scan of one directory', async () => {
  const nested = path.join(root, 'nested')
  await fs.mkdir(nested)
  const file = path.join(root, 'primary.mp3')
  await fs.writeFile(file, 'audio')

  await expect(resolvePlaylistCacheRoot([root, nested])).resolves.toBe('')
  await expect(resolvePlaylistCacheRoot([root, file])).resolves.toBe('')
  await expect(resolvePlaylistCacheRoot([root])).resolves.toBe(root)
  await expect(resolvePlaylistCacheRoot([root, root])).resolves.toBe(root)
})
