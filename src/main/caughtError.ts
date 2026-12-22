import { createCaughtErrorReporter } from '../shared/caughtError'
import { log } from './log'

export const reportCaughtError = createCaughtErrorReporter((scope, detail) => {
  log.error('[' + scope + ']', detail)
})

export function reportWaveformError(operation: string, error: unknown): null {
  if (error instanceof Error) {
    if (error.message === 'Library changed before cache work started') return null
    if ('code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null
  }
  reportCaughtError('waveform:' + operation, error)
  return null
}
