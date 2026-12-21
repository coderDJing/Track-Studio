import { mainFilePathKey } from '../filePathComparison'
import { log } from '../log'
import path from 'node:path'
import { copyFile, mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import store from '../store'
import { assertSetCustodyDestination } from '../services/appendSetCustodyItems'
import {
  appendSetItems,
  findSetItemsByFilePath,
  listSetItemsByIds,
  updateSetItemAnalysisSnapshot,
  updateSetItemFilePath
} from '../setListDb'
import { getSetCustodyDirAbs } from '../services/setCustody'
import { transferCopiedTrackAnalysisCaches } from '../netease/importAnalysisTransfer'
import { existingLocalTrack, localTrack, storeTrack } from './downloads'
import { selectedTracks, listAlbums, listPlaylists, listTracks, type AudioTrack } from './catalog'
import { isQqPendingPath } from '@shared/qqMusic'
import { isUnderPath } from '../libraryCacheDb/pathResolvers'
import type { QqSetAppendResult, QqTrack } from '@shared/qqMusic'
import { sessionVersion, assertSession } from './session'
import { getQqDownloadIssue } from './downloadIssue'
const jobs = new Map<string, Promise<{ filePath?: string; error?: string }>>()
export const isQqSetDownloading = (file: string) => jobs.has(store.databaseDir + '|' + file)
type Notify = (playlists: string[]) => void
async function resolveTrack(
  playlist: string,
  mid: string,
  track?: AudioTrack,
  version = sessionVersion()
) {
  const existing = await existingLocalTrack(mid)
  if (existing) return existing
  if (playlist === 'downloaded') return await localTrack(mid)
  assertSession(version)
  if (track) return await storeTrack(track)
  if (playlist.startsWith('album-')) await listAlbums()
  else await listPlaylists()
  await listTracks(playlist)
  assertSession(version)
  const selected = selectedTracks(playlist, [mid])[0]
  if (!selected) throw new Error('当前歌单中找不到这首曲目')
  return await storeTrack(selected)
}
export function fulfillQqSet(
  file: string,
  notify: Notify,
  track?: AudioTrack,
  version = sessionVersion()
) {
  const database = store.databaseDir
  if (!database || !isQqPendingPath(file)) throw new Error('无效的 QQ 音乐 SET 条目')
  const key = database + '|' + file
  const running = jobs.get(key)
  if (running) return running
  const release = () => {
    if (jobs.get(key) === task) jobs.delete(key)
  }
  const task: Promise<{ filePath?: string; error?: string }> = Promise.resolve()
    .then(async () => {
      const [, playlist, mid] = file.split(':')
      let staging = ''
      const assertLibrary = () => {
        if (database !== store.databaseDir) throw new Error('曲库已切换')
      }
      try {
        const pendingRows = findSetItemsByFilePath(file)
        if (!pendingRows.length) throw new Error('SET 条目已移除')
        for (const row of pendingRows) {
          const analysis = JSON.parse(row.analysisJson || '{}')
          if (analysis.neteasePendingStatus !== 'failed') continue
          delete analysis.neteasePendingStatus
          delete analysis.neteasePendingError
          delete analysis.qqMusicDownloadIssue
          updateSetItemAnalysisSnapshot(row.id, analysis)
        }
        notify([...new Set(pendingRows.map((row) => row.playlistUuid))])
        const { filePath } = await resolveTrack(playlist, mid, track, version)
        assertLibrary()
        const root = getSetCustodyDirAbs()
        await mkdir(root, { recursive: true })
        staging = await mkdtemp(path.join(root, 'qqmusic_'))
        const target = path.join(staging, path.basename(filePath))
        await copyFile(filePath, target)
        assertLibrary()
        const rows = findSetItemsByFilePath(file)
        if (!rows.length) throw new Error('SET 条目已移除')
        for (const row of rows) {
          if (!updateSetItemFilePath(row.id, target)) throw new Error('未能更新 SET 条目')
          staging = ''
          const analysis = JSON.parse(row.analysisJson || '{}')
          if (analysis.neteasePendingStatus) {
            delete analysis.neteasePendingStatus
            delete analysis.neteasePendingError
            delete analysis.qqMusicDownloadIssue
            updateSetItemAnalysisSnapshot(row.id, analysis)
          }
        }
        // 后加入的行需要自己的兑现任务，不能等待已经写过条目的这一批。
        release()
        await transferCopiedTrackAnalysisCaches([{ sourcePath: filePath, destPath: target }])
        assertLibrary()
        notify([...new Set(rows.map((row) => row.playlistUuid))])
        return { filePath: target }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (database === store.databaseDir && jobs.get(key) === task) {
          const rows = findSetItemsByFilePath(file)
          for (const row of rows)
            updateSetItemAnalysisSnapshot(row.id, {
              ...JSON.parse(row.analysisJson || '{}'),
              neteasePendingStatus: 'failed',
              neteasePendingError: message,
              qqMusicDownloadIssue: getQqDownloadIssue(error)
            })
          notify([...new Set(rows.map((row) => row.playlistUuid))])
        }
        return { error: message }
      } finally {
        if (staging) await rm(staging, { recursive: true, force: true })
      }
    })
    .finally(release)
  jobs.set(key, task)
  return task
}

export async function resolveQqSetItem(file: string, itemId: string, notify: Notify) {
  if (!isQqPendingPath(file)) throw new Error('无效的 QQ 音乐 SET 条目')
  const database = store.databaseDir
  const mid = file.split(':')[2]
  const readItem = () => {
    if (database !== store.databaseDir) throw new Error('曲库已切换')
    const [row] = listSetItemsByIds([itemId])
    if (!row) throw new Error('SET 条目已移除')
    return row
  }
  let row = readItem()
  if (
    isQqPendingPath(row.filePath) &&
    row.filePath.slice('qqmusic-pending:'.length) === file.slice('qqmusic-pending:'.length)
  ) {
    const result = await fulfillQqSet(file, notify)
    if (!result.filePath) return result
    row = readItem()
  }
  const filePath = path.resolve(database, 'library', row.filePath)
  if (!isUnderPath(getSetCustodyDirAbs(), filePath) || path.parse(filePath).name !== mid) {
    throw new Error('SET 条目已变更')
  }
  if (!(await stat(filePath).catch(() => null))?.isFile()) throw new Error('SET 音频文件不存在')
  if (mainFilePathKey(readItem().filePath) !== mainFilePathKey(row.filePath))
    throw new Error('SET 条目已变更')
  return { filePath }
}

export type QqSetCues = Pick<import('../../types/globals').ISongInfo, 'hotCues' | 'memoryCues'> & {
  mid: string
}

export async function appendQqSet(
  target: string,
  playlist: string,
  mids: string[],
  notify: Notify,
  cues?: QqSetCues[]
): Promise<QqSetAppendResult> {
  const database = store.databaseDir
  const version = sessionVersion()
  await assertSetCustodyDestination(target)
  if (playlist !== 'downloaded') assertSession(version)
  const requested = [...new Set(mids)]
  const online = playlist === 'downloaded' ? [] : selectedTracks(playlist, requested)
  const tracks: QqTrack[] =
    playlist === 'downloaded'
      ? (await Promise.all(requested.map((mid) => existingLocalTrack(mid)))).flatMap((local) =>
          local ? [local.track] : []
        )
      : online
  if (database !== store.databaseDir) throw new Error('曲库已切换')
  const source = new Map(online.map((t) => [t.mid, t]))
  const marks = new Map(Array.isArray(cues) ? cues.map((row) => [row.mid, row]) : [])
  const items = tracks.map((t) => ({
    filePath: 'qqmusic-pending:' + playlist + ':' + t.mid,
    originPlaylistUuid: 'qqmusic:pl:' + playlist,
    originPathSnapshot: 'QQ 音乐',
    analysis: {
      title: t.title,
      artist: t.artist,
      album: t.album,
      durationMs: t.seconds * 1000,
      hotCues: marks.get(t.mid)?.hotCues,
      memoryCues: marks.get(t.mid)?.memoryCues
    }
  }))
  const result: QqSetAppendResult = {
    added: items.length,
    missing: requested.length - items.length,
    addedMids: tracks.map((t) => t.mid)
  }
  if (!items.length) return result
  if (items.some((i) => !isQqPendingPath(i.filePath))) throw new Error('没有可加入 SET 的曲目')
  const rows = appendSetItems(target, items)
  if (rows.length !== items.length) throw new Error('SET 写入失败')
  notify([target])
  void (async () => {
    for (const [index, item] of items.entries()) {
      if (database !== store.databaseDir) return
      await fulfillQqSet(item.filePath, notify, source.get(tracks[index].mid), version)
    }
  })().catch((error) => log.error('[qqmusic] SET 下载失败', error))
  return result
}
