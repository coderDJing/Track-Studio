import { normalizeAddedAtMs } from '../../shared/songAddedAt'
import { loadSongCacheEntry, upsertSongCacheEntry } from '../libraryCacheDb'
import store from '../store'
import { normalizePlaylistTrackNumber, restoreSongListTrackNumber } from './playlistTrackNumbers'

export type ScreeningOrder = {
  trackNumber?: number
  addedAtMs?: number
}

export async function captureScreeningOrder(
  sourceRoot: string,
  filePath: string,
  suggestedTrackNumber?: number
): Promise<ScreeningOrder> {
  const entry = await loadSongCacheEntry(sourceRoot, filePath)
  // 连续筛歌时，播放器已就地整理了上一首留下的空位，后台曲序可能还未写入。
  return {
    trackNumber:
      normalizePlaylistTrackNumber(suggestedTrackNumber) ??
      normalizePlaylistTrackNumber(entry?.info.playlistTrackNumber),
    addedAtMs: normalizeAddedAtMs(entry?.info.addedAtMs)
  }
}

export async function restoreScreeningOrder(
  sourceRoot: string,
  filePath: string,
  order: ScreeningOrder
): Promise<number> {
  const databaseDir = store.databaseDir
  const number = await restoreSongListTrackNumber(sourceRoot, filePath, order.trackNumber)
  // 移入精选与从回收站恢复都会重写加入时间。只改回这个字段，保留期间新增的分析和 Cue。
  const entry = await loadSongCacheEntry(sourceRoot, filePath)
  if (!entry || databaseDir !== store.databaseDir) throw new Error('原歌单缓存已变化')
  if (entry.info.addedAtMs === order.addedAtMs) return number
  const updated = await upsertSongCacheEntry(sourceRoot, filePath, entry, undefined, {
    shouldPersist: () => databaseDir === store.databaseDir,
    decide: ({ info, size, mtimeMs }) => {
      if (!info || size !== entry.size || mtimeMs !== entry.mtimeMs) return { info: null }
      return { info: { ...info, addedAtMs: order.addedAtMs } }
    }
  })
  if (!updated) throw new Error('未能恢复原歌单加入时间')
  return number
}
