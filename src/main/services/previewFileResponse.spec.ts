// Run: pnpm exec vitest run src/main/services/previewFileResponse.spec.ts
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { previewFileResponse } from './previewFileResponse'

let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'frkb-preview-'))
  await writeFile(join(dir, 'sample'), 'abcdef')
  await writeFile(join(dir, 'empty'), '')
})
afterAll(() => rm(dir, { recursive: true, force: true }))

it.each([
  ['bytes=-2', 'ef', 'bytes 4-5/6'],
  ['bytes=2-', 'cdef', 'bytes 2-5/6'],
  ['bytes=2-3', 'cd', 'bytes 2-3/6'],
  ['bytes=4-99', 'ef', 'bytes 4-5/6'],
  ['bytes=-99', 'abcdef', 'bytes 0-5/6']
])('serves the requested bytes for %s', async (range, body, contentRange) => {
  const result = await previewFileResponse(join(dir, 'sample'), 'audio/mpeg', range)
  expect(result.statusCode).toBe(206)
  expect(result.headers).toMatchObject({
    'Content-Range': contentRange,
    'Content-Length': String(body.length)
  })
  expect(await text(result.data!)).toBe(body)
})

it.each([
  ['sample', 'bytes=6-', 6],
  ['sample', 'bytes=-0', 6],
  ['empty', 'bytes=-1', 0]
])('rejects an unsatisfiable range on %s (%s)', async (file, range, size) => {
  const result = await previewFileResponse(join(dir, file), 'audio/mpeg', range)
  expect(result).toMatchObject({ statusCode: 416, headers: { 'Content-Range': `bytes */${size}` } })
  expect(result.data).toBeUndefined()
})

it.each([undefined, 'bytes=1-2,4-5', 'bytes=2x-3'])(
  'serves a full response for %s',
  async (range) => {
    const result = await previewFileResponse(join(dir, 'sample'), 'audio/mpeg', range)
    expect(result.statusCode).toBe(200)
    expect(await text(result.data!)).toBe('abcdef')
  }
)

it('rejects a directory before returning an audio stream', async () => {
  await expect(previewFileResponse(dir, 'audio/mpeg')).rejects.toThrow('not a file')
})
