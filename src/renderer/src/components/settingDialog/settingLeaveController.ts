import type { SettingBeforeLeaveGuard } from './context'

export type SettingLeaveIntent<Page extends string, Id extends string> =
  { kind: 'close' } | { kind: 'page'; page: Page } | { kind: 'setting'; id: Id }

export function createSettingLeaveController<Page extends string, Id extends string>(
  applyIntent: (intent: SettingLeaveIntent<Page, Id>) => void
) {
  const guards = new Set<SettingBeforeLeaveGuard>()
  let disposed = false
  let inFlight: Promise<boolean> | null = null
  let forceOnError = false
  let pendingIntent: SettingLeaveIntent<Page, Id> | null = null

  const registerGuard = (guard: SettingBeforeLeaveGuard) => {
    guards.add(guard)
    return () => {
      guards.delete(guard)
    }
  }

  const runGuards = async (): Promise<boolean> => {
    try {
      for (const guard of Array.from(guards)) {
        const ok = await guard()
        if (!ok) return false
      }
      return true
    } catch (error) {
      console.error('Failed to flush active setting page before leaving', error)
      return forceOnError
    }
  }

  const request = (intent: SettingLeaveIntent<Page, Id>) => {
    if (disposed) return
    pendingIntent = intent
    if (intent.kind === 'close') forceOnError = true
    if (inFlight) return
    // 先拿到 Promise 再写入 inFlight，并在 then 回调里原子清理；
    // 否则守卫为空时 async 函数会在赋值完成前同步执行 finally，导致 inFlight 永久非空。
    const task = runGuards()
    inFlight = task
    void task.then((canLeave) => {
      if (inFlight !== task) return
      inFlight = null
      forceOnError = false
      const latest = pendingIntent
      pendingIntent = null
      if (disposed || !canLeave || !latest) return
      applyIntent(latest)
    })
  }

  const clearPending = () => {
    pendingIntent = null
  }

  const reset = () => {
    inFlight = null
    forceOnError = false
    pendingIntent = null
  }

  const dispose = () => {
    disposed = true
    reset()
  }

  return {
    registerGuard,
    request,
    clearPending,
    reset,
    dispose,
    isFlushing: () => inFlight !== null
  }
}
