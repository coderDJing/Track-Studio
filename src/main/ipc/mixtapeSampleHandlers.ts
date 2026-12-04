import { prepareMashupTrack } from '../services/prepareMashupTrack'
import { createMashupProject } from '../services/createMashupProject'
import { notifyTree } from '../curatedLibrarySync/applyUiNotify'
import { storeMashupPart } from '../services/mixtapeMashupAssets'
import { findLibraryBackings, libraryStructure } from '../services/mixtapeLibraryMatch'
import { readLibraryBacking, readStemWindow } from '../services/mixtapeStemWindow'
import { accessTransitionReviews } from '../mixtapeTransitionReviewDb'
import { listMixtapeItems } from '../mixtapeDb'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import { ipcMain } from 'electron'
import { isAbsolute } from 'node:path'
import mainWindow from '../window/mainWindow'
import { checkPreparedMashupAudio } from '../services/mashupProjectTracks'
import { log } from '../log'
import { queueUnifiedDisplayWaveforms } from '../services/unifiedDisplayWaveformQueue'
import { queueMixtapeRawWaveforms } from '../services/mixtapeRawWaveformQueue'
import { stat } from 'node:fs/promises'
import { accessMixtapeSampleClips } from '../mixtapeProjectTempoDb'

export function registerMixtapeSampleHandlers() {
  ipcMain.handle(
    'mixtape:prepare-mashup-track',
    (_event, req: Parameters<typeof prepareMashupTrack>[0]) => prepareMashupTrack(req)
  )
  ipcMain.handle(
    'mixtape:transition-reviews',
    (_event, request: Parameters<typeof accessTransitionReviews>[0]) =>
      accessTransitionReviews(request)
  )
  ipcMain.handle('mixtape:audition-stems', async (_event, req) => {
    const data = await readStemWindow(req)
    return req.warm ? true : data
  })
  ipcMain.handle(
    'mixtape:create-mashup-project',
    async (_event, req: Parameters<typeof createMashupProject>[0]) => {
      const project = await createMashupProject(req)
      if (req.tracks?.length) {
        for (const track of req.tracks) {
          if (track.media.stems) queueMixtapeRawWaveforms([track.media.filePath])
          else queueUnifiedDisplayWaveforms([track.media.filePath])
        }
      }
      await notifyTree()
      return project
    }
  )
  ipcMain.handle('mixtape:store-mashup-part', (_event, input) => storeMashupPart(input))
  ipcMain.handle('mixtape:library-structure', (_event, filePath: string) =>
    libraryStructure(filePath)
  )
  const searches = new Map<string, AbortController>()
  ipcMain.handle('mixtape:library-matches', async ({ sender }, req) => {
    const owner = sender.id + (req?.scanVocalEntry ? ':entries' : ':matches')
    searches.get(owner)?.abort()
    if (req?.cancel) return
    const search = new AbortController()
    searches.set(owner, search)
    const cancel = () => search.abort()
    sender.once('destroyed', cancel)
    try {
      let lastProgress = 0
      return await findLibraryBackings(req, search.signal, (event) => {
        const now = Date.now()
        if (now - lastProgress < 150 || search.signal.aborted || sender.isDestroyed()) return
        lastProgress = now
        sender.send('mixtape:library-match-progress', event)
      })
    } catch (error) {
      if (search.signal.aborted) return []
      throw error
    } finally {
      sender.removeListener('destroyed', cancel)
      if (searches.get(owner) === search) searches.delete(owner)
    }
  })
  const backingJobs = new Map<string, AbortController>()
  ipcMain.handle('mixtape:library-backing', async ({ sender }, req) => {
    const owner =
      sender.id + (req?.continuation ? ':continuation' : req?.alternate ? ':alternate' : ':match')
    backingJobs.get(owner)?.abort()
    if (req?.cancel) return
    const job = new AbortController()
    backingJobs.set(owner, job)
    const cancel = () => job.abort()
    sender.once('destroyed', cancel)
    try {
      return await readLibraryBacking(req, job.signal)
    } catch (error) {
      if (job.signal.aborted) return null
      throw error
    } finally {
      sender.removeListener('destroyed', cancel)
      if (backingJobs.get(owner) === job) backingJobs.delete(owner)
    }
  })
  ipcMain.handle(
    'mixtape:sample-clips',
    async (_event, payload: Parameters<typeof accessMixtapeSampleClips>[0]) => {
      if (payload.order || payload.mixOut) {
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
          latest.some((item, i) => item.id !== items[i].id || item.filePath !== items[i].filePath)
        )
          throw new Error('MIXTAPE_ORDER_CHANGED')
      }
      const clips = accessMixtapeSampleClips(payload)
      if (payload.mashupTrack) {
        try {
          if (payload.mashupTrack.insert) {
            const { filePath, stems } = payload.mashupTrack.media
            if (stems) queueMixtapeRawWaveforms([filePath])
            else queueUnifiedDisplayWaveforms([filePath])
          }
          const home = mainWindow.instance
          if (home && !home.isDestroyed())
            home.webContents.send('mixtape:roster-changed', payload.playlistId)
        } catch (error) {
          log.error('[mixtape] Could not refresh inserted track', error)
        }
      }
      return clips
    }
  )
  ipcMain.handle('mixtape:sample-file-duration', async (_event, filePath: string) => {
    if (typeof filePath !== 'string' || !isAbsolute(filePath) || !(await stat(filePath)).isFile())
      throw new Error('MIXTAPE_SAMPLE_INVALID_FILE')
    const { parseFile } = await import('music-metadata')
    const { format } = await parseFile(filePath, { duration: true, skipCovers: true })
    if (!format.duration || !Number.isFinite(format.duration) || !format.numberOfChannels)
      throw new Error('MIXTAPE_SAMPLE_INVALID_AUDIO')
    return format.duration
  })
}
