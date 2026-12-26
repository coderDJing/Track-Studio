// Run: pnpm exec vitest run src/main/ipc/keyAnalysisHandlers.spec.ts
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ManualAnalysisTargets } from '../../shared/trackReanalysisSelection'
import { registerKeyAnalysisHandlers } from './keyAnalysisHandlers'
import {
  cancelManualKeyAnalysisBatch,
  getManualKeyAnalysisPendingFilePaths,
  keyAnalysisEvents
} from '../services/keyAnalysisQueue'

type BatchResult = { batchId: string; queued: number; blocked?: boolean }
type Submit = (event: unknown, payload: Record<string, unknown>) => BatchResult
let submit: Submit
const mocks = vi.hoisted(() => ({
  enqueue: vi.fn(),
  enqueueList: vi.fn(),
  cancel: vi.fn(),
  locked: vi.fn(),
  recording: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle(channel: string, handler: Submit) {
      if (channel === 'key-analysis:queue-manual-batch') submit = handler
    },
    on: vi.fn()
  }
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../libraryCacheDb', () => ({}))
vi.mock('../libraryDb', () => ({ getLibraryDb: () => null }))
vi.mock('../recordingLibraryService', () => ({ isInRecordingLibraryAbsPath: mocks.recording }))
vi.mock('../services/analysisLocks', () => ({
  analysisLockEvents: { on: vi.fn() },
  isAnalysisLocked: mocks.locked
}))
vi.mock('../services/libraryMerge/runtime', () => ({ isLibraryMergeMutationLocked: () => false }))
vi.mock('../services/libraryMerge/mutationGate', () => ({
  isLibraryMergeMutationLocked: () => false
}))
vi.mock('../services/keyAnalysis/queue', () => ({
  KeyAnalysisQueue: class {
    enqueueList = mocks.enqueueList
    enqueue = mocks.enqueue
    cancelManualBatch = mocks.cancel
    setGlobalConcurrency = vi.fn()
    hasTrackedPath = () => true
  }
}))

const file = (name: string) => path.resolve('fixture', name + '.wav')
const target = (fields: Partial<ManualAnalysisTargets>): ManualAnalysisTargets => ({
  key: false,
  bpm: false,
  waveform: false,
  energy: false,
  structure: false,
  ...fields
})
const key = target({ key: true })
const grid = target({ bpm: true, structure: true })
const wave = target({ waveform: true })
const start = (files: string[], extra: Record<string, unknown> = {}) =>
  submit(
    {},
    {
      analysisAuthority: 'frkb',
      filePaths: files,
      ...extra
    }
  )

beforeAll(() => {
  registerKeyAnalysisHandlers()
  mocks.locked.mockImplementation((filePath: string) => filePath === file('locked'))
  mocks.recording.mockImplementation((filePath: string) => filePath === file('recording'))
})
afterEach(() => vi.clearAllMocks())

describe('manual analysis IPC', () => {
  it('preserves file targets through exclusions and merges repeated paths in a single batch', async () => {
    const first = file('first')
    const second = file('second')
    const running = file('running')
    const previous = start([running], { analysisTargets: key })
    expect(mocks.enqueueList).toHaveBeenCalledWith(
      [running],
      'medium',
      expect.objectContaining({
        manualBatchId: previous.batchId,
        analysisTargets: key
      })
    )
    const progress = vi.fn()
    const ended = vi.fn()
    keyAnalysisEvents.on('manual-batch-progress', progress)
    keyAnalysisEvents.on('manual-batch-end', ended)
    const files = [file('recording'), first, file('locked'), running, second, ' ' + first + ' ']
    const { batchId, queued } = start(files, {
      analysisTargetsByFile: [key, grid, key, key, key, wave]
    })
    try {
      expect(queued).toBe(2)
      expect(progress).toHaveBeenCalledOnce()
      expect(progress).toHaveBeenCalledWith(
        expect.objectContaining({ id: batchId, now: 0, total: 2 })
      )
      expect(mocks.enqueue).toHaveBeenCalledTimes(2)
      expect(mocks.enqueue).toHaveBeenNthCalledWith(
        1,
        first,
        'medium',
        expect.objectContaining({
          manualBatchId: batchId,
          analysisTargets: target({ ...grid, waveform: true }),
          includeStructure: true
        })
      )
      expect(mocks.enqueue).toHaveBeenNthCalledWith(
        2,
        second,
        'medium',
        expect.objectContaining({
          manualBatchId: batchId,
          analysisTargets: key,
          includeStructure: false
        })
      )
      // 同一路径的旧后台分析先结束，不能结算延后的手动任务。
      for (const manualBatchIds of [undefined, [], [previous.batchId]]) {
        keyAnalysisEvents.emit('analysis-stage-update', {
          filePath: first,
          stage: 'job-error',
          manualBatchFailed: true,
          manualBatchIds
        })
      }
      expect(getManualKeyAnalysisPendingFilePaths([first, second])).toEqual([first, second])
      keyAnalysisEvents.emit('analysis-job-skipped', { filePath: first, manualBatchIds: [batchId] })
      expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ now: 1, total: 2 }))
      expect(ended).not.toHaveBeenCalled()
      keyAnalysisEvents.emit('analysis-stage-update', {
        filePath: second,
        stage: 'job-done',
        manualBatchIds: [batchId]
      })
      expect(ended).toHaveBeenCalledOnce()
      expect(ended).toHaveBeenCalledWith(
        expect.objectContaining({
          batchId,
          total: 2,
          failed: 0,
          filePaths: [first, second]
        })
      )
    } finally {
      keyAnalysisEvents.off('manual-batch-progress', progress)
      keyAnalysisEvents.off('manual-batch-end', ended)
      await cancelManualKeyAnalysisBatch(previous.batchId)
      await cancelManualKeyAnalysisBatch(batchId)
    }
  })

  it('cancels the per-file batch by its single batch ID', async () => {
    const { batchId } = start([file('a'), file('b')], { analysisTargetsByFile: [wave, key] })
    const end = vi.fn()
    keyAnalysisEvents.once('manual-batch-end', end)
    expect(await cancelManualKeyAnalysisBatch(batchId)).toEqual({ canceled: true })
    expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith(batchId)
    expect(end).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ batchId, canceled: true })
    )
    expect(getManualKeyAnalysisPendingFilePaths()).toEqual([])
  })

  it('rejects malformed requests atomically instead of starting an unrestricted job', () => {
    const files = [file('ok'), file('invalid')]
    const blocked = { batchId: '', queued: 0, blocked: true }
    for (const analysisTargetsByFile of [
      null,
      {},
      [],
      [key],
      [key, key, key],
      [key, undefined],
      [key, {}],
      [key, target({})],
      [key, { bpm: true }],
      [key, { ...key, key: 'true' }],
      [key, { ...grid, unknown: true }]
    ]) {
      expect(start(files, { analysisTargetsByFile })).toEqual(blocked)
    }
    const matrix = { analysisTargetsByFile: [key, grid] }
    expect(start(files, { ...matrix, forceAnalysis: true })).toEqual(blocked)
    expect(start(files, { ...matrix, analysisTargets: wave })).toEqual(blocked)
    expect(start([files[0], 'relative.wav'], matrix)).toEqual(blocked)
    expect(start([files[0], ''], matrix)).toEqual(blocked)
    expect(start([], { analysisTargetsByFile: [] })).toEqual(blocked)
    expect(mocks.enqueue).not.toHaveBeenCalled()
    expect(mocks.enqueueList).not.toHaveBeenCalled()
  })
})
