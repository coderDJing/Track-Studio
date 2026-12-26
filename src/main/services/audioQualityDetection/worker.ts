import { Worker } from 'node:worker_threads'
import { resolveMainWorkerPath } from '../../workerPath'
import { ensureExecutableOnMac, resolveBundledFfmpegPath } from '../../ffmpeg'
import type { AudioQualityDetectionResult } from '../../../shared/audioQualityDetection'

type Reply = { result: AudioQualityDetectionResult } | { error: string }
let worker: Worker | undefined
let idleTimer: NodeJS.Timeout | undefined
let queue = Promise.resolve()

async function acquire() {
  clearTimeout(idleTimer)
  if (!worker) {
    const ffmpegPath = resolveBundledFfmpegPath()
    await ensureExecutableOnMac(ffmpegPath)
    const next = new Worker(resolveMainWorkerPath(__dirname, 'audioQualityWorker.js'), {
      workerData: { ffmpegPath }
    })
    const clear = () => {
      if (worker === next) worker = undefined
    }
    next.once('exit', clear)
    next.once('error', clear)
    worker = next
  }
  worker.ref()
  return worker
}

async function measure(
  filePath: string,
  signal?: AbortSignal
): Promise<AudioQualityDetectionResult> {
  signal?.throwIfAborted()
  const active = await acquire()
  try {
    signal?.throwIfAborted()
    return await new Promise<AudioQualityDetectionResult>((resolve, reject) => {
      const cancel = () => active.postMessage(null)
      const detach = () => {
        signal?.removeEventListener('abort', cancel)
        active.off('message', reply)
        active.off('exit', exit)
        active.off('error', fail)
      }
      const fail = (error: unknown) => {
        detach()
        reject(error)
      }
      const exit = (code: number) => fail(new Error('QUALITY_WORKER_EXIT:' + code))
      const reply = (message: Reply) => {
        detach()
        if ('error' in message) reject(new Error(message.error))
        else resolve(message.result)
      }
      signal?.addEventListener('abort', cancel, { once: true })
      active.once('message', reply)
      active.once('error', fail)
      active.once('exit', exit)
      try {
        active.postMessage(filePath)
      } catch (error) {
        fail(error)
      }
    })
  } finally {
    active.unref()
    idleTimer = setTimeout(() => {
      if (worker !== active) return
      worker = undefined
      void active.terminate()
    }, 30_000)
    idleTimer.unref()
  }
}

/** 单曲与全库共享一条队列。每次体检只提交下一首，手动打开的单曲不会等整库完成。 */
export function measureQualityOffThread(filePath: string, signal?: AbortSignal) {
  const result = queue.then(() => measure(filePath, signal))
  queue = result.then(
    () => undefined,
    () => undefined
  )
  return result
}
