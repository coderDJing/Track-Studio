import { beforeEach, expect, it, vi } from 'vitest'
import { playback, previewResponse } from './audio'
import { parseTrack } from './catalog'

const state = vi.hoisted(() => ({ version: 0, fetch: vi.fn(), api: vi.fn() }))
vi.mock('../store', () => ({ default: { settingConfig: { qqMusicPreviewCacheMiB: 1 } } }))
vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('../fetchWithSystemProxy', () => ({ fetchWithSystemProxy: state.fetch }))
vi.mock('./session', () => ({
  api: state.api,
  assertSession: vi.fn(),
  sessionVersion: () => state.version,
  object: (value: unknown) => value ?? {}
}))

const mid = '00123456789abc'
const audioUrl = 'https://test.qq.com/track.mp3'

async function createTicket() {
  const track = parseTrack({ mid })
  if (!track) throw new Error('Invalid test track')
  const result = await playback(track)
  return new URL(result.url).pathname.slice(1)
}

beforeEach(() => {
  state.version++
  state.fetch.mockReset()
  state.api.mockResolvedValue({
    data: { playUrl: { [mid]: { url: audioUrl, source: { kind: 'full', quality: '128' } } } }
  })
})

it('discards a response from a session that ended while waiting for the CDN', async () => {
  const ticket = await createTicket()
  const cancel = vi.fn()
  state.fetch.mockResolvedValue(new Response(new ReadableStream({ cancel })))

  const pending = previewResponse(ticket)
  expect(state.fetch).toHaveBeenCalledWith(audioUrl, { headers: {}, redirect: 'error' })
  state.version++

  await expect(pending).resolves.toEqual({ statusCode: 403 })
  expect(cancel).toHaveBeenCalledTimes(1)
})

it('preserves the unsatisfiable range header and discards the error body', async () => {
  const ticket = await createTicket()
  const cancel = vi.fn()
  state.fetch.mockResolvedValue(
    new Response(new ReadableStream({ cancel }), {
      status: 416,
      headers: { 'content-range': 'bytes */2048', 'content-length': '10' }
    })
  )

  await expect(previewResponse(ticket, 'bytes=3000-')).resolves.toMatchObject({
    statusCode: 416,
    headers: { 'content-range': 'bytes */2048' }
  })
  expect(cancel).toHaveBeenCalledTimes(1)
})
