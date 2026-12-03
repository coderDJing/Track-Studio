// Run: pnpm exec vitest run src/renderer/src/composables/useFileOpInterruptions.spec.ts
import { expect, it, vi } from 'vitest'
import { useFileOpInterruptions } from './useFileOpInterruptions'

it('keeps the first prompt active and ignores repeated clicks after advancing', () => {
  const send = vi.fn()
  const { current, enqueue, decide } = useFileOpInterruptions(send)
  const item = { batchId: 'first', context: 'importSongs', done: 2, running: 1, pending: 3 }
  enqueue(null, item)
  enqueue(null, { ...item, batchId: 'second', context: 'exportSongs' })
  enqueue(null, item)
  expect(current.value).toEqual(item)
  decide('first', 'resume')
  decide('first', 'resume')
  expect(current.value?.context).toBe('exportSongs')
  decide('second', 'cancel')
  expect(current.value).toBeUndefined()
  expect(send.mock.calls).toEqual([
    ['first', 'resume'],
    ['second', 'cancel']
  ])
})
