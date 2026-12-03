import { PassThrough, Readable } from 'node:stream'
import { beforeEach, expect, it, vi } from 'vitest'
import { previewCache } from './previewCache'
const config = vi.hoisted(() => ({ qqMusicPreviewCacheMiB: 1 }))
vi.mock('../store', () => ({ default: { settingConfig: config } }))
async function put(key: string, data: Buffer, declared = data.length) {
  const stream = previewCache.capture(key, Readable.from([data]), {
    statusCode: 206,
    headers: { 'content-length': String(declared) },
    mimeType: 'audio/mpeg'
  })
  const buffers = []
  for await (const chunk of stream) buffers.push(chunk)
  return Buffer.concat(buffers)
}
beforeEach(() => {
  previewCache.clear()
  config.qqMusicPreviewCacheMiB = 1
})
it('only reuses complete responses, preserving bytes and range status', async () => {
  const data = Buffer.from('music')
  expect(await put('a', data)).toEqual(data)
  expect(previewCache.read('a')).toMatchObject({ bytes: data, statusCode: 206 })
  await put('b', data, 9)
  expect(previewCache.read('b')).toBeUndefined()
})
it('evicts to the configured limit and honors clear and disabled caching', async () => {
  const bytes = Buffer.alloc(800000)
  await put('a', bytes)
  await put('b', bytes)
  expect(previewCache.read('a')).toBeUndefined()
  expect(previewCache.usage()).toBe(bytes.length)
  previewCache.clear()
  config.qqMusicPreviewCacheMiB = 0
  expect(await put('a', bytes)).toEqual(bytes)
  expect(previewCache.usage()).toBe(0)
})

it('releases pending cache space on clear while the original playback continues', async () => {
  const source = new PassThrough()
  const stream = previewCache.capture('track', source, {
    statusCode: 200,
    headers: { 'content-length': String(1024 * 1024) },
    mimeType: 'audio/mpeg'
  })
  const reader = stream[Symbol.asyncIterator]()
  source.write(Buffer.from('start'))
  expect((await reader.next()).value).toEqual(Buffer.from('start'))
  previewCache.clear()
  const fresh = Buffer.alloc(1024 * 1024, 7)
  await put('track', fresh)
  expect(previewCache.read('track')?.bytes.equals(fresh)).toBe(true)
  source.end('end')
  expect((await reader.next()).value).toEqual(Buffer.from('end'))
  expect((await reader.next()).done).toBe(true)
  expect(previewCache.usage()).toBe(fresh.length)
})
