import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  settings: { cloudSyncUserKey: 'key-a' },
  resolve: vi.fn(),
  fetch: vi.fn()
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../store', () => ({ default: { settingConfig: mocks.settings } }))
vi.mock('../serverDiscovery', () => ({ resolveBaseUrl: mocks.resolve }))
vi.mock('../fetchWithSystemProxy', () => ({ fetchWithSystemProxy: mocks.fetch }))

import { beginBlobUpload, uploadBlobChunk } from './apiClient'
import { uploadBlobWithResume } from './blobTransfer'

const content = 'abcdef'
const scope = 'set' as const
const metadata = { scope, size: content.length, sha256: 'a'.repeat(64), userKey: 'key-a' }
let directory: string
let filePath: string

const begin = (uploadedBytes: number, needed = true) =>
  Response.json({ success: true, data: { needed, uploadedBytes, chunkSize: 2 } })
const conflict = (uploadedBytes: number) =>
  Response.json({ success: false, data: { uploadedBytes } }, { status: 409 })
const chunk = (uploadedBytes: number, ready = false) =>
  Response.json({ success: true, data: { uploadedBytes, ready } })

beforeEach(async () => {
  vi.resetAllMocks()
  mocks.settings.cloudSyncUserKey = 'key-a'
  mocks.resolve.mockResolvedValue('http://127.0.0.1:3001')
  directory = await mkdtemp(path.join(os.tmpdir(), 'frkb-blob-transfer-'))
  filePath = path.join(directory, 'test.bin')
  await writeFile(filePath, content)
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

it('resumes with current server offset and keeps all chunks on the captured account', async () => {
  mocks.fetch
    .mockResolvedValueOnce(begin(2))
    .mockResolvedValueOnce(conflict(0))
    .mockImplementationOnce(async () => {
      mocks.settings.cloudSyncUserKey = 'key-b'
      return chunk(2)
    })
    .mockResolvedValueOnce(chunk(4))
    .mockResolvedValueOnce(chunk(6, true))

  await uploadBlobWithResume({ ...metadata, filePath })
  expect(JSON.parse(mocks.fetch.mock.calls[0][1].body).userKey).toBe('key-a')
  const puts = mocks.fetch.mock.calls.slice(1)
  expect(puts.map(([_, init]) => init.headers['Content-Range'])).toEqual([
    'bytes 2-3/6',
    'bytes 0-1/6',
    'bytes 2-3/6',
    'bytes 4-5/6'
  ])
  expect(puts.map(([_, init]) => init.body.toString())).toEqual(['cd', 'ab', 'cd', 'ef'])
  expect(puts.every(([url]) => new URL(url).searchParams.get('userKey') === 'key-a')).toBe(true)
  expect(puts.every(([_, init]) => init.signal instanceof AbortSignal)).toBe(true)
})

it('rejects invalid offsets or a prematurely ready response', async () => {
  mocks.fetch
    .mockResolvedValueOnce(begin(7))
    .mockResolvedValueOnce(chunk(1))
    .mockResolvedValueOnce(chunk(2, true))
  const input = { ...metadata, offset: 0, chunk: Buffer.from('ab') }
  await expect(beginBlobUpload(metadata)).rejects.toThrow('CURATED_SYNC_BLOB_INVALID_OFFSET')
  await expect(uploadBlobChunk(input)).rejects.toThrow('CURATED_SYNC_BLOB_INVALID_OFFSET')
  await expect(uploadBlobChunk(input)).rejects.toThrow('CURATED_SYNC_BLOB_INVALID_OFFSET')
})

it('stops repeated offset correction and verifies completed offsets before publishing', async () => {
  mocks.fetch.mockResolvedValueOnce(begin(0)).mockImplementation(async () => conflict(0))
  await expect(uploadBlobWithResume({ ...metadata, filePath })).rejects.toThrow('OFFSET_MISMATCH')
  expect(mocks.fetch).toHaveBeenCalledTimes(5)
  mocks.fetch
    .mockReset()
    .mockResolvedValueOnce(begin(0))
    .mockImplementation(async (_, init) =>
      init.headers['Content-Range'] === 'bytes 0-1/6' ? chunk(2) : conflict(0)
    )
  await expect(uploadBlobWithResume({ ...metadata, filePath })).rejects.toThrow('OFFSET_MISMATCH')
  expect(mocks.fetch).toHaveBeenCalledTimes(9)
  mocks.fetch
    .mockReset()
    .mockResolvedValueOnce(begin(4))
    .mockResolvedValueOnce(conflict(6))
    .mockResolvedValueOnce(begin(6, false))
  await expect(uploadBlobWithResume({ ...metadata, filePath })).resolves.toBeUndefined()
  expect(mocks.fetch).toHaveBeenCalledTimes(3)
  mocks.fetch
    .mockReset()
    .mockResolvedValueOnce(begin(4))
    .mockResolvedValueOnce(chunk(6))
    .mockResolvedValueOnce(begin(6))
  await expect(uploadBlobWithResume({ ...metadata, filePath })).rejects.toThrow(
    'CURATED_SYNC_BLOB_NOT_READY'
  )
})

it('stops on permanent errors and interrupts transient retry sleep on cancellation', async () => {
  mocks.fetch
    .mockResolvedValueOnce(begin(0))
    .mockResolvedValueOnce(
      Response.json(
        { success: false, error: 'SET_SYNC_HASH_MISMATCH', data: { uploadedBytes: 0 } },
        { status: 409 }
      )
    )
  await expect(uploadBlobWithResume({ ...metadata, filePath })).rejects.toThrow(
    'SET_SYNC_HASH_MISMATCH'
  )
  expect(mocks.fetch).toHaveBeenCalledTimes(2)

  const controller = new AbortController()
  let attempted!: () => void
  const attemptedChunk = new Promise<void>((resolve) => {
    attempted = resolve
  })
  mocks.fetch
    .mockReset()
    .mockResolvedValueOnce(begin(0))
    .mockImplementationOnce(async () => {
      attempted()
      return Response.json({ success: false }, { status: 503 })
    })
  const upload = uploadBlobWithResume({ ...metadata, filePath, signal: controller.signal })
  const interrupted = expect(upload).rejects.toMatchObject({ name: 'AbortError' })
  await attemptedChunk
  await new Promise((resolve) => setTimeout(resolve, 25))
  controller.abort()
  await interrupted
  expect(mocks.fetch).toHaveBeenCalledTimes(2)
})
