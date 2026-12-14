import { AsyncLocalStorage } from 'node:async_hooks'
import type { UsbCountedStage, UsbInspectionProgress } from '../../../shared/pioneerUsbSync'

type Listener = (progress: UsbInspectionProgress) => void
const context = new AsyncLocalStorage<Listener>()

// Scope updates to a single IPC invocation, including simultaneous operations on other drives.
export function withUsbProgress<T>(
  listener: Listener,
  task: () => Promise<T>,
  cancelFlag?: Int32Array
) {
  let lastStage = '',
    lastTime = 0
  const update: Listener = (progress) => {
    if (cancelFlag && Atomics.load(cancelFlag, 0)) throw new Error('核对已取消')
    const now = performance.now()
    if (
      'total' in progress &&
      progress.stage === lastStage &&
      progress.completed > 0 &&
      progress.completed < progress.total &&
      now - lastTime < 100
    )
      return
    lastStage = progress.stage
    lastTime = now
    listener(progress)
  }
  return context.run(update, task)
}

export function reportUsbProgress(update: UsbInspectionProgress) {
  context.getStore()?.(update)
}

// Drain in-flight work before cleanup or rollback. Preserve source order for hashes and manifests.
export async function mapUsbFiles<T, R>(
  items: readonly T[],
  stage: UsbCountedStage,
  read: (item: T, index: number) => Promise<R>,
  concurrency = 4,
  progress: Listener = reportUsbProgress
) {
  const total = items.length
  let cursor = 0,
    completed = 0,
    failed = false
  const results = new Array<R>(total)
  if (total) progress({ stage, completed, total })
  async function consume() {
    try {
      while (!failed && cursor < total) {
        const i = cursor++
        results[i] = await read(items[i], i)
        progress({ stage, completed: ++completed, total })
      }
    } catch (error) {
      failed = true
      throw error
    }
  }
  const jobs = await Promise.allSettled(
    Array.from({ length: Math.min(total, concurrency) }, consume)
  )
  for (const job of jobs) if (job.status === 'rejected') throw job.reason
  return results
}
