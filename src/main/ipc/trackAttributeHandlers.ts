import { ipcMain } from 'electron'
import { isValidTrackColorId, isValidTrackRating } from '../../shared/trackAttributes'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import {
  persistSharedSongTrackAttributesBatch,
  type SharedTrackAttributePatch
} from '../services/sharedSongTrackAttributes'

export function registerTrackAttributeHandlers() {
  ipcMain.handle(
    'song:set-track-attributes',
    async (
      _event,
      payload?: {
        entries?: Array<{
          filePath?: string
          rating?: number
          colorId?: number
        }>
      }
    ) => {
      assertLibraryMergeMutationAllowed()
      const rawEntries = Array.isArray(payload?.entries) ? payload.entries : []
      const patches: SharedTrackAttributePatch[] = []
      for (const entry of rawEntries) {
        const filePath = typeof entry?.filePath === 'string' ? entry.filePath.trim() : ''
        if (!filePath) continue
        const hasRating = entry.rating !== undefined
        const hasColor = entry.colorId !== undefined
        if (!hasRating && !hasColor) continue
        if (hasRating && !isValidTrackRating(entry.rating)) {
          throw new Error('评分超出有效范围（0-5）')
        }
        if (hasColor && !isValidTrackColorId(entry.colorId)) {
          throw new Error('颜色标签编号超出有效范围（0-8）')
        }
        patches.push({
          filePath,
          ...(hasRating ? { rating: entry.rating } : {}),
          ...(hasColor ? { colorId: entry.colorId } : {})
        })
      }
      const updated = await persistSharedSongTrackAttributesBatch(patches)
      return { ok: true, updated }
    }
  )
}
