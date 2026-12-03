// Run: pnpm exec vitest run src/main/netease/cdn.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { fetchWithSystemProxy } from '../fetchWithSystemProxy'
import { fetchNeteaseCdn } from './cdn'

vi.mock('../fetchWithSystemProxy', () => ({ fetchWithSystemProxy: vi.fn() }))
vi.mock('../log', () => ({ log: { warn: vi.fn() } }))

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

it.each([429, 503])(
  'releases HTTP %i before backoff and keeps the successful body readable',
  async (status) => {
    vi.useFakeTimers()
    const cancel = vi.fn()
    vi.mocked(fetchWithSystemProxy)
      .mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), { status }))
      .mockResolvedValueOnce(new Response('audio'))
    const pending = fetchNeteaseCdn('https://example.test/song', { retries: 1 })
    await vi.advanceTimersByTimeAsync(0)
    expect(cancel).toHaveBeenCalledOnce()
    expect(fetchWithSystemProxy).toHaveBeenCalledTimes(1)
    await vi.runAllTimersAsync()
    expect(await (await pending).text()).toBe('audio')
  }
)

it('releases a terminal response and preserves the range metadata', async () => {
  const cancel = vi.fn()
  vi.mocked(fetchWithSystemProxy).mockResolvedValue(
    new Response(new ReadableStream({ cancel }), {
      status: 416,
      headers: { 'Content-Range': 'bytes */6' }
    })
  )
  const result = await fetchNeteaseCdn('https://example.test/song', { retries: 1 })
  expect(result.status).toBe(416)
  expect(result.headers.get('content-range')).toBe('bytes */6')
  expect(cancel).toHaveBeenCalledOnce()
  expect(fetchWithSystemProxy).toHaveBeenCalledTimes(1)
})

it('returns the response status when the failed body cannot be canceled', async () => {
  vi.mocked(fetchWithSystemProxy).mockResolvedValue(
    new Response(
      new ReadableStream({
        cancel() {
          throw new Error('already interrupted')
        }
      }),
      { status: 416 }
    )
  )
  const result = await fetchNeteaseCdn('https://example.test/song')
  expect(result.status).toBe(416)
})
