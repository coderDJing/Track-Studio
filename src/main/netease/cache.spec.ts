// Run: pnpm exec vitest run src/main/netease/cache.spec.ts
import os from 'node:os'
import path from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import fs from 'fs-extra'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as paths from './paths'
import {
  clearPreviewCache,
  getPreviewCacheUsage,
  enforcePreviewCacheLimit,
  findPreviewCacheFile,
  invalidatePreviewCacheIndex,
  teeStreamToFile,
  teeToPreviewCache
} from './cache'

/**
 * 试听缓存的落盘时序。
 *
 * 回归点：`end` 之后 Node 会紧接着发 `close`。如果 `close` 也走"清理"，
 * 它会在 rename 之前把临时文件删掉 —— 缓存永远是空的，而且没有任何报错。
 */
describe('netease preview cache tee', () => {
  let dir = ''

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-netease-cache-'))
  })

  afterEach(async () => {
    await fs.remove(dir)
  })

  it('distinguishes an absent cache from a directory read failure', async () => {
    const cacheDir = path.join(dir, 'cache')
    const location = vi.spyOn(paths, 'getNeteasePreviewCacheDir').mockReturnValue(cacheDir)
    try {
      expect(await getPreviewCacheUsage()).toEqual({ count: 0, bytes: 0 })
      expect(await enforcePreviewCacheLimit()).toEqual({ removed: 0, freedBytes: 0 })
      expect(await clearPreviewCache()).toEqual({ removed: 0, freedBytes: 0 })
      await fs.writeFile(cacheDir, 'not a directory')
      await expect(getPreviewCacheUsage()).rejects.toMatchObject({ code: 'ENOTDIR' })
      await expect(enforcePreviewCacheLimit()).rejects.toMatchObject({ code: 'ENOTDIR' })
      await expect(clearPreviewCache()).rejects.toMatchObject({ code: 'ENOTDIR' })
      expect(await fs.readFile(cacheDir, 'utf8')).toBe('not a directory')
    } finally {
      location.mockRestore()
    }
  })

  it('uses legacy caches for offline playback only and matches verified levels exactly', async () => {
    const location = vi.spyOn(paths, 'getNeteasePreviewCacheDir').mockReturnValue(dir)
    try {
      await fs.writeFile(path.join(dir, '41.lossless.mp3'), 'legacy')
      await fs.writeFile(path.join(dir, '42.v2.standard.mp3'), 'standard')
      invalidatePreviewCacheIndex()
      expect(await findPreviewCacheFile('41', 'lossless')).toBeNull()
      expect(await findPreviewCacheFile('41')).toBe(path.join(dir, '41.lossless.mp3'))
      expect(await findPreviewCacheFile('42', 'lossless')).toBeNull()
      expect(await findPreviewCacheFile('42', 'standard')).toBe(
        path.join(dir, '42.v2.standard.mp3')
      )
    } finally {
      invalidatePreviewCacheIndex()
      location.mockRestore()
    }
  })

  it('finds the exact verified quality when legacy and other versions coexist', async () => {
    await fs.writeFile(path.join(dir, '42.v2.lossless.flac'), 'lossless')
    await fs.writeFile(path.join(dir, '42.v2.standard.mp3'), 'standard')
    await fs.writeFile(path.join(dir, '42.z-old.mp3'), 'legacy')
    const lossless = await findPreviewCacheFile('42', 'lossless', dir)
    expect(lossless).toBe(path.join(dir, '42.v2.lossless.flac'))
    expect(await findPreviewCacheFile('42', 'standard', dir)).toBe(
      path.join(dir, '42.v2.standard.mp3')
    )
    await fs.unlink(lossless!)
    expect(await findPreviewCacheFile('42', 'lossless', dir)).toBeNull()
    expect(await findPreviewCacheFile('42', undefined, dir)).toBe(
      path.join(dir, '42.v2.standard.mp3')
    )
  })

  const consume = async (stream: Readable): Promise<Buffer> => {
    const chunks: Buffer[] = []
    await new Promise<void>((resolve, reject) => {
      stream.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
      stream.on('end', () => resolve())
      stream.on('error', reject)
    })
    return Buffer.concat(chunks)
  }

  /** 等到落盘回调，而不是固定睡一会儿（Windows 上 close/unlink 时序不稳定） */
  const waitForSettled = async (settled: boolean[]): Promise<void> => {
    for (let i = 0; i < 100; i += 1) {
      if (settled.length > 0) return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error('teeStreamToFile did not settle in time')
  }

  it('keeps a pending cache write and its cleanup in the originating library', async () => {
    const first = path.join(dir, 'first')
    const second = path.join(dir, 'second')
    const name = '42.v2.standard.mp3'
    const location = vi.spyOn(paths, 'getNeteasePreviewCacheDir').mockReturnValue(first)
    const source = new PassThrough()
    try {
      await fs.outputFile(path.join(first, '42.mp3'), 'legacy')
      await fs.outputFile(path.join(second, name), 'other')
      expect(await findPreviewCacheFile('42')).toBe(path.join(first, '42.mp3'))
      const playback = consume(
        teeToPreviewCache('42', 'standard', 'audio/mpeg', source, 3) as Readable
      )
      source.write('o')
      location.mockReturnValue(second)
      expect(await findPreviewCacheFile('42')).toBe(path.join(second, name))
      await clearPreviewCache()
      await fs.writeFile(path.join(second, name), 'new')
      source.end('ld')
      expect(await playback).toEqual(Buffer.from('old'))
      await vi.waitFor(async () => expect(await fs.readdir(first)).toEqual([name]))
      expect(await fs.readFile(path.join(first, name), 'utf8')).toBe('old')
      expect(await fs.readFile(path.join(second, name), 'utf8')).toBe('new')
      expect(await findPreviewCacheFile('42')).toBe(path.join(second, name))
    } finally {
      source.destroy()
      invalidatePreviewCacheIndex()
      location.mockRestore()
    }
  })

  it('clears a pending write without interrupting playback or deleting a later cache for the same song', async () => {
    const location = vi.spyOn(paths, 'getNeteasePreviewCacheDir').mockReturnValue(dir)
    const original = new PassThrough()
    try {
      const playback = consume(
        teeToPreviewCache('42', 'standard', 'audio/mpeg', original, 6) as Readable
      )
      original.write('old')
      await clearPreviewCache()
      expect(await fs.readdir(dir)).toEqual([])

      const later = Readable.from([Buffer.from('latest')])
      expect(
        await consume(teeToPreviewCache('42', 'standard', 'audio/mpeg', later, 6) as Readable)
      ).toEqual(Buffer.from('latest'))
      original.end('end')
      expect(await playback).toEqual(Buffer.from('oldend'))
      const finalPath = path.join(dir, '42.v2.standard.mp3')
      await vi.waitFor(async () => expect(await fs.readFile(finalPath, 'utf8')).toBe('latest'))
      expect(await fs.readdir(dir)).toEqual(['42.v2.standard.mp3'])
    } finally {
      original.destroy()
      location.mockRestore()
    }
  })

  it('字节数到齐时落盘，并清掉 .part', async () => {
    const finalPath = path.join(dir, '42.lossless.flac')
    const payload = Buffer.from('fLaC-'.repeat(64))
    const source = Readable.from([payload])

    const settled: boolean[] = []
    const out = teeStreamToFile({
      finalPath,
      source,
      expectedBytes: payload.length,
      onSettled: (ok) => settled.push(ok)
    })

    // 播放器拿到的字节必须与上游完全一致
    expect(await consume(out)).toEqual(payload)
    await waitForSettled(settled)

    expect(await fs.pathExists(finalPath)).toBe(true)
    expect(await fs.readFile(finalPath)).toEqual(payload)
    expect(await fs.pathExists(`${finalPath}.part`)).toBe(false)
    expect(settled).toEqual([true])
  })

  it('字节数对不上时删掉临时文件，不留下半个缓存', async () => {
    const finalPath = path.join(dir, '43.lossless.flac')
    const source = Readable.from([Buffer.from('short')])

    const settled: boolean[] = []
    const out = teeStreamToFile({
      finalPath,
      source,
      expectedBytes: 1024,
      onSettled: (ok) => settled.push(ok)
    })

    expect((await consume(out)).toString()).toBe('short')
    await waitForSettled(settled)

    expect(await fs.pathExists(finalPath)).toBe(false)
    expect(await fs.pathExists(`${finalPath}.part`)).toBe(false)
    expect(settled).toEqual([false])
  })

  it('上游中途出错时清掉临时文件', async () => {
    const finalPath = path.join(dir, '44.exhigh.mp3')
    const source = new Readable({
      read() {
        this.push(Buffer.from('abc'))
        this.destroy(new Error('upstream broke'))
      }
    })

    const settled: boolean[] = []
    const out = teeStreamToFile({
      finalPath,
      source,
      expectedBytes: 9,
      onSettled: (ok) => settled.push(ok)
    })
    await expect(consume(out)).rejects.toThrow('upstream broke')
    await waitForSettled(settled)
    expect(settled).toEqual([false])

    expect(await fs.pathExists(finalPath)).toBe(false)
    expect(await fs.pathExists(`${finalPath}.part`)).toBe(false)
  })
})
