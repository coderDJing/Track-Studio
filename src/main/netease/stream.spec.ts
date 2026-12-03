// Run: pnpm exec vitest run src/main/netease/stream.spec.ts
import { text } from 'node:stream/consumers'
import { Readable } from 'node:stream'
import { expect, it, vi } from 'vitest'
import store from '../store'
import { getNeteasePreviewCacheDir } from './paths'
import { fetchNeteaseCdn } from './cdn'
import { findPreviewCacheFile, teeToPreviewCache } from './cache'
import { handleNeteasePreview } from './stream'

vi.mock('../store', () => ({ default: { settingConfig: {}, databaseDir: '/test-library' } }))
vi.mock('./library', () => ({ getLocalFilePath: () => null }))
vi.mock('./cache', () => ({
  findPreviewCacheFile: vi.fn(async () => null),
  teeToPreviewCache: vi.fn((_id, _level, _type, stream) => stream)
}))
vi.mock('./client', () => ({
  neteaseClient: {
    isLoggedIn: true,
    songUrl: async () => ({ url: 'https://example.test/song', level: 'standard' })
  }
}))
vi.mock('./cdn', () => ({ fetchNeteaseCdn: vi.fn() }))
vi.mock('../log', () => ({ log: {} }))

it('preserves a CDN range rejection', async () => {
  const upstream = new Response(null, {
    status: 416,
    headers: { 'Content-Range': 'bytes */6' }
  })
  vi.mocked(fetchNeteaseCdn).mockResolvedValue(upstream)
  const result = await handleNeteasePreview('123', 'bytes=6-')
  expect(result).toMatchObject({ statusCode: 416, headers: { 'Content-Range': 'bytes */6' } })
})

it('looks up the selected level and caches a downgraded response under its reported level', async () => {
  vi.mocked(fetchNeteaseCdn).mockResolvedValue(
    new Response('mp3', {
      headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': '3' }
    })
  )
  const result = await handleNeteasePreview('456', undefined)
  expect(findPreviewCacheFile).toHaveBeenCalledWith('456', 'lossless', expect.any(String))
  expect(findPreviewCacheFile).toHaveBeenCalledWith('456', 'standard', expect.any(String))
  expect(teeToPreviewCache).toHaveBeenCalledWith(
    '456',
    'standard',
    'audio/mpeg',
    expect.any(Readable),
    3,
    expect.any(String)
  )
  expect(await text(result.data as Readable)).toBe('mp3')
})

it('keeps the original cache directory when a library switch precedes the CDN response', async () => {
  const original = store.databaseDir
  const cacheDir = getNeteasePreviewCacheDir()
  try {
    vi.mocked(fetchNeteaseCdn).mockImplementationOnce(async () => {
      store.databaseDir = '/second-library'
      return new Response('old', {
        headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': '3' }
      })
    })
    const result = await handleNeteasePreview('789', undefined)
    expect(teeToPreviewCache).toHaveBeenCalledWith(
      '789',
      'standard',
      'audio/mpeg',
      expect.any(Readable),
      3,
      cacheDir
    )
    expect(await text(result.data as Readable)).toBe('old')
  } finally {
    store.databaseDir = original
  }
})
