// Run: pnpm exec vitest run src/main/netease/client.diag.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const f = vi.hoisted(() => ({
  fetch: vi.fn(),
  warn: vi.fn(),
  info: vi.fn()
}))
vi.mock('../fetchWithSystemProxy', () => ({ fetchWithSystemProxy: f.fetch }))
vi.mock('../log', () => ({ log: { warn: f.warn, info: f.info, error: vi.fn() } }))

import { NeteaseClient } from './client'
import { NeteaseApiError } from './errors'

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })

const warnLines = (): string[] => f.warn.mock.calls.map((call) => String(call[0]))
const infoLines = (): string[] => f.info.mock.calls.map((call) => String(call[0]))

const lineMatching = (needle: string): string => {
  const line = warnLines().find((text) => text.includes(needle))
  expect(line, `缺少包含「${needle}」的 warn`).toBeTruthy()
  return line || ''
}

/** 三次退避合计 2400ms。不要推进到 30s，否则 AbortSignal.timeout 会先打断请求。 */
async function settleRetries<T>(pending: Promise<T>, steps = 8): Promise<T> {
  let finished = false
  const settled = pending.then(
    (value) => {
      finished = true
      return { ok: true as const, value }
    },
    (error: unknown) => {
      finished = true
      return { ok: false as const, error }
    }
  )
  for (let step = 0; step < steps && !finished; step += 1) await vi.advanceTimersByTimeAsync(400)
  if (!finished) throw new Error(`请求在 ${steps} 次退避后仍未结束`)
  const outcome = await settled
  if (outcome.ok) return outcome.value
  throw outcome.error
}

describe('网易云目录诊断日志', () => {
  beforeEach(() => {
    vi.useRealTimers()
    f.fetch.mockReset()
    f.warn.mockReset()
    f.info.mockReset()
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

  it('专辑详情 400 后回退到 /v1/album/{id}，成功则不标记失败', async () => {
    vi.useFakeTimers()
    f.fetch.mockImplementation(async (raw: string) => {
      const path = new URL(raw).pathname
      if (path.endsWith('/v1/album/detail')) {
        return jsonResponse({ code: 400, message: '参数错误' })
      }
      if (path.endsWith('/v1/album/382082218')) {
        return jsonResponse({ code: 200, album: { songs: [{ id: 11 }, { id: 22 }] } })
      }
      throw new Error(path)
    })
    const tracks = await settleRetries(new NeteaseClient().albumTrackIds('382082218'))
    expect(tracks.ids).toEqual(['11', '22'])
    expect(tracks.playback).toBe('unknown')

    const first = lineMatching('专辑曲目首次失败')
    expect(first).toContain('path=/v1/album/detail')
    expect(first).toContain('id=382082218')
    expect(first).toContain('status=200')
    expect(first).toContain('code=400')
    expect(first).toContain('message=参数错误')
    expect(first).not.toMatch(/MUSIC_U|csrf|cookie|encSecKey/i)

    const fallback = infoLines().find((text) => text.includes('专辑曲目回退成功'))
    expect(fallback).toContain('path=/v1/album/382082218')
    expect(fallback).toContain('id=382082218')
    expect(fallback).toContain('曲目=2')
    expect(fallback).toContain('分类=privilege-unknown')
    expect(fallback).toContain('结果=成功')
    expect(warnLines().some((text) => text.includes('结果=跳过'))).toBe(false)
    expect(warnLines().some((text) => text.includes('copyright-unplayable'))).toBe(false)
  })

  it('回退拿到的曲目 privilege.st=-100 且 pl=0 时记成版权不可播，曲目 id 仍返回', async () => {
    vi.useFakeTimers()
    f.fetch.mockImplementation(async (raw: string) => {
      const path = new URL(raw).pathname
      if (path.endsWith('/v1/album/detail')) {
        return jsonResponse({ code: 400, message: '参数错误' })
      }
      if (path.endsWith('/v1/album/382082218')) {
        return jsonResponse({
          code: 200,
          album: { songs: [], size: 2 },
          songs: [
            { id: 11, fee: 8, st: 1, privilege: { st: -100, pl: 0, fee: 0 } },
            { id: 22, fee: 8, st: 1, privilege: { st: -100, pl: 0, fee: 0 } }
          ]
        })
      }
      throw new Error(path)
    })
    const tracks = await settleRetries(new NeteaseClient().albumTrackIds('382082218'))
    expect(tracks.ids).toEqual(['11', '22'])
    expect(tracks.playback).toBe('copyright')
    const fallback = infoLines().find((text) => text.includes('专辑曲目回退成功'))
    expect(fallback).toContain('id=382082218')
    expect(fallback).toContain('分类=copyright-unplayable')
    expect(fallback).toContain('privilege.st=-100 pl=0')
    expect(fallback).toContain('结果=成功')
  })

  it('fee=8 但 privilege 仍可播时不记成版权不可播', async () => {
    f.fetch.mockResolvedValue(
      jsonResponse({
        code: 200,
        album: { songs: [] },
        songs: [{ id: 11, fee: 8, st: 1, privilege: { st: 0, pl: 999000, fee: 8 } }]
      })
    )
    const tracks = await new NeteaseClient().albumTrackIds('382082218')
    expect(tracks.ids).toEqual(['11'])
    expect(tracks.playback).toBe('playable')
    expect(infoLines().some((text) => text.includes('copyright-unplayable'))).toBe(false)
  })

  it('专辑两条接口都是业务失败时记下回退结果，并把错误抛给同步层跳过', async () => {
    vi.useFakeTimers()
    f.fetch.mockImplementation(async (raw: string) => {
      const path = new URL(raw).pathname
      if (path.endsWith('/v1/album/detail')) return jsonResponse({ code: 400, message: '参数错误' })
      if (path.endsWith('/v1/album/382082218')) {
        return jsonResponse({ code: 400, msg: '参数错误' })
      }
      throw new Error(path)
    })
    await expect(
      settleRetries(new NeteaseClient().albumTrackIds('382082218'), 16)
    ).rejects.toMatchObject({
      status: 200,
      code: 400
    })

    expect(lineMatching('专辑曲目首次失败')).toContain('path=/v1/album/detail')
    const fallback = lineMatching('专辑曲目回退失败')
    expect(fallback).toContain('path=/v1/album/382082218')
    expect(fallback).toContain('id=382082218')
    expect(fallback).toContain('status=200')
    expect(fallback).toContain('code=400')
    expect(fallback).toContain('message=参数错误')
    expect(fallback).toContain('结果=跳过')
    expect(fallback).not.toMatch(/MUSIC_U|csrf|cookie|encSecKey/i)
  })

  it('登录失效不回退专辑接口', async () => {
    f.fetch.mockResolvedValue(jsonResponse({ code: 301 }))
    await expect(new NeteaseClient().albumTrackIds('382082218')).rejects.toMatchObject({
      status: 200,
      code: 301
    })
    expect(f.fetch).toHaveBeenCalledTimes(1)
    expect(warnLines().some((text) => text.includes('专辑曲目回退'))).toBe(false)
    expect(warnLines().some((text) => text.includes('专辑曲目首次失败'))).toBe(false)
  })
})
