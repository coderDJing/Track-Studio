import { readStemWindow } from '../services/mixtapeStemWindow'
import type { StemWindowRequest } from '../../shared/mixtapeLibraryMatch'
import { ipcMain } from 'electron'
import { startOutputStream, type StreamDestination } from '../services/mixtapeOutputStream'

type Request = {
  id: string
  action: 'open' | 'add' | 'peak' | 'finish' | 'cancel' | 'stem-window'
  window: StemWindowRequest
  destination: StreamDestination
  rate: number
  frames: number
  frame: number
  samples: Float32Array
  limiter: boolean
}
export function registerOutputStreamHandler() {
  type Stream = Awaited<ReturnType<typeof startOutputStream>>
  type Job = {
    id: string
    task: Promise<unknown>
    stream?: Stream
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
      job.task = startOutputStream(req.destination, req.rate, req.frames).then((s) => {
        job.stream = s
      })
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
          return job.stream.add(req.frame, req.samples)
        case 'peak':
          return job.stream.peak()
        case 'finish':
          return job.stream.finish(req.limiter === true)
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
