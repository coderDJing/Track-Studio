// Run: pnpm exec vitest run src/renderer/src/components/settingDialog/usePreviewCacheUsage.spec.ts
import { expect, it, vi } from 'vitest'
import { usePreviewCacheUsage } from './usePreviewCacheUsage'

vi.mock('vue', async (load) => ({
  ...(await load<typeof import('vue')>()),
  onMounted: vi.fn()
}))

it('reports a failed limit change alongside current usage and clears the error on success', async () => {
  const cache = usePreviewCacheUsage(
    async () => 73,
    async () => {}
  )
  const apply = vi
    .fn()
    .mockRejectedValueOnce(new Error('disk error'))
    .mockResolvedValueOnce(undefined)
  await cache.runAndRefresh(apply, 'netease.settings.cacheLimitFailed')
  expect(cache.bytes.value).toBe(73)
  expect(cache.errorKey.value).toBe('netease.settings.cacheLimitFailed')
  await cache.runAndRefresh(apply, 'netease.settings.cacheLimitFailed')
  expect(cache.errorKey.value).toBe('')
})

it('keeps the newer operation result when an earlier clear fails late', async () => {
  let fail!: (error: Error) => void
  const clear = new Promise<void>((_, reject) => {
    fail = reject
  })
  const cache = usePreviewCacheUsage(
    async () => 12,
    () => clear
  )
  const pending = cache.clear()
  await cache.runAndRefresh(async () => {}, 'netease.settings.cacheLimitFailed')
  fail(new Error('late failure'))
  await pending
  expect(cache.errorKey.value).toBe('')
  expect(cache.bytes.value).toBe(12)
  expect(cache.clearing.value).toBe(false)
})
