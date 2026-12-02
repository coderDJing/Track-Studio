import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fetchWithSystemProxy } from '../fetchWithSystemProxy'
import { api, object } from './session'

const maxBytes = 2 * 1024 * 1024
const isMid = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9]{14}$/.test(value)
type Image = { format: string; data: Buffer; cacheStatus: 'hit' | 'miss' }
const pending = new Map<string, Promise<Image | null>>()
const isJpeg = (bytes: Buffer) =>
  bytes.length >= 4 &&
  bytes.length <= maxBytes &&
  bytes[0] === 255 &&
  bytes[1] === 216 &&
  bytes[2] === 255

export const isQqCoverPath = (key: string) => /^qqmusic-(?:album|song)-cover:/.test(key)

async function readCover(key: string, size: number): Promise<Image | null> {
  const match = /^(qqmusic-(?:song|album)-cover):([A-Za-z0-9]{14})$/.exec(key)
  if (!match) return null
  const [, kind, mid] = match
  const dir = path.join(app.getPath('userData'), 'qq-music-covers')
  const target = path.join(dir, kind + '-' + mid + '-' + size + '.jpg')
  try {
    const data = await readFile(target)
    if (isJpeg(data)) return { format: 'image/jpeg', data, cacheStatus: 'hit' }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  let albumMid = mid
  if (kind === 'qqmusic-song-cover') {
    const response = object((await api('/getSongInfo/' + mid, false)).response)
    const info = object(object(object(response.songinfo).data).track_info)
    const id = object(info.album).mid
    if (!isMid(id)) return null
    albumMid = id
  }
  const url =
    'https://y.gtimg.cn/music/photo_new/T002R' + size + 'x' + size + 'M000' + albumMid + '.jpg'
  const response = await fetchWithSystemProxy(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(10000)
  })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel()
    return null
  }
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(Buffer.from(value))
  }
  const data = Buffer.concat(chunks)
  if (!isJpeg(data)) return null
  await mkdir(dir, { recursive: true })
  const temp = target + '.' + randomUUID()
  try {
    await writeFile(temp, data)
    await rename(temp, target)
  } finally {
    await rm(temp, { force: true })
  }
  return { format: 'image/jpeg', data, cacheStatus: 'miss' }
}

export function tryLoadQqCover(key: string, requestedSize: number) {
  const size = requestedSize <= 100 ? 300 : 500
  const id = key + '/' + size
  const active = pending.get(id)
  if (active) return active
  const request = readCover(key, size).finally(() => pending.delete(id))
  pending.set(id, request)
  return request
}
