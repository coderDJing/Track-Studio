import { normalizeStudioMaster } from '../../shared/mixtapeStudioMaster'
import { readStemWindow } from '../services/mixtapeStemWindow'
import type { StemWindowRequest } from '../../shared/mixtapeLibraryMatch'
import type { MixtapeStreamDestination } from '../../shared/mixtapeStudioExport'
import type { MixtapeExportBusId } from '../../shared/mixtapeExportBuses'
import { ipcMain } from 'electron'
import { startOutputStream } from '../services/mixtapeOutputStream'
import { rememberStudioExport, resolveStudioExportOrigin } from '../services/mixtapeStudioExports'

type Request = {
  id: string
  action: 'open' | 'add' | 'peak' | 'finish' | 'cancel' | 'stem-window'
  window: StemWindowRequest
  destination: MixtapeStreamDestination
  rate: number
  frames: number
  frame: number
  samples: Float32Array
  bus?: MixtapeExportBusId
  busOnly?: boolean
  limiter: boolean | 'studio'
  studioMaster?: unknown
  offset?: number
  bpm?: number
  tempo?: import('../../shared/mixtapeVst').VstTempo
}
export function registerOutputStreamHandler() {
  type Stream = Awaited<ReturnType<typeof startOutputStream>>
  type Job = {
    id: string
    task: Promise<unknown>
    stream?: Stream
    origin?: ReturnType<typeof resolveStudioExportOrigin>
    chapters?: MixtapeStreamDestination['chapters']
    controller: AbortController
    cancelled: boolean
    close: () => Promise<void>
  }
  const jobs = new Map<number, Job>()
  ipcMain.handle('mixtape:output-stream', async ({ sender }, req: Request) => {
    const owner = sender.id
    if (!req?.id || typeof req.id !== 'string') throw Error('MIXTAPE_INVALID_JOB')
    if (req.action === 'open') {
      if (jobs.has(owner)) throw Error('MIXTAPE_OUTPUT_BUSY')
      const job: Job = {
        controller: new AbortController(),
        id: req.id,
        origin:
          req.destination?.studioProjectId === undefined
            ? undefined
            : resolveStudioExportOrigin(sender, req.destination.studioProjectId),
        chapters: req.destination?.outputFormat === 'wav' ? req.destination.chapters : undefined,
        cancelled: false,
        task: Promise.resolve(),
        close
      }
      const destroyed = () => {
        void close().catch(() => {})
      }
      let closing: Promise<void> | undefined
      function close() {
        if (closing) return closing
        job.cancelled = true
        job.controller.abort()
        job.stream?.abort()
        closing = (async () => {
          try {
            await job.task.catch(() => {})
            await job.stream?.close()
          } finally {
            sender.removeListener('destroyed', destroyed)
            if (jobs.get(owner) === job) jobs.delete(owner)
          }
        })()
        return closing
      }
      jobs.set(owner, job)
      sender.once('destroyed', destroyed)
      job.task = startOutputStream(req.destination, req.rate, req.frames, job.origin?.comment).then(
        (s) => {
          job.stream = s
        }
      )
      try {
        await job.task
        if (job.cancelled) throw Error('mixtape.outputCancelled')
      } catch (err) {
        await close()
        throw err
      }
      return
    }
    const job = jobs.get(owner)
    if (!job || job.id !== req.id) {
      if (req.action === 'cancel') return
      throw Error('MIXTAPE_UNKNOWN_OUTPUT')
    }
    if (req.action === 'cancel') return job.close()
    const task = job.task.then(async () => {
      if (job.cancelled || !job.stream) throw Error('mixtape.outputCancelled')
      switch (req.action) {
        case 'stem-window': {
          if (req.window?.profile !== 'quality' && req.window?.profile !== 'ultra')
            throw Error('MIXTAPE_INVALID_WINDOW_PROFILE')
          const { original: _original, ...stems } = await readStemWindow(
            req.window,
            job.controller.signal
          )
          return stems
        }
        case 'add':
          return job.stream.add(req.frame, req.samples, req.bus, req.busOnly === true)
        case 'peak':
          return job.stream.peak(
            req.studioMaster ? normalizeStudioMaster(req.studioMaster) : undefined,
            req.offset,
            req.bpm,
            req.tempo
          )
        case 'finish': {
          const saved = await job.stream.finish(
            req.limiter === 'studio' ? 'studio' : req.limiter === true,
            req.studioMaster ? normalizeStudioMaster(req.studioMaster) : undefined
          )
          if (job.origin && !job.cancelled)
            await rememberStudioExport(sender, job.id, saved, job.origin, job.chapters)
          return saved
        }
        default:
          throw Error('MIXTAPE_INVALID_ACTION')
      }
    })
    job.task = task
    try {
      return await task
    } finally {
      if (req.action === 'finish') await job.close()
    }
  })
}
