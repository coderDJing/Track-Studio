import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { KeyAnalysisQueue } from './queue'

const { started, finish } = vi.hoisted(() => ({
  started: [] as string[],
  finish: new Map<string, (ready: boolean) => void>()
}))

vi.mock('@electron-toolkit/utils', () => ({ is: { dev: true } }))
vi.mock('../../store', () => ({ default: { settingConfig: {} } }))
vi.mock('../../log', () => ({ log: { error: vi.fn() } }))
vi.mock('./workerDispatch', () => ({}))
vi.mock('./failureTracker', () => ({
  createKeyAnalysisFailureTracker: () => ({
    cleanupStaleFailures: vi.fn(),
    cleanupStaleProbeCache: vi.fn()
  })
}))
vi.mock('./background', () => ({
  createKeyAnalysisBackground: () => ({
    clearBackgroundTimer: vi.fn(),
    emitBackgroundStatus: vi.fn(),
    touchForeground: vi.fn(),
    canUseAggressiveConcurrency: () => false
  })
}))
vi.mock('./persistence', () => ({
  createKeyAnalysisPersistence: () => ({
    prepareJob: ({ filePath }: { filePath: string }) => {
      started.push(filePath)
      return new Promise<boolean>((resolve) => finish.set(filePath, resolve))
    }
  })
}))
vi.mock('./workerPool', () => ({
  createKeyAnalysisWorkerPool: ({ idle }: { idle: object[] }) => ({
    createWorker: () => {
      const worker = {}
      idle.push(worker)
      return worker
    },
    getReservedWorker: () => null,
    getIdleWorker: () => idle.shift(),
    refreshForegroundWorker: vi.fn(),
    maybePreemptForJob: vi.fn()
  })
}))

beforeEach(() => {
  started.length = 0
  finish.clear()
})

describe('explicit priority in the analysis scheduler', () => {
  it('keeps a waiting job when the player changes tracks after the job was promoted', () => {
    const queue = new KeyAnalysisQueue(1, new EventEmitter())
    queue.enqueue('busy.wav', 'high')
    queue.enqueue('selected.wav', 'low', { focusSlot: 'deck-a' })
    expect(queue.prioritizePending(['selected.wav'], true)).toBe(1)

    queue.enqueue('new-track.wav', 'high', { focusSlot: 'deck-a' })

    expect(queue.prioritizePending(['selected.wav'], false)).toBe(1)
    expect(started).toEqual(['busy.wav'])
  })

  it('keeps a promoted Dynamic job ahead of other Dynamic jobs after waiting for its slot', async () => {
    const queue = new KeyAnalysisQueue(2, new EventEmitter())
    const dynamic = { analysisGridMode: 'dynamic' } as const
    queue.enqueue('dynamic-slot.wav', 'high', dynamic)
    queue.enqueue('worker-slot.wav', 'high')
    queue.enqueue('normal-next.wav', 'high')
    queue.enqueue('ordinary-dynamic.wav', 'high', dynamic)
    queue.enqueue('selected-dynamic.wav', 'low', dynamic)
    expect(queue.prioritizePending(['selected-dynamic.wav'], true)).toBe(1)

    finish.get('worker-slot.wav')?.(false)
    await Promise.resolve()
    expect(started).toEqual(['dynamic-slot.wav', 'worker-slot.wav', 'normal-next.wav'])
    finish.get('dynamic-slot.wav')?.(false)
    await Promise.resolve()
    expect(started[3]).toBe('selected-dynamic.wav')
  })
})
