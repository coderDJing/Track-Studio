import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { rename, rm, stat } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import store from '../store'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fetchWithSystemProxy } from '../fetchWithSystemProxy'
import { resolveBundledFfmpegPath } from '../ffmpeg'
import { api, assertSession, object, sessionVersion } from './session'
import { createHash } from 'node:crypto'
import { previewCache } from './previewCache'
import { restoreLossless } from './lossless'
import type { AudioTrack } from './catalog'
import type { QqLocalAudio } from '@shared/qqMusic'
import { QqDownloadError } from './downloadIssue'

type Audio = { url: string; expectedBytes: number; format: string; preview: boolean }
type DownloadAudio = Audio & QqLocalAudio & { ekey?: string }
const tickets = new Map<string, { audio: Audio; version: number; expires: number }>()
const execFileAsync = promisify(execFile)

async function resolveAudio(track: AudioTrack, preview: boolean): Promise<Audio | null> {
  const args = new URLSearchParams({
    quality: store.settingConfig?.qqMusicQuality || 'best',
    mediaId: track.mediaId
  })
  if (preview) {
    args.set('quality', '128')
    args.set('preview', '1')
  }
  const response = await api('/getMusicPlay/' + track.mid + '?' + args)
  const entry = object(object(object(response.data).playUrl)[track.mid])
  const source = object(entry.source)
  if (!entry.url || entry.error || typeof entry.url !== 'string') return null
  if (source.kind !== (preview ? 'preview' : 'full')) return null
  const url = new URL(entry.url)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !/(^|\.)(qq\.com|gtimg\.cn|gtimg\.com)$/.test(url.hostname)
  ) {
    throw new Error('QQ 音乐返回了无效的音频地址')
  }
  const quality = String(source.quality || entry.quality || '')
  return {
    url: url.href,
    expectedBytes: track.sizes[quality] || 0,
    format: quality === 'flac' ? 'flac' : 'mp3',
    preview
  }
}
export async function playback(track: AudioTrack) {
  const version = sessionVersion()
  const audio = (await resolveAudio(track, false)) || (await resolveAudio(track, true))
  assertSession(version)
  if (!audio) throw new Error('此曲目在当前账号下无法播放')
  const now = Date.now()
  for (const [key, value] of tickets)
    if (value.expires < now || value.version !== version) tickets.delete(key)
  const key = randomUUID()
  tickets.set(key, { audio, version, expires: now + 30 * 60_000 })
  return { url: 'frkb-preview://qqmusic/' + key, preview: audio.preview }
}
export async function previewResponse(ticket: string, range?: string) {
  const value = tickets.get(ticket)
  if (!value || value.expires < Date.now() || value.version !== sessionVersion())
    return { statusCode: 403 }
  const cacheKey = createHash('sha256')
    .update(JSON.stringify([value.version, value.audio.url, range || '']))
    .digest('hex')
  const cached = previewCache.read(cacheKey)
  if (cached) {
    const { bytes, ...metadata } = cached
    return { ...metadata, data: Readable.from([bytes]) }
  }
  const result = await fetchWithSystemProxy(value.audio.url, {
    headers: range ? { Range: range } : {},
    redirect: 'error'
  })
  if (value.version !== sessionVersion()) {
    await result.body?.cancel().catch(() => undefined)
    return { statusCode: 403 }
  }
  const headers: Record<string, string> = {}
  for (const key of ['accept-ranges', 'content-range']) {
    const v = result.headers.get(key)
    if (v) headers[key] = v
  }
  const metadata = {
    statusCode: result.status,
    headers,
    mimeType: value.audio.format === 'flac' ? 'audio/flac' : 'audio/mpeg'
  }
  if (result.status !== 200 && result.status !== 206) {
    await result.body?.cancel().catch(() => undefined)
    return metadata
  }
  const length = result.headers.get('content-length')
  if (length) headers['content-length'] = length
  if (!result.body) return metadata
  const source = Readable.fromWeb(result.body as Parameters<typeof Readable.fromWeb>[0])
  return { ...metadata, data: previewCache.capture(cacheKey, source, metadata) }
}

async function* downloadSources(track: AudioTrack, version: number): AsyncGenerator<DownloadAudio> {
  const preference = store.settingConfig?.qqMusicQuality || 'best'
  const qualities =
    preference === 'best'
      ? ['mflac', 'flac', '320', '128']
      : preference === 'flac'
        ? ['mflac', 'flac']
        : [preference]
  for (const quality of qualities) {
    const encrypted = quality === 'mflac'
    const expectedBytes = track.sizes[encrypted ? 'flac' : quality]
    if (!expectedBytes) continue
    assertSession(version)
    const grant = await api('/frkb/download-grant', true, false, {
      mid: track.mid,
      mediaId: track.mediaId,
      songType: track.songType,
      quality
    })
    if (!grant.granted) continue
    if (encrypted && (typeof grant.ekey !== 'string' || !grant.ekey)) continue
    if (typeof grant.purl !== 'string') throw new Error('QQ 音乐返回了无效的下载地址')
    let base = typeof grant.base === 'string' ? grant.base : undefined
    // QQ may supply only a signed relative download path. Obtain the CDN origin
    // from the same track, keeping the download authorization and path intact.
    if (!base && !/^https?:\/\//i.test(grant.purl)) {
      const playback = await resolveAudio(track, false)
      if (!playback) throw new Error('QQ 音乐未返回下载服务器')
      base = new URL(playback.url).origin
    }
    const url = new URL(grant.purl, base)
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      !/(^|\.)(qq\.com|gtimg\.cn|gtimg\.com)$/.test(url.hostname)
    )
      throw new Error('QQ 音乐返回了无效的下载地址')
    url.protocol = 'https:'
    yield {
      url: url.href,
      expectedBytes,
      format: encrypted || quality === 'flac' ? 'flac' : 'mp3',
      bitrate: quality === '128' ? 128 : quality === '320' ? 320 : undefined,
      ekey: encrypted && typeof grant.ekey === 'string' ? grant.ekey : undefined,
      preview: false
    }
  }
}

export async function download(track: AudioTrack, directory: string) {
  const version = sessionVersion()
  if (!track.seconds) throw new Error('QQ 音乐未返回整曲时长')
  let granted = false
  for await (const audio of downloadSources(track, version)) {
    assertSession(version)
    granted = true
    const result = await saveDownload(track, directory, audio, version)
    if (result) return result
  }
  throw new QqDownloadError(
    granted ? 'failed' : 'unavailable',
    granted
      ? 'QQ 音乐返回的文件无法按所选音质完整解码'
      : 'QQ 音乐未返回当前账号在所选音质下的整曲下载授权'
  )
}

async function saveDownload(
  track: AudioTrack,
  directory: string,
  audio: DownloadAudio,
  version: number
) {
  const response = await fetchWithSystemProxy(audio.url, { redirect: 'error' })
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel()
    throw new Error('音频下载失败')
  }
  const temp = path.join(directory, randomUUID() + '.part')
  const verifiedInput = audio.ekey ? temp + '.flac' : temp
  const filePath = path.join(directory, track.mid + '.' + audio.format)
  try {
    let received = 0
    const contentLength = Number(response.headers.get('content-length'))
    const expectedBytes =
      audio.ekey && Number.isSafeInteger(contentLength) && contentLength > 0
        ? contentLength
        : audio.expectedBytes
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length
        if (received > expectedBytes) callback(new Error('音频超过上游声明的文件大小'))
        else callback(null, chunk)
      }
    })
    await pipeline(
      Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
      limit,
      createWriteStream(temp, { flags: 'wx' })
    )
    if ((await stat(temp)).size !== expectedBytes) throw new Error('下载文件大小与原曲不符')
    if (audio.ekey && !(await restoreLossless(temp, verifiedInput, audio.ekey, track.seconds)))
      return null
    const decoded = await execFileAsync(
      resolveBundledFfmpegPath(),
      [
        '-nostdin',
        '-v',
        'error',
        '-xerror',
        '-protocol_whitelist',
        'file,pipe',
        '-f',
        audio.format,
        '-i',
        verifiedInput,
        '-map',
        '0:a:0',
        '-progress',
        'pipe:1',
        '-nostats',
        '-f',
        'null',
        '-'
      ],
      { windowsHide: true, timeout: 180_000 }
    ).catch((error: NodeJS.ErrnoException & { killed?: boolean }) => {
      if (typeof error.code === 'number' && !error.killed) return null
      throw error
    })
    if (!decoded) return null
    const times = [...decoded.stdout.matchAll(/^out_time_us=(\d+)/gm)]
    const seconds = Number(times.at(-1)?.[1]) / 1_000_000
    if (!Number.isFinite(seconds) || Math.abs(seconds - track.seconds) > 2) return null
    assertSession(version)
    await rename(verifiedInput, filePath)
    return { filePath, audio: { format: audio.format, bitrate: audio.bitrate } }
  } finally {
    if (verifiedInput !== temp) await rm(verifiedInput, { force: true })
    await rm(temp, { force: true })
  }
}
