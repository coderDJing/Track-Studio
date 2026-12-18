import { ipcMain } from 'electron'
import mainWindow from '../window/mainWindow'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import { deduplicateSetPlaylist } from '../services/setListDeduplicate'

type DeduplicateSetListPayload = {
  playlistUuid?: string
  progressId?: string
}

export function registerSetDeduplicateHandlers() {
  ipcMain.handle(
    'setList:deduplicate-by-fingerprint',
    async (_e, payload: DeduplicateSetListPayload) => {
      assertLibraryMergeMutationAllowed()
      const playlistUuid =
        payload && typeof payload === 'object' ? String(payload.playlistUuid || '').trim() : ''
      if (!playlistUuid) {
        throw new Error('缺少有效的 SET 歌单 ID')
      }
      const progressId =
        payload && typeof payload === 'object' && payload.progressId
          ? String(payload.progressId)
          : `set_dedup_${Date.now()}`

      return await deduplicateSetPlaylist({
        playlistUuid,
        progressId,
        onProgress: ({ titleKey, now, total, isInitial }) => {
          if (!mainWindow.instance || mainWindow.instance.isDestroyed()) return
          mainWindow.instance.webContents.send('progressSet', {
            id: progressId,
            titleKey,
            now,
            total,
            isInitial: !!isInitial
          })
        }
      })
    }
  )
}
