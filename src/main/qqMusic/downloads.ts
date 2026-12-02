import path from 'node:path'
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile
} from 'node:fs/promises'
import store from '../store'
import { object, sessionVersion } from './session'
import { download } from './audio'
import type { AudioTrack } from './catalog'
import type { QqLocalAudio, QqTrack } from '@shared/qqMusic'
import { getQqDownloadRoot } from './downloadPath'

class InvalidDownload extends Error {}
const inFlight = new Map<
  string,
  Promise<{ filePath: string; track: QqTrack; audio: QqLocalAudio }>
>()
const removals = new Map<string, Promise<void>>()
const validId = (mid: string) => /^[a-zA-Z0-9]{14}$/.test(mid)
function root() {
  if (!store.databaseDir) throw new Error('请先打开 FRKB 资料库')
  return getQqDownloadRoot(store.databaseDir)
}
function missing(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
}

async function entry(dir: string, mid: string, withAnalysis = false) {
  if (!validId(mid)) throw new Error('无效的 QQ 音乐曲目')
  const folder = path.join(dir, mid)
  if (!(await lstat(folder)).isDirectory()) throw new Error('无效的下载目录')
  const raw = await readFile(path.join(folder, 'track.json'), 'utf8')
  let metadata: Record<string, unknown>
  try {
    metadata = object(JSON.parse(raw))
  } catch {
    throw new InvalidDownload('QQ 音乐下载记录损坏')
  }
  if (
    metadata.mid !== mid ||
    (metadata.format !== 'flac' && metadata.format !== 'mp3') ||
    typeof metadata.title !== 'string' ||
    typeof metadata.artist !== 'string' ||
    typeof metadata.album !== 'string' ||
    typeof metadata.seconds !== 'number' ||
    !Number.isFinite(metadata.seconds)
  ) {
    throw new InvalidDownload('QQ 音乐下载记录损坏')
  }
  const filePath = path.join(folder, mid + '.' + metadata.format)
  const info = await lstat(filePath)
  if (!info.isFile() || info.size !== metadata.bytes)
    throw new InvalidDownload('QQ 音乐本地文件不完整')
  const audio: QqLocalAudio = { format: metadata.format }
  if (audio.format === 'mp3' && (metadata.bitrate === 128 || metadata.bitrate === 320))
    audio.bitrate = metadata.bitrate
  const track: QqTrack = {
    mid,
    title: metadata.title,
    artist: metadata.artist,
    album: metadata.album,
    albumMid: typeof metadata.albumMid === 'string' ? metadata.albumMid : undefined,
    seconds: metadata.seconds,
    downloaded: true,
    downloadedAtMs:
      typeof metadata.downloadedAtMs === 'number' &&
      Number.isFinite(metadata.downloadedAtMs) &&
      metadata.downloadedAtMs > 0
        ? metadata.downloadedAtMs
        : info.mtimeMs,
    localFilePath: filePath,
    localBytes: info.size,
    localAudio: audio,
    canDownload: true
  }
  if (withAnalysis) {
    const { loadCachedTrackAnalysis } = await import('../netease/analysisHydration')
    track.waveformListRoot = dir
    track.localAnalysis = (await loadCachedTrackAnalysis(dir, filePath, info)) ?? undefined
  }
  return { filePath, track, audio }
}

export const localTrack = (mid: string) => entry(root(), mid)
export async function existingLocalTrack(mid: string) {
  try {
    return await localTrack(mid)
  } catch (error) {
    if (missing(error) || error instanceof InvalidDownload) return null
    throw error
  }
}
export async function downloadedTracks(withAnalysis = false) {
  const dir = root()
  const folders = await readdir(dir, { withFileTypes: true }).catch((error) => {
    if (missing(error)) return []
    throw error
  })
  const result: QqTrack[] = []
  for (const folder of folders) {
    if (folder.isDirectory() && validId(folder.name)) {
      try {
        result.push((await entry(dir, folder.name, withAnalysis)).track)
      } catch (error) {
        if (!missing(error) && !(error instanceof InvalidDownload)) throw error
      }
    }
  }
  return result.sort(
    (a, b) => (b.downloadedAtMs ?? 0) - (a.downloadedAtMs ?? 0) || a.mid.localeCompare(b.mid)
  )
}

export function storeTrack(track: AudioTrack) {
  const dir = root()
  if (!validId(track.mid)) throw new Error('无效的 QQ 音乐曲目')
  const destination = path.join(dir, track.mid)
  const running = inFlight.get(destination)
  if (running) return running
  const previousRemoval = removals.get(destination)
  const promise = (async () => {
    await previousRemoval?.catch(() => {})
    try {
      return await entry(dir, track.mid)
    } catch (error) {
      if (!missing(error) && !(error instanceof InvalidDownload)) throw error
    }
    await mkdir(dir, { recursive: true })
    const staging = await mkdtemp(path.join(dir, '.partial-'))
    try {
      const result = await download(track, staging)
      const bytes = (await stat(result.filePath)).size
      const { format, bitrate } = result.audio
      const { mid, title, artist, album, albumMid, seconds } = track
      await writeFile(
        path.join(staging, 'track.json'),
        JSON.stringify({
          mid,
          title,
          artist,
          album,
          albumMid,
          seconds,
          format,
          bitrate,
          bytes,
          downloadedAtMs: Date.now()
        })
      )
      try {
        await rename(staging, destination)
      } catch (error) {
        if (
          !['EEXIST', 'ENOTEMPTY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '') ||
          !(await lstat(destination)).isDirectory()
        )
          throw error
        // A prior download may have lost its audio. Publish its verified replacement before the index.
        await rename(result.filePath, path.join(destination, mid + '.' + format))
        await rename(path.join(staging, 'track.json'), path.join(destination, 'track.json'))
      }
      return await entry(dir, mid)
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  })().finally(() => {
    if (inFlight.get(destination) === promise) inFlight.delete(destination)
  })
  inFlight.set(destination, promise)
  return promise
}

export const qqMusicViewKey = () => JSON.stringify([store.databaseDir, sessionVersion()])

export function trashQqDownload(mid: string, viewKey = qqMusicViewKey()): Promise<void> {
  const dir = root()
  if (!validId(mid)) throw new Error('无效的 QQ 音乐曲目')
  const folder = path.join(dir, mid)
  const previousWrite = inFlight.get(folder)
  const previousRemoval = removals.get(folder)
  if (!previousWrite && previousRemoval) return previousRemoval
  inFlight.delete(folder)
  const checkLibrary = () => {
    if (viewKey !== qqMusicViewKey()) throw new Error('资料库或 QQ 音乐账号已切换')
  }
  const task = (async () => {
    await previousWrite?.catch(() => {})
    checkLibrary()
    let filePath: string
    try {
      filePath = (await entry(dir, mid)).filePath
    } catch (error) {
      if (missing(error)) return
      throw error
    }
    const [{ protectSetReferencedFilesForDeletion }, { clearTrackCache }, { shell }] =
      await Promise.all([
        import('../ipc/setListHandlers'),
        import('../services/cacheMaintenance'),
        import('electron')
      ])
    checkLibrary()
    const { protectedFiles } = await protectSetReferencedFilesForDeletion([filePath])
    if (protectedFiles.some((file) => !file.success))
      throw new Error('SET 引用的曲目未能转入保管目录，已保留下载')
    checkLibrary()
    await shell.trashItem(folder)
    checkLibrary()
    await clearTrackCache(filePath)
  })().finally(() => {
    if (removals.get(folder) === task) removals.delete(folder)
  })
  removals.set(folder, task)
  return task
}

export async function trashQqDownloads(mids: string[], viewKey = qqMusicViewKey()) {
  const removedMids: string[] = []
  const errors = new Set<string>()
  for (const mid of new Set(mids)) {
    if (viewKey !== qqMusicViewKey()) {
      errors.add('资料库或 QQ 音乐账号已切换')
      break
    }
    try {
      await trashQqDownload(mid, viewKey)
      removedMids.push(mid)
    } catch (error) {
      errors.add(error instanceof Error ? error.message : String(error))
    }
  }
  if (errors.size) return { removedMids, error: [...errors].join('\n') }
}
