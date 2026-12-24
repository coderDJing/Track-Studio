// Run: pnpm exec vitest run src/main/services/mixtapeFileFallback.spec.ts
import { expect, it, vi } from 'vitest'
import { resolveMixtapeFilePathWithFallback } from './mixtapeFileFallback'

const mocks = vi.hoisted(() => ({ stat: vi.fn(), resolveMissing: vi.fn() }))
vi.mock('node:fs/promises', () => ({ default: { stat: mocks.stat } }))
vi.mock('../mixtapeDb', () => ({}))
vi.mock('../mixtapeStemDb', () => ({}))
vi.mock('./libraryStemAssetStorage', () => ({}))
vi.mock('../recycleBinService', () => ({ resolveMissingMixtapeFilePath: mocks.resolveMissing }))

it('only searches for a replacement after a confirmed missing file', async () => {
  const denied = Object.assign(new Error('denied'), { code: 'EACCES' })
  mocks.stat.mockRejectedValueOnce(denied)
  await expect(resolveMixtapeFilePathWithFallback('track', 'raw-waveform')).rejects.toBe(denied)
  expect(mocks.resolveMissing).not.toHaveBeenCalled()
  mocks.stat.mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'ENOENT' }))
  await expect(resolveMixtapeFilePathWithFallback('track', 'waveform')).resolves.toBeNull()
  expect(mocks.resolveMissing).toHaveBeenCalledWith('track')
})
