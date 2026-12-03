import { once } from 'node:events'
import { PassThrough, Readable } from 'node:stream'
import { beforeEach, expect, it, vi } from 'vitest'
import { previewCache } from './previewCache'
const config = vi.hoisted(() => ({ qqMusicPreviewCacheMiB: 1 }))
vi.mock('../store', () => ({ default: { settingConfig: config } }))
async function put(key: string, data: Buffer, declared = data.length) {
  const stream = previewCache.capture(key, Readable.from([data]), {
    statusCode: 206,
    headers: {
      'content-length': String(declared),
      'content-range': `bytes 0-${declared - 1}/${declared}`
    },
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
it.each([undefined, 'bytes 0-6/10', 'bytes 6-10/10'])(
  'streams a 206 without caching when Content-Range is invalid (%s)',
  async (range) => {
    const bytes = Buffer.from('music')
    const headers: Record<string, string> = { 'content-length': String(bytes.length) }
    if (range) headers['content-range'] = range
    const stream = previewCache.capture('range', Readable.from([bytes]), {
      statusCode: 206,
      headers,
      mimeType: 'audio/mpeg'
    })
    expect(await stream.toArray()).toEqual([bytes])
    expect(previewCache.read('range')).toBeUndefined()
  }
)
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

it('enforces a smaller cache limit across unfinished responses without interrupting playback', async () => {
  const bytes = Buffer.alloc(1024 * 1024)
  config.qqMusicPreviewCacheMiB = 2
  const first = new PassThrough()
  const second = new PassThrough()
  const metadata = {
    statusCode: 200,
    headers: { 'content-length': String(bytes.length) },
    mimeType: 'audio/mpeg'
  }
  const firstPlayback = previewCache.capture('first', first, metadata).toArray()
  const secondPlayback = previewCache.capture('second', second, metadata).toArray()

  config.qqMusicPreviewCacheMiB = 1
  expect(previewCache.usage()).toBe(0)
  first.end(bytes)
  second.end(bytes)

  expect(await firstPlayback).toEqual([bytes])
  expect(await secondPlayback).toEqual([bytes])
  expect(previewCache.read('first')).toBeUndefined()
  expect(previewCache.read('second')?.bytes).toEqual(bytes)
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

it.each([false, true])(
  'cancels a stalled source and releases its reservation (reading: %s)',
  async (reading) => {
    const source = new PassThrough()
    const stream = previewCache.capture('cancelled', source, {
      statusCode: 200,
      headers: { 'content-length': String(1024 * 1024) },
      mimeType: 'audio/mpeg'
    })
    if (reading) {
      const first = once(stream, 'data')
      source.write(Buffer.from('start'))
      await first
    }
    const closed = new Promise<void>((resolve) => source.once('close', resolve))
    stream.destroy()
    await closed
    expect(previewCache.read('cancelled')).toBeUndefined()
    const replacement = Buffer.alloc(1024 * 1024)
    await put('replacement', replacement)
    expect(previewCache.usage()).toBe(replacement.length)
  },
  1000
)

it('forwards an upstream failure without caching the partial audio', async () => {
  const source = new PassThrough()
  const stream = previewCache.capture('broken', source, {
    statusCode: 200,
    headers: { 'content-length': '10' },
    mimeType: 'audio/mpeg'
  })
  const failure = once(stream, 'error')
  source.write('short')
  source.destroy(new Error('connection lost'))
  expect(await failure).toEqual([expect.objectContaining({ message: 'connection lost' })])
  expect(previewCache.read('broken')).toBeUndefined()
})

it('keeps playing an oversized response and immediately frees its cache reservation', async () => {
  const source = new PassThrough()
  const stream = previewCache.capture('oversized', source, {
    statusCode: 200,
    headers: { 'content-length': '3' },
    mimeType: 'audio/mpeg'
  })
  const received = once(stream, 'data')
  source.write('1234')
  expect((await received)[0]).toEqual(Buffer.from('1234'))
  const replacement = Buffer.alloc(1024 * 1024)
  await put('replacement', replacement)
  expect(previewCache.usage()).toBe(replacement.length)
  const ended = once(stream, 'end')
  source.end()
  await ended
  expect(previewCache.read('oversized')).toBeUndefined()
})
