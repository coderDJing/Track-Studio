import { ipcMain } from 'electron'
import path from 'node:path'
import {
  detectQuality,
  readQualitySummaries,
  setAudioQualityUpdateSender
} from '../services/audioQualityDetection/cache'
import { log } from '../log'
import type { AudioQualityDetectionResult } from '../../shared/audioQualityDetection'
import { AUDIO_QUALITY_QUERY_LIMIT, type AudioQualityUpdate } from '../../shared/collectionHealth'
import { mainFilePathKey, uniqueMainFilePaths } from '../filePathComparison'
import { isCurrentLibraryDb, type SqliteDatabase } from '../libraryDb'
import mainWindow from '../window/mainWindow'

/** 仅补丁通知，不触发歌单重读。清空队列后才发送，以便切库时丢弃上一库的待发结果。 */
function qualityNotifications() {
  let owner: SqliteDatabase | undefined
  let timer: NodeJS.Timeout | undefined
  const pending = new Map<string, AudioQualityUpdate>()
  return (db: SqliteDatabase, update: AudioQualityUpdate) => {
    if (owner !== db) {
      pending.clear()
      owner = db
    }
    pending.set(mainFilePathKey(update.filePath), update)
    if (timer) return
    timer = setTimeout(() => {
      timer = undefined
      const updates = [...pending.values()]
      pending.clear()
      const current = owner
      owner = undefined
      const target = mainWindow.instance
      if (!current || !isCurrentLibraryDb(current) || !target || target.isDestroyed()) return
      if (target.webContents.isDestroyed()) return
      try {
        target.webContents.send('audio:quality:changed', updates)
      } catch (error) {
        log.error('[audio-quality] cache notification failed', error)
      }
    }, 300)
    timer.unref()
  }
}

export function registerAudioQualityDetectionHandlers() {
  setAudioQualityUpdateSender(qualityNotifications())
  ipcMain.handle(
    'audio:quality:cached',
    async (event, payload?: { filePaths?: unknown }): Promise<AudioQualityUpdate[]> => {
      const paths = payload?.filePaths
      if (
        !Array.isArray(paths) ||
        !paths.length ||
        paths.length > AUDIO_QUALITY_QUERY_LIMIT ||
        !paths.every((p) => typeof p === 'string' && path.isAbsolute(p) && !p.includes('\0'))
      )
        return []
      const requested = uniqueMainFilePaths(paths)
      const summaries = await readQualitySummaries(requested, () => event.sender.isDestroyed())
      return requested.flatMap((filePath) => {
        const quality = summaries.get(mainFilePathKey(filePath))
        return quality ? [{ filePath, quality }] : []
      })
    }
  )
  ipcMain.handle(
    'audio:quality:detect',
    async (_event, payload: unknown): Promise<AudioQualityDetectionResult> => {
      const filePath =
        payload &&
        typeof payload === 'object' &&
        typeof (payload as { filePath?: unknown }).filePath === 'string'
          ? String((payload as { filePath: string }).filePath)
          : typeof payload === 'string'
            ? payload
            : ''
      if (!filePath.trim()) throw new Error('AUDIO_QUALITY_PATH_REQUIRED')
      try {
        return await detectQuality(filePath)
      } catch (error) {
        log.error('[audio-quality] detect failed', {
          filePath,
          error: error instanceof Error ? error.message : String(error)
        })
        throw error
      }
    }
  )
}
