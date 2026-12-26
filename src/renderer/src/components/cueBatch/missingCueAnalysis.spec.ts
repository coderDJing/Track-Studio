// pnpm exec vitest run src/renderer/src/components/cueBatch/missingCueAnalysis.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { unavailablePreview } from '@shared/cueBatch'
import { analyzeMissing, groupMissingAnalysis } from './missingCueAnalysis'

const queue = vi.hoisted(() => vi.fn())
vi.mock('@renderer/utils/manualKeyAnalysis', () => ({ queueManualKeyAnalysisBatch: queue }))
vi.mock('@renderer/utils/analysisLockState', () => ({
  isAnalysisLocked: (path: string) => path === 'locked'
}))
vi.mock('@renderer/stores/runtime', () => ({ useRuntimeStore: () => ({ setting: {} }) }))

let end: (event: unknown, payload: { batchId: string; canceled?: boolean }) => void
const removeListener = vi.fn()
const invoke = vi.fn(async () => ({ canceled: true }))
beforeEach(() => {
  vi.stubGlobal('window', {
    electron: {
      ipcRenderer: {
        on: (_channel: string, listener: typeof end) => {
          end = listener
        },
        removeListener,
        invoke
      }
    }
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
it('skips unchecked tracks across pages but still analyzes tracks without available points', () => {
  const partial = { ...unavailablePreview(), status: 'partial' as const, signature: 'ready' }
  const groups = groupMissingAnalysis(
    [
      { ...partial, index: 4, filePath: 'checked', missing: ['structure'] },
      { ...partial, index: 41, filePath: 'unchecked', missing: ['structure'] },
      {
        ...unavailablePreview(),
        index: 52,
        filePath: 'missing',
        status: 'missing',
        missing: ['grid']
      }
    ],
    new Set([41])
  )
  expect(groups.get('structure')).toEqual(new Set(['checked']))
  expect(groups.get('grid')).toEqual(new Set(['missing']))
})
it('requests only missing fields and ignores locked files, repeats and other analysis batches', async () => {
  const groups = groupMissingAnalysis(
    [
      { ...unavailablePreview(), index: 0, filePath: 'a', missing: ['structure'] },
      { ...unavailablePreview(), index: 1, filePath: 'a', missing: ['structure'] },
      { ...unavailablePreview(), index: 2, filePath: 'locked', missing: ['structure'] },
      { ...unavailablePreview(), index: 3, filePath: 'b', missing: ['grid'] },
      { ...unavailablePreview(), index: 4, filePath: 'c', missing: [] }
    ],
    new Set()
  )
  let next = 0
  queue.mockImplementation(async () => {
    const batchId = String(next++)
    end(null, { batchId: 'other', canceled: true })
    end(null, { batchId })
    return { batchId, queued: 1 }
  })
  expect(await analyzeMissing(groups, new AbortController().signal)).toBe(true)
  expect(queue).toHaveBeenCalledTimes(2)
  expect(queue.mock.calls[0][0]).toEqual(['a'])
  expect(queue.mock.calls[0][3].analysisTargets).toEqual({
    key: false,
    energy: false,
    waveform: false,
    bpm: false,
    structure: true
  })
  expect(queue.mock.calls[1][3].analysisTargets).toMatchObject({ bpm: true, structure: false })
  expect(removeListener).toHaveBeenCalledWith('key-analysis:manual-batch-end', end)
})
it('cancels only its own queue even when closing before the IPC reply', async () => {
  const stop = new AbortController()
  queue.mockImplementation(async () => {
    stop.abort()
    return { batchId: 'active', queued: 1 }
  })
  expect(await analyzeMissing(new Map([['grid', new Set(['a'])]]), stop.signal)).toBe(false)
  expect(invoke).toHaveBeenCalledWith('key-analysis:cancel-manual-batch', 'active')
  expect(removeListener).toHaveBeenCalledOnce()
})
