import { createCaughtErrorReporter } from '../shared/caughtError'
import { log } from './log'

type CacheErrorMessage = { type: 'cache-error'; scope: string; detail: string }
let sendCacheError: ((message: CacheErrorMessage) => void) | undefined

// 缓存 worker 没有 Electron app，由主进程统一追加日志，避免与上报后的原子替换竞争。
export function forwardCacheErrors(send?: (message: CacheErrorMessage) => void) {
  sendCacheError = send
}

export function receiveCacheError(message: unknown): boolean {
  if (
    !message ||
    typeof message !== 'object' ||
    !('type' in message) ||
    message.type !== 'cache-error' ||
    !('scope' in message) ||
    typeof message.scope !== 'string' ||
    !('detail' in message) ||
    typeof message.detail !== 'string'
  )
    return false
  log.error('[' + message.scope + ']', message.detail)
  return true
}

export const reportCaughtError = createCaughtErrorReporter((scope, detail) => {
  if (sendCacheError) return sendCacheError({ type: 'cache-error', scope, detail })
  log.error('[' + scope + ']', detail)
})

export function reportFileError(operation: string, error: unknown): null {
  if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
  reportCaughtError(operation, error)
  return null
}

export function reportWaveformError(operation: string, error: unknown): null {
  if (error instanceof Error) {
    if (error.message === 'Library changed before cache work started') return null
    if ('code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null
  }
  reportCaughtError('waveform:' + operation, error)
  return null
}
