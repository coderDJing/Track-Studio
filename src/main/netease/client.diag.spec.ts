// Run: pnpm exec vitest run src/main/netease/client.diag.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const f = vi.hoisted(() => ({
  fetch: vi.fn(),
  warn: vi.fn()
}))
vi.mock('../fetchWithSystemProxy', () => ({ fetchWithSystemProxy: f.fetch }))
vi.mock('../log', () => ({ log: { warn: f.warn, info: vi.fn(), error: vi.fn() } }))

import { NeteaseClient } from './client'
import { NeteaseApiError } from './errors'

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })

const warnLines = (): string[] => f.warn.mock.calls.map((call) => String(call[0]))

const lineMatching = (needle: string): string => {
  const line = warnLines().find((text) => text.includes(needle))
  expect(line, `缺少包含「${needle}」的 warn`).toBeTruthy()
  return line || ''
}

/** 三次退避合计 2400ms。不要推进到 30s，否则 AbortSignal.timeout 会先打断请求。 */
async function settleRetries<T>(pending: Promise<T>): Promise<T> {
  const settled = pending.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error })
  )
  for (let step = 0; step < 8; step += 1) await vi.advanceTimersByTimeAsync(400)
  const outcome = await settled
  if (outcome.ok) return outcome.value
  throw outcome.error
}

describe('网易云目录诊断日志', () => {
  beforeEach(() => {
    vi.useRealTimers()
    f.fetch.mockReset()
    f.warn.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('weapi 重试耗尽时在同一行写下 path、status、code 和 message', async () => {
    vi.useFakeTimers()
    f.fetch.mockImplementation(async () => jsonResponse({ code: 400, message: '参数错误' }))
    const client = new NeteaseClient()
    const pending = client.weapi('/v1/album/detail', { id: '382082218' })
    await expect(settleRetries(pending)).rejects.toMatchObject({ status: 200, code: 400 })
    expect(f.fetch).toHaveBeenCalledTimes(3)

    const line = lineMatching('weapi 重试耗尽')
    expect(line).toContain('path=/v1/album/detail')
    expect(line).toContain('status=200')
    expect(line).toContain('code=400')
    expect(line).toContain('message=参数错误')
    expect(line).not.toMatch(/MUSIC_U|csrf|cookie|encSecKey/i)
  })

  it('最后一次不是 NeteaseApiError 时，重试耗尽仍带上 status=- code=-', async () => {
    vi.useFakeTimers()
    f.fetch.mockRejectedValue(new Error('socket hang up'))
    const client = new NeteaseClient()
    await expect(settleRetries(client.weapi('/user/playlist'))).rejects.toThrow('socket hang up')

    const line = lineMatching('weapi 重试耗尽')
    expect(line).toContain('path=/user/playlist')
    expect(line).toContain('status=-')
    expect(line).toContain('code=-')
    expect(line).toContain('message=socket hang up')
  })

  it('listAlbums 失败时警告 status/code/message，并继续返回空数组', async () => {
    vi.useFakeTimers()
    f.fetch.mockImplementation(async () => jsonResponse({ code: 400, msg: '参数错误' }))
    const client = new NeteaseClient()
    await expect(settleRetries(client.listAlbums())).resolves.toEqual([])

    const exhausted = lineMatching('weapi 重试耗尽')
    expect(exhausted).toContain('path=/album/sublist')
    expect(exhausted).toContain('status=200')
    expect(exhausted).toContain('code=400')
    expect(exhausted).toContain('message=参数错误')

    const albums = lineMatching('收藏专辑列表失败')
    expect(albums).toContain('path=/album/sublist')
    expect(albums).toContain('status=200')
    expect(albums).toContain('code=400')
    expect(albums).toContain('message=参数错误')
    expect(albums).toContain('按空列表继续')
    expect(albums).not.toMatch(/MUSIC_U|csrf|cookie|encSecKey/i)
  })

  it('登录失效时收藏专辑列表仍然返回空数组，并记下业务码', async () => {
    f.fetch.mockResolvedValue(jsonResponse({ code: 301 }))
    const client = new NeteaseClient()
    await expect(client.listAlbums()).resolves.toEqual([])
    expect(f.fetch).toHaveBeenCalledTimes(1)

    const albums = lineMatching('收藏专辑列表失败')
    expect(albums).toContain('path=/album/sublist')
    expect(albums).toContain('status=200')
    expect(albums).toContain('code=301')
    expect(albums).toContain('message=登录态已失效（code 301）')
  })

  it('收藏专辑列表成功时不打失败警告', async () => {
    f.fetch.mockResolvedValue(
      jsonResponse({
        code: 200,
        data: [
          {
            id: 382082218,
            name: 'Deep Tech Selections, Vol. 14',
            artists: [{ name: 'Various Artists' }],
            picUrl: '',
            size: 20
          }
        ]
      })
    )
    const albums = await new NeteaseClient().listAlbums()
    expect(albums).toEqual([
      {
        playlistId: '382082218',
        kind: 'album',
        title: 'Deep Tech Selections, Vol. 14 — Various Artists',
        coverUrl: '',
        trackCount: 20
      }
    ])
    expect(f.warn).not.toHaveBeenCalled()
  })

  it('业务码 400 仍会重试，而不是被当成不可重试失败', async () => {
    vi.useFakeTimers()
    f.fetch.mockImplementation(async () => jsonResponse({ code: 400, message: '参数错误' }))
    const pending = new NeteaseClient().weapi('/v1/album/detail', { id: '1' })
    await expect(settleRetries(pending)).rejects.toBeInstanceOf(NeteaseApiError)
    expect(warnLines().some((text) => text.includes('不可重试失败'))).toBe(false)
    expect(warnLines().some((text) => text.includes('重试耗尽'))).toBe(true)
  })
})
