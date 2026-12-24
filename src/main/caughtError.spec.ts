// Run: pnpm exec vitest run src/main/caughtError.spec.ts
import { expect, it, vi } from 'vitest'
import {
  forwardCacheErrors,
  receiveCacheError,
  reportCaughtError,
  reportWaveformError
} from './caughtError'
import { log } from './log'

vi.mock('./log', () => ({ log: { error: vi.fn() } }))

it('keeps cache misses and library switches quiet but reports worker and database errors', () => {
  const report = (error: Error) => reportWaveformError('detail', error)
  expect(report(Object.assign(new Error('missing'), { code: 'ENOENT' }))).toBeNull()
  expect(report(new Error('Library changed before cache work started'))).toBeNull()
  expect(log.error).not.toHaveBeenCalled()

  const worker = new Error('Library cache worker exited (1)')
  for (let i = 0; i < 200; ++i) expect(report(worker)).toBeNull()
  report(Object.assign(new Error('EIO opening /Users/private-fixture/song.mp3'), { code: 'EIO' }))
  expect(log.error).toHaveBeenCalledTimes(2)
  expect(log.error).toHaveBeenCalledWith(
    '[waveform:detail]',
    expect.stringContaining('worker exited')
  )
  expect(log.error).toHaveBeenCalledWith('[waveform:detail]', expect.stringContaining('EIO'))
  expect(JSON.stringify(vi.mocked(log.error).mock.calls)).not.toContain('private-fixture')
})

it('forwards only sanitized worker diagnostics and leaves task responses alone', ({
  onTestFinished
}) => {
  const send = vi.fn()
  vi.mocked(log.error).mockClear()
  forwardCacheErrors(send)
  onTestFinished(() => forwardCacheErrors())
  const failure = Object.assign(new Error('denied /private/song.mp3'), { code: 'EACCES' })
  reportCaughtError('cache-transfer:cover', failure)
  reportCaughtError('cache-transfer:cover', failure)
  expect(send).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(send.mock.calls)).not.toContain('private/song')
  expect(log.error).not.toHaveBeenCalled()
  expect(receiveCacheError({ id: 2, result: null })).toBe(false)
  expect(receiveCacheError(send.mock.calls[0][0])).toBe(true)
  expect(log.error).toHaveBeenCalledWith(
    '[cache-transfer:cover]',
    expect.stringContaining('EACCES')
  )
})
