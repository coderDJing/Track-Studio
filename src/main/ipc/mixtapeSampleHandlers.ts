import {
  commitStudioLibraryOrder,
  type StudioLibraryOrderSetup
} from '../services/mixtapeStudioLibraryOrder'
import { notifyMixtapeProjectRows } from './mixtapeProjectRows'
import { storeMashupPart } from '../services/mixtapeMashupAssets'
import { readStemWindow } from '../services/mixtapeStemWindow'
import { mainFilePathKey } from '../filePathComparison'
import { accessTransitionReviews } from '../mixtapeTransitionReviewDb'
import { listMixtapeItems } from '../mixtapeDb'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import { ipcMain } from 'electron'
import { checkPreparedMashupAudio } from '../services/mashupProjectTracks'
import { log } from '../log'
import { queueUnifiedDisplayWaveforms } from '../services/unifiedDisplayWaveformQueue'
import { queueMixtapeRawWaveforms } from '../services/mixtapeRawWaveformQueue'
import { stat } from 'node:fs/promises'
import { accessMixtapeSampleClips } from '../mixtapeProjectTempoDb'
import {
  importMixtapeStudioSamples,
  readMixtapeSampleDuration
} from '../services/mixtapeStudioSampleAssets'

export function registerMixtapeSampleHandlers() {
  ipcMain.handle(
    'mixtape:transition-reviews',
    (_event, request: Parameters<typeof accessTransitionReviews>[0]) =>
      accessTransitionReviews(request)
  )
  ipcMain.handle('mixtape:audition-stems', async (_event, req) => {
    const data = await readStemWindow(req)
    return req.warm ? true : data
  })
  ipcMain.handle('mixtape:store-mashup-part', (_event, input) => storeMashupPart(input))
  ipcMain.handle(
    'mixtape:sample-clips',
    async (
      _event,
      payload: Parameters<typeof accessMixtapeSampleClips>[0] & {
        importSampleIds?: string[]
        setup?: StudioLibraryOrderSetup
      }
    ) => {
      if (
        payload.setup &&
        (!payload.order ||
          !payload.orderClock ||
          !payload.after ||
          !payload.setup.expectedLayout ||
          !payload.setup.expectedTempo)
      )
        throw Error('MIXTAPE_ORDER_CHANGED')
      if (payload.importSampleIds !== undefined) {
        assertLibraryMergeMutationAllowed()
        if (
          !Array.isArray(payload.importSampleIds) ||
          !payload.importSampleIds.length ||
          payload.importSampleIds.some((id) => typeof id !== 'string' || !id) ||
          payload.order ||
          payload.mixOut ||
          payload.transition ||
          payload.mashupTrack ||
          payload.orderClock ||
          payload.positions?.length
        )
          throw new Error('MIXTAPE_SAMPLE_CLIPS_INVALID')
        return importMixtapeStudioSamples(payload, payload.importSampleIds)
      }
      if (payload.order || payload.mixOut || payload.transition) {
        assertLibraryMergeMutationAllowed()
        const items = listMixtapeItems(payload.playlistId ?? '')
        await Promise.all(
          items.map(async (item) => {
            if (!(await stat(item.filePath)).isFile()) throw new Error('MIXTAPE_ORDER_FILE_MISSING')
          })
        )
        if (payload.mashupTrack?.insert) await checkPreparedMashupAudio(payload.mashupTrack.media)
        assertLibraryMergeMutationAllowed()
        const latest = listMixtapeItems(payload.playlistId ?? '')
        if (
          items.length !== latest.length ||
          latest.some(
            (item, i) =>
              item.id !== items[i].id ||
              mainFilePathKey(item.filePath) !== mainFilePathKey(items[i].filePath)
          )
        )
          throw new Error('MIXTAPE_ORDER_CHANGED')
      }
      const clips = payload.setup
        ? commitStudioLibraryOrder(payload, payload.setup)
        : accessMixtapeSampleClips(payload)
      if (payload.mashupTrack || payload.order || payload.positions?.length || payload.mixOut) {
        try {
          if (payload.mashupTrack?.insert) {
            const { filePath, stems } = payload.mashupTrack.media
            if (stems) queueMixtapeRawWaveforms([filePath])
            else queueUnifiedDisplayWaveforms([filePath])
          }
          notifyMixtapeProjectRows(payload.playlistId, _event.sender)
        } catch (error) {
          log.error('[mixtape] Could not refresh project tracks', error)
        }
      }
      return clips
    }
  )
  ipcMain.handle('mixtape:sample-file-duration', (_event, filePath: string) =>
    readMixtapeSampleDuration(filePath)
  )
}
