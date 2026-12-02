import { execFileSync } from 'node:child_process'
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  utimes,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseTrack } from './catalog'
import {
  storeTrack,
  downloadedTracks,
  localTrack,
  trashQqDownload,
  trashQqDownloads
} from './downloads'
import { resolveBundledFfmpegPath } from '../ffmpeg'
import { getQqDownloadRoot } from './downloadPath'

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  fetch: vi.fn(),
  protect: vi.fn(),
  trash: vi.fn(),
  clearCache: vi.fn(),
  store: { databaseDir: '' }
}))
vi.mock('../store', () => ({ default: mocks.store }))
vi.mock('electron', () => ({ app: { isPackaged: false }, shell: { trashItem: mocks.trash } }))
vi.mock('../ipc/setListHandlers', () => ({ protectSetReferencedFilesForDeletion: mocks.protect }))
vi.mock('../services/cacheMaintenance', () => ({ clearTrackCache: mocks.clearCache }))
vi.mock('./session', () => ({
  api: mocks.api,
  sessionVersion: () => 1,
  assertSession: () => {},
  object: (x: unknown) => x || {}
}))
vi.mock('../fetchWithSystemProxy', () => ({ fetchWithSystemProxy: mocks.fetch }))

const mid = '00123456789abc'
const sample = () =>
  execFileSync(resolveBundledFfmpegPath(), [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=420:duration=4',
    '-f',
    'mp3',
    'pipe:1'
  ])
function fixture(bytes: number, payDown = 0, seconds = 4) {
  return parseTrack({
    mid,
    title: '整曲',
    album: { mid: '00a23456789ABC', name: '专辑' },
    interval: seconds,
    pay: { pay_down: payDown },
    file: { size_128mp3: bytes }
  })!
}
beforeEach(async () => {
  vi.resetAllMocks()
  mocks.store.databaseDir = await mkdtemp(path.join(tmpdir(), 'frkb-qq-test-'))
  mocks.api.mockResolvedValue({ granted: true, purl: 'https://test.qq.com/track.mp3' })
})
afterEach(() => rm(mocks.store.databaseDir, { recursive: true, force: true }))
it('publishes once after full decode and reopens the persistent copy without network', async () => {
  const bytes = sample()
  mocks.fetch.mockResolvedValue(new Response(new Uint8Array(bytes)))
  const track = fixture(bytes.length)
  const [a, b] = await Promise.all([storeTrack(track), storeTrack(track)])
  expect(a.filePath).toEqual(b.filePath)
  expect(await readFile((await localTrack(mid)).filePath)).toEqual(bytes)
  expect((await downloadedTracks()).map((t) => t.mid)).toEqual([mid])
  expect((await localTrack(mid)).track.albumMid).toBe('00a23456789ABC')
  expect((await localTrack(mid)).track.localAudio).toEqual({ format: 'mp3', bitrate: 128 })
  const record = JSON.parse(
    await readFile(path.join(path.dirname(a.filePath), 'track.json'), 'utf8')
  )
  expect(record.downloadedAtMs).toBeGreaterThan(0)
  await storeTrack(track)
  expect((await localTrack(mid)).track.downloadedAtMs).toBe(record.downloadedAtMs)
  expect(mocks.fetch).toHaveBeenCalledTimes(1)
})
it('orders existing and new downloads by download time without changing old records', async () => {
  const root = getQqDownloadRoot(mocks.store.databaseDir)
  const oldMid = '00123456789aaa'
  const newMid = '00123456789zzz'
  const oldTime = new Date('2025-01-01T00:00:00Z')
  const newTime = oldTime.getTime() + 60000
  for (const [id, title] of [
    [oldMid, 'A'],
    [newMid, 'Z']
  ]) {
    const dir = path.join(root, id)
    await mkdir(dir, { recursive: true })
    const audio = path.join(dir, id + '.mp3')
    await writeFile(audio, 'sample')
    await utimes(audio, oldTime, oldTime)
    await writeFile(
      path.join(dir, 'track.json'),
      JSON.stringify({
        mid: id,
        title,
        artist: '',
        album: '',
        seconds: 2,
        format: 'mp3',
        bytes: 6,
        ...(id === newMid ? { downloadedAtMs: newTime } : {})
      })
    )
  }
  const tracks = await downloadedTracks()
  expect(tracks.map((track) => [track.mid, track.downloadedAtMs])).toEqual([
    [newMid, newTime],
    [oldMid, oldTime.getTime()]
  ])
  expect(
    JSON.parse(await readFile(path.join(root, oldMid, 'track.json'), 'utf8'))
  ).not.toHaveProperty('downloadedAtMs')
})
it('replaces a missing local audio file after downloading a fresh verified copy', async () => {
  const bytes = sample()
  mocks.fetch.mockImplementation(async () => new Response(new Uint8Array(bytes)))
  const track = fixture(bytes.length)
  const original = await storeTrack(track)
  await rm(original.filePath)
  expect(await downloadedTracks()).toEqual([])
  expect((await storeTrack(track)).filePath).toBe(original.filePath)
  expect(await readFile(original.filePath)).toEqual(bytes)
})
it('requires a download grant even if the catalog advertises a file', async () => {
  mocks.api.mockResolvedValue({ granted: false })
  await expect(storeTrack(fixture(100, 1))).rejects.toMatchObject({ issue: 'unavailable' })
  expect(mocks.fetch).not.toHaveBeenCalled()
  expect(await downloadedTracks()).toEqual([])
})
it('tries lower qualities when an encrypted download lacks a usable key', async () => {
  const bytes = sample()
  const track = fixture(bytes.length, 1)
  track.sizes.flac = 1000
  mocks.api
    .mockResolvedValueOnce({ granted: true, purl: 'https://test.qq.com/x.mflac' })
    .mockResolvedValueOnce({ granted: false })
  mocks.fetch.mockResolvedValue(new Response(new Uint8Array(bytes)))
  const result = await storeTrack(track)
  expect(await readFile(result.filePath)).toEqual(bytes)
  expect(mocks.api.mock.calls.map((call) => call[3].quality)).toEqual(['mflac', 'flac', '128'])
  expect(mocks.fetch).toHaveBeenCalledTimes(1)
})
it.each([false, true])(
  'checks the original PCM digest before publishing FLAC (corrupt=%s)',
  async (corrupt) => {
    const source = path.join(mocks.store.databaseDir, 'tone.flac')
    const encrypted = source + '.mflac'
    execFileSync(resolveBundledFfmpegPath(), [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=420:duration=4',
      source
    ])
    const original = await readFile(source)
    if (corrupt) {
      original[26] ^= 1 // First byte of the reference PCM digest.
      await writeFile(source, original)
    }
    await appendFile(source, Buffer.alloc(160, 0x55))
    // Synthetic key from qmc2-crypto's own test_parse_ekey fixture.
    const key = 'VGhpcyBpcyBHFWEh4cjZ1Vi7rJ56XeoPlqGM1sxBGPg7mt89umKclFBr9iqfmFdS'
    const { decryptQqMusicFlac } = require('rust_package') as typeof import('rust_package')
    expect(await decryptQqMusicFlac(source, encrypted, key)).toBe(true)
    const bytes = await readFile(encrypted)
    const track = fixture(0, 1)
    track.sizes.flac = bytes.length
    mocks.api.mockResolvedValue({ granted: false }).mockResolvedValueOnce({
      granted: true,
      ekey: key,
      purl: 'https://test.qq.com/tone.mflac'
    })
    mocks.fetch.mockResolvedValue(new Response(new Uint8Array(bytes)))
    if (corrupt) {
      await expect(storeTrack(track)).rejects.toThrow('完整解码')
      expect(await downloadedTracks()).toEqual([])
    } else {
      const result = await storeTrack(track)
      expect(path.extname(result.filePath)).toBe('.flac')
      expect((await readFile(result.filePath)).subarray(18, 42)).toEqual(original.subarray(18, 42))
    }
  }
)
it.each(['truncated', 'duration', 'bad-codec'])(
  'removes partial files after %s validation fails',
  async (reason) => {
    const bytes = reason === 'bad-codec' ? Buffer.from('invalid media') : sample()
    mocks.fetch.mockResolvedValue(new Response(new Uint8Array(bytes)))
    await expect(
      storeTrack(
        fixture(bytes.length + (reason === 'truncated' ? 1 : 0), 0, reason === 'duration' ? 60 : 4)
      )
    ).rejects.toThrow()
    expect(await readdir(path.join(mocks.store.databaseDir, '.qqmusic', 'downloads'))).toEqual([])
  }
)

it('keeps referenced audio when SET protection fails and clears caches only after a successful trash', async () => {
  const bytes = sample()
  mocks.fetch.mockResolvedValue(new Response(new Uint8Array(bytes)))
  const { filePath } = await storeTrack(fixture(bytes.length))
  mocks.protect.mockResolvedValueOnce({ protectedFiles: [{ filePath, success: false }] })
  await expect(trashQqDownload(mid)).rejects.toThrow('SET')
  expect(await readFile(filePath)).toEqual(bytes)
  expect(mocks.trash).not.toHaveBeenCalled()
  expect(mocks.clearCache).not.toHaveBeenCalled()
  mocks.protect.mockResolvedValueOnce({ protectedFiles: [] })
  await trashQqDownload(mid)
  expect(mocks.trash).toHaveBeenCalledExactlyOnceWith(path.dirname(filePath))
  expect(mocks.clearCache).toHaveBeenCalledExactlyOnceWith(filePath)
})

it('continues a download removal batch after a protected file and rejects an old library key', async () => {
  const bytes = sample()
  const second = '00123456789xyz'
  mocks.fetch.mockImplementation(async () => new Response(new Uint8Array(bytes)))
  const track = fixture(bytes.length)
  const firstFile = await storeTrack(track)
  const nextFile = await storeTrack({ ...track, mid: second })
  const stale = await trashQqDownloads([mid, second], 'previous-library')
  expect(stale?.removedMids).toEqual([])
  expect(mocks.protect).not.toHaveBeenCalled()
  mocks.protect.mockResolvedValueOnce({
    protectedFiles: [{ filePath: firstFile.filePath, success: false }]
  })
  mocks.protect.mockResolvedValueOnce({ protectedFiles: [] })
  const result = await trashQqDownloads([mid, second, mid])
  expect(result?.removedMids).toEqual([second])
  expect(result?.error).toContain('SET')
  expect(mocks.trash).toHaveBeenCalledExactlyOnceWith(path.dirname(nextFile.filePath))
  expect(await readFile(firstFile.filePath)).toEqual(bytes)
})
