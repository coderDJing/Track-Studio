// Run: pnpm exec vitest run src/renderer/src/pages/modules/songsArea/composables/useSetHealthCheck.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import { applyAnalysisLocks } from '@renderer/utils/analysisLockState'
import { ensureAnalysisRuntimeForTrackReanalysis } from '@renderer/utils/trackReanalysisRuntimeGate'
import { useSetHealthCheck } from './useSetHealthCheck'

vi.mock('@renderer/stores/runtime', () => ({
  useRuntimeStore: () => ({ setting: { analysisBpmRange: '88-175', analysisGridMode: 'dynamic' } })
}))
vi.mock('@renderer/utils/trackReanalysisRuntimeGate', () => ({
  ensureAnalysisRuntimeForTrackReanalysis: vi.fn()
}))
vi.mock('@renderer/utils/libraryUtils', () => ({ default: {} }))
vi.mock('@renderer/utils/beatGridQualityDisplay', () => ({
  resolveBeatGridQualityBadge: () => null
}))
vi.mock('@renderer/components/analysisBpmRangeDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

const gate = vi.mocked(ensureAnalysisRuntimeForTrackReanalysis)
const file = (id: string) => ({
  setItemId: id,
  filePath: 'D:/set/' + id + '.wav',
  key: '1A',
  energyScore: 55
})
const complete = (id: string) => ({ ...file(id), beatGridStatus: 'no-bpm' })
const result = (scanData: object[], missingWaveformItemIds: string[] = []) => ({
  songListUUID: 'set',
  scanData,
  missingWaveformItemIds
})
const grid = createSongBeatGridMapV2FromFixedGrid({
  bpm: 132,
  downbeatBeatOffset: 0,
  firstBeatMs: 5,
  source: 'manual'
})

const listeners = new Map<string, (event: unknown, payload: unknown) => void>()
const emit = (channel: string, data: object) => listeners.get(channel)?.({}, data)
const end = (extra: object = {}) =>
  emit('key-analysis:manual-batch-end', { batchId: 'ours', ...extra })
const scan = vi.fn()
const pending = vi.fn()
const queue = vi.fn()
const channels: Record<string, (payload: unknown, args: unknown) => unknown> = {
  'setList:load-items': scan,
  'key-analysis:manual-batch-pending': pending,
  'key-analysis:queue-manual-batch': queue
}
const invoke = vi.fn((channel: string, payload: unknown, args: unknown) =>
  channels[channel](payload, args)
)
let scope: ReturnType<typeof effectScope>
let ui: ReturnType<typeof useSetHealthCheck>

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('navigator', { platform: 'Win32' })
  vi.stubGlobal('window', {
    electron: {
      ipcRenderer: {
        invoke,
        on: (channel: string, callback: (event: unknown, payload: unknown) => void) => {
          listeners.set(channel, callback)
          return () => listeners.delete(channel)
        }
      }
    }
  })
  scan.mockResolvedValue(result([file('one')]))
  pending.mockResolvedValue({ filePaths: [] })
  queue.mockResolvedValue({ batchId: 'ours', queued: 1 })
  gate.mockResolvedValue(true)
  scope = effectScope()
  ui = scope.run(() => useSetHealthCheck('set'))!
})
afterEach(() => {
  scope.stop()
  expect(listeners.size).toBe(0)
  applyAnalysisLocks([])
  vi.unstubAllGlobals()
})

describe('one-click SET analysis', () => {
  it('sends one batch with per-file targets, merging repeated paths and excluding unavailable files', async () => {
    applyAnalysisLocks([file('locked').filePath])
    scan.mockResolvedValue(
      result(
        [
          file('one'),
          { ...file('copy'), filePath: 'd:\\SET\\One.wav' },
          { ...complete('key'), key: undefined },
          { ...file('sections'), beatGridMap: grid },
          { ...file('stale'), beatGridMap: grid, energySourceGridSignature: 'previous' },
          file('locked'),
          { ...file('online'), neteasePendingDownload: true },
          { ...file('gone'), fileMissing: true },
          complete('ok'),
          file('pending')
        ],
        ['copy']
      )
    )
    pending.mockResolvedValue({ filePaths: ['d:/set/Pending.wav'] })
    await ui.run()
    expect(ui.fillCount.value).toBe(5)
    await Promise.all([ui.fill(), ui.fill()])
    expect(queue).toHaveBeenCalledOnce()
    expect(queue.mock.calls[0][0]).toMatchObject({
      analysisAuthority: 'frkb',
      analysisGridMode: 'dynamic',
      analysisBpmRangeId: '88-175',
      filePaths: ['one', 'key', 'sections', 'stale'].map((id) => file(id).filePath),
      analysisTargetsByFile: [
        { bpm: true, structure: true, key: false, waveform: true, energy: false },
        { bpm: false, structure: false, key: true, waveform: false, energy: false },
        { bpm: false, structure: true, key: false, waveform: false, energy: false },
        { bpm: false, structure: true, key: false, waveform: false, energy: true }
      ]
    })
    expect(gate).toHaveBeenCalledOnce()
    expect(ui.phase.value).toBe('running')
    expect(scan).toHaveBeenCalledTimes(2)
  })

  it('revalidates files, locks and targets before queueing, with no runtime gate for waveform-only work', async () => {
    scan
      .mockResolvedValueOnce(result([file('one'), file('two'), file('three')]))
      .mockResolvedValue(
        result([complete('one'), complete('two'), file('three'), file('new')], ['one'])
      )
    await ui.run()
    applyAnalysisLocks([file('three').filePath])
    await ui.fill()
    expect(gate).not.toHaveBeenCalled()
    expect(queue.mock.calls[0][0]).toMatchObject({
      filePaths: [file('one').filePath],
      analysisTargetsByFile: [
        { waveform: true, bpm: false, key: false, structure: false, energy: false }
      ]
    })
  })

  it('uses only the submitted batch for progress and rechecks on completion', async () => {
    await ui.run()
    await ui.fill()
    end({ batchId: 'another' })
    emit('progressSet', { id: 'another', now: 1, total: 1 })
    expect(ui.progress.value?.now).toBe(0)
    emit('progressSet', { id: 'ours', now: 1, total: 1 })
    expect(ui.progress.value?.now).toBe(1)
    expect(scan).toHaveBeenCalledTimes(2)
    scan.mockResolvedValue(result([complete('one')]))
    end()
    await vi.waitFor(() => expect(ui.notice.value).toBe('complete'))
    expect(ui.fillCount.value).toBe(0)
    expect(scan).toHaveBeenCalledTimes(3)
    expect(ui.phase.value).toBe('idle')
  })

  it.each([
    [{ canceled: true }, 'canceled'],
    [{ failed: 1 }, 'failed'],
    [{ failed: 0 }, 'remaining']
  ] as const)(
    'handles a terminal event before the IPC reply and checks for remaining gaps %j',
    async (event, notice) => {
      await ui.run()
      queue.mockImplementationOnce(() => {
        end(event)
        end({ batchId: 'other', canceled: !('canceled' in event) })
        return { queued: 1, batchId: 'ours' }
      })
      await ui.fill()
      expect(ui.notice.value).toBe(notice)
      expect(ui.phase.value).toBe('idle')
      expect(ui.report.value?.counts.analysis).toBe(1)
      expect(scan).toHaveBeenCalledTimes(3)
    }
  )

  it('does not queue pending work or request the runtime, then updates when that batch finishes', async () => {
    pending.mockResolvedValue({ filePaths: [file('one').filePath] })
    await ui.run()
    await ui.fill()
    expect(gate).not.toHaveBeenCalled()
    expect(queue).not.toHaveBeenCalled()
    expect(ui.notice.value).toBe('skipped')
    scan.mockResolvedValue(result([complete('one')]))
    end({ batchId: 'before-open', filePaths: [file('one').filePath] })
    await vi.waitFor(() => expect(ui.notice.value).toBe('complete'))
  })

  it('leaves a retry available for missing runtime, submission errors and zero eligible files', async () => {
    await ui.run()
    gate.mockResolvedValueOnce(false)
    await ui.fill()
    expect(ui.notice.value).toBe('runtime')
    expect(queue).not.toHaveBeenCalled()
    queue.mockRejectedValueOnce(new Error('IPC failed'))
    await ui.fill()
    expect(ui.notice.value).toBe('queueFailed')
    queue.mockResolvedValueOnce({ blocked: true, queued: 0, batchId: '' })
    await ui.fill()
    expect(ui.notice.value).toBe('queueFailed')
    queue.mockResolvedValueOnce({ queued: 0, batchId: '' })
    await ui.fill()
    expect(ui.notice.value).toBe('skipped')
    expect(ui.phase.value).toBe('idle')
  })

  it.each(['changed', 'dispose'] as const)(
    'stops before submission after %s',
    async (invalidate) => {
      await ui.run()
      gate.mockImplementationOnce(async () => {
        ui[invalidate]()
        return true
      })
      await ui.fill()
      expect(queue).not.toHaveBeenCalled()
      expect(ui.phase.value).toBe('idle')
      if (invalidate === 'changed') expect(ui.state.value).toBe('changed')
    }
  )

  it('does not claim success if the post-analysis scan fails', async () => {
    await ui.run()
    await ui.fill()
    scan.mockRejectedValueOnce(new Error('read failed'))
    end()
    await vi.waitFor(() => expect(ui.state.value).toBe('failed'))
    expect(ui.report.value).toBeUndefined()
    expect(ui.notice.value).toBeUndefined()
  })

  it('unsubscribes on close without canceling submitted analysis', async () => {
    await ui.run()
    await ui.fill()
    ui.dispose()
    end()
    expect(listeners.size).toBe(0)
    expect(scan).toHaveBeenCalledTimes(2)
    expect(invoke.mock.calls.map(([channel]) => channel)).not.toContain(
      'key-analysis:cancel-manual-batch'
    )
  })
})
