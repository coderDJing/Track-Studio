// Run: pnpm exec vitest run src/main/caughtError.spec.ts
import { expect, it, vi } from 'vitest'
import { reportWaveformError } from './caughtError'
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
