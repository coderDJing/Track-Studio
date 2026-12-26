// pnpm exec vitest run src/renderer/src/composables/orderAudition.spec.ts
import { effectScope, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import { auditionOrderPair, registerDeckReset, registerOrderAudition } from './orderAudition'
import type { ISongInfo } from 'src/types/globals'
const emit = vi.hoisted(() => vi.fn())
vi.mock('@renderer/utils/mitt', () => ({ default: { emit } }))
vi.mock('./horizontalBrowse/horizontalBrowseInteractionTimeline', () => ({
  beginHorizontalBrowseDeckInteraction: vi.fn()
}))
it('waits for the transport reset, loads adjacent tracks and discards stale handoffs', async () => {
  const scope = effectScope()
  let ready!: () => void
  const reset = new Promise<void>((resolve) => {
    ready = resolve
  })
  scope.run(() => {
    registerOrderAudition(async () => true)
    registerDeckReset(reset)
  })
  const pair = ['one', 'two'].map((filePath) => ({ filePath }) as ISongInfo)
  const task = auditionOrderPair('p', pair, () => true)
  await nextTick()
  expect(emit).not.toHaveBeenCalled()
  ready()
  expect(await task).toBe(true)
  expect(emit.mock.calls.map((c) => [c[1].deck, c[1].song.filePath])).toEqual([
    ['top', 'one'],
    ['bottom', 'two']
  ])
  expect(await auditionOrderPair('p', pair, () => false)).toBe(false)
  scope.stop()
  expect(await auditionOrderPair('p', pair, () => true)).toBe(false)
  expect(emit).toHaveBeenCalledTimes(2)
})
