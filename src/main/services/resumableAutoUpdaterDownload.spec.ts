import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CancellationToken, type DownloadOptions } from 'builder-util-runtime'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installResumableAutoUpdaterDownload } from './resumableAutoUpdaterDownload'
import { createResumableDownloadCacheKey } from './resumableHttpDownload'

const fixture = vi.hoisted(() => ({
  userData: '',
  fetch: vi.fn<(url: string, options?: RequestInit) => Promise<Response>>()
}))
vi.mock('electron', () => ({ app: { getPath: () => fixture.userData } }))
vi.mock('../fetchWithSystemProxy', () => ({ fetchWithSystemProxy: fixture.fetch }))

const first = Buffer.from('first-update')
const second = Buffer.from('second-update')
const firstUrl = new URL('https://example.test/first.zip')
const secondUrl = new URL('https://example.test/second.zip')
const digest = (bytes: Buffer) => createHash('sha512').update(bytes).digest('base64')
const cacheDir = () => path.join(fixture.userData, 'update-package-cache')
const cachePath = (url: URL, payload: Buffer) =>
  path.join(
    cacheDir(),
    createResumableDownloadCacheKey({ url: url.href, sha512: digest(payload) }) + '.part'
  )

const executor = () => {
  const httpExecutor = {
    download: vi.fn<(url: URL, dest: string, options: DownloadOptions) => Promise<string>>()
  }
  installResumableAutoUpdaterDownload({ httpExecutor })
  return httpExecutor
}

beforeEach(async () => {
  fixture.userData = await mkdtemp(path.join(tmpdir(), 'frkb-updater-'))
  fixture.fetch.mockReset()
})

afterEach(async () => {
  await rm(fixture.userData, { recursive: true, force: true })
})

it('交付失败保留已验证的包，另一版本结束下载时不会清理近期缓存', async () => {
  const http = executor()
  fixture.fetch.mockImplementation(async (url, init) => {
    const body = url === firstUrl.href ? first : second
    const range = new Headers(init?.headers).get('range')
    return range
      ? new Response(null, { status: 416, headers: { 'content-range': 'bytes */' + body.length } })
      : new Response(new Uint8Array(body), { headers: { 'content-length': String(body.length) } })
  })
  const firstOutput = path.join(fixture.userData, 'a.zip')
  await mkdir(firstOutput)
  await writeFile(path.join(firstOutput, 'preserve.txt'), 'user data')
  const firstOptions = { sha512: digest(first), cancellationToken: new CancellationToken() }
  await expect(http.download(firstUrl, firstOutput, firstOptions)).rejects.toThrow()
  expect(await readFile(path.join(firstOutput, 'preserve.txt'), 'utf8')).toBe('user data')
  expect(await readFile(cachePath(firstUrl, first))).toEqual(first)

  const oldCache = path.join(cacheDir(), 'a'.repeat(64) + '.part')
  await writeFile(oldCache, 'obsolete')
  const lastWeek = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
  await utimes(oldCache, lastWeek, lastWeek)
  const secondOutput = path.join(fixture.userData, 'b.zip')
  await http.download(secondUrl, secondOutput, {
    sha512: digest(second),
    cancellationToken: new CancellationToken()
  })
  expect(await readFile(secondOutput)).toEqual(second)
  await vi.waitFor(() => expect(stat(oldCache)).rejects.toMatchObject({ code: 'ENOENT' }))
  expect(await readFile(cachePath(firstUrl, first))).toEqual(first)

  const retryOutput = path.join(fixture.userData, 'a-retry.zip')
  await http.download(firstUrl, retryOutput, firstOptions)
  expect(await readFile(retryOutput)).toEqual(first)
  expect(new Headers(fixture.fetch.mock.lastCall?.[1]?.headers).get('range')).toBe(
    'bytes=' + first.length + '-'
  )
  expect((await readdir(fixture.userData)).some((name) => name.startsWith('.frkb-update-'))).toBe(
    false
  )
})

it('校验后取消时保留缓存，并且不交付安装包', async () => {
  const http = executor()
  fixture.fetch.mockImplementation(
    async () =>
      new Response(new Uint8Array(first), { headers: { 'content-length': String(first.length) } })
  )
  const token = new CancellationToken()
  const output = path.join(fixture.userData, 'c.zip')
  await expect(
    http.download(firstUrl, output, {
      sha512: digest(first),
      cancellationToken: token,
      onProgress: ({ percent }) => {
        if (percent === 100) token.cancel()
      }
    })
  ).rejects.toThrow()
  expect(await readFile(cachePath(firstUrl, first))).toEqual(first)
  await expect(stat(output)).rejects.toMatchObject({ code: 'ENOENT' })
})
