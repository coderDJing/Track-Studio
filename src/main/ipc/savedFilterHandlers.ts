import { ipcMain } from 'electron'
import { log } from '../log'
import {
  batchCountSavedFilters,
  type SavedFilterBatchCountPayload
} from '../services/savedFilterTrackCount'

export function registerSavedFilterHandlers() {
  ipcMain.handle(
    'saved-filter:batch-count',
    async (_event, payload?: SavedFilterBatchCountPayload) => {
      if (!payload || typeof payload !== 'object') {
        return { counts: {} }
      }
      try {
        return await batchCountSavedFilters(payload)
      } catch (error) {
        log.error('[saved-filter] batch-count failed', error)
        return { counts: {} }
      }
    }
  )
}
