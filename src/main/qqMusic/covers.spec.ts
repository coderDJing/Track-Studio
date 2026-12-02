import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { tryLoadQqCover } from './covers'
import { qqCoverPath } from '@shared/qqMusic'
const state = vi.hoisted(() => ({ dir: '', fetch: vi.fn(), api: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => state.dir } }))
vi.mock('../fetchWithSystemProxy', () => ({ fetchWithSystemProxy: state.fetch }))
vi.mock('./session', () => ({ api: state.api, object: (v: unknown) => v || {} }))
const mid = '00123456789abc'
const albumMid = '00234567890abc'
const jpeg = () => new Response(Uint8Array.from([255, 216, 255, 224, 255, 217]))
beforeEach(async () => {
  state.dir = await mkdtemp(path.join(tmpdir(), 'qq-art-test-'))
  vi.resetAllMocks()
})
afterEach(() => rm(state.dir, { recursive: true, force: true }))
it('shares an album request, keeps an offline copy and requests larger player artwork', async () => {
  state.fetch.mockImplementation(jpeg)
  const key = qqCoverPath({ mid, albumMid })!
  const [first, second] = await Promise.all([tryLoadQqCover(key, 48), tryLoadQqCover(key, 48)])
  expect(first).toEqual(second)
  expect(first?.format).toBe('image/jpeg')
  expect((await tryLoadQqCover(key, 48))?.cacheStatus).toBe('hit')
  expect(state.fetch).toHaveBeenCalledTimes(1)
  await tryLoadQqCover(key, 512)
  expect(state.fetch.mock.calls[1][0]).toContain('T002R500x500M000' + albumMid)
})
it('looks up artwork for older downloads and never caches an HTML error as a cover', async () => {
  state.api.mockResolvedValue({
    response: { songinfo: { data: { track_info: { album: { mid: albumMid } } } } }
  })
  state.fetch.mockResolvedValueOnce(new Response('<html>')).mockImplementation(jpeg)
  const key = qqCoverPath({ mid })!
  expect(await tryLoadQqCover(key, 48)).toBeNull()
  expect(await tryLoadQqCover(key, 48)).toMatchObject({ format: 'image/jpeg' })
  expect(state.api).toHaveBeenCalledWith('/getSongInfo/' + mid, false)
  expect(await tryLoadQqCover('qqmusic-album-cover:../' + mid, 48)).toBeNull()
  expect(state.fetch).toHaveBeenCalledTimes(2)
})
