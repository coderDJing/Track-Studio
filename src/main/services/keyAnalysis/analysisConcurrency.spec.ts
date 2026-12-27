// Run: pnpm exec vitest run src/main/services/keyAnalysis/analysisConcurrency.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventEmitter } from 'node:events'
import type { AnalysisConcurrencyMode } from '../../../shared/analysisConcurrencyMode'

// 跑真实队列和 worker 池，停在预处理阶段即可观测派发数，无需解码音频。
const mocks = vi.hoisted(() => ({
  cores: 8,
  freeGiB: 16,
  workers: [] as EventEmitter[],
  on: vi.fn<(channel: string, handler: (event: unknown, payload: unknown) => void) => void>(),
  settings: {} as { analysisConcurrencyMode?: AnalysisConcurrencyMode },
  finish: new Map<string, (ready: boolean) => void>()
}))
vi.mock('electron', () => ({ ipcMain: { on: mocks.on } }))
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  availableParallelism: () => mocks.cores,
  freemem: () => mocks.freeGiB * 1024 ** 3
}))
vi.mock('node:worker_threads', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    Worker: class extends EventEmitter {
      constructor() {
        super()
        mocks.workers.push(this)
      }

      async terminate() {
        this.emit('exit', 1)
        return 1
      }
    }
  }
})
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: true } }))
vi.mock('../../store', () => ({ default: { settingConfig: mocks.settings } }))
vi.mock('../../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../../libraryCacheDb', () => ({}))
vi.mock('../mixtapeStemSeparationProbe', () => ({
  probeWindowsGpuAdapters: async () => ({ names: ['Intel UHD', 'NVIDIA GeForce RTX 3070'] })
}))
vi.mock('../analysisLocks', () => ({ isAnalysisLocked: () => false }))
vi.mock('../libraryMerge/mutationGate', () => ({ isLibraryMergeMutationLocked: () => false }))
vi.mock('./workerDispatch', () => ({}))
vi.mock('./audioProbe', () => ({}))
vi.mock('./background', () => ({
  createKeyAnalysisBackground: () => ({
    clearBackgroundTimer: vi.fn(),
    emitBackgroundStatus: vi.fn(),
    touchForeground: vi.fn(),
    scheduleBackgroundScan: vi.fn(),
    isEnabled: () => true,
    canUseAggressiveConcurrency: () => true
  })
}))
vi.mock('./persistence', () => ({
  createKeyAnalysisPersistence: () => ({
    prepareJob: ({ filePath }: { filePath: string }) =>
      new Promise<boolean>((resolve) => mocks.finish.set(filePath, resolve))
  })
}))

let queue: typeof import('../keyAnalysisQueue')
const running = () => queue.getKeyAnalysisDiagnosticSnapshot()?.jobs.length
const files = ['1.wav', '2.wav', '3.wav', '4.wav', '5.wav', '6.wav']
const keyOnly = { analysisTargets: { key: true } }
const report = (deviceMemory: unknown, worker = mocks.workers[0]) =>
  worker.emit('message', { type: 'beat-this-memory', deviceMemory })
const cuda = (freeGiB: number) =>
  report({
    device: 'cuda',
    freeBytes: freeGiB * 1024 ** 3,
    totalBytes: 16 * 1024 ** 3
  })
const finish = async (...paths: string[]) => {
  for (const file of paths) {
    const resolve = mocks.finish.get(file)
    if (!resolve) throw new Error('Track has not started: ' + file)
    resolve(false)
    await Promise.resolve()
  }
}

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  mocks.finish.clear()
  mocks.on.mockClear()
  mocks.cores = 4
  mocks.freeGiB = 16
  mocks.workers.length = 0
  mocks.settings.analysisConcurrencyMode = 'performance'
  queue = await import('../keyAnalysisQueue')
})
afterEach(() => {
  vi.useRealTimers()
})

describe('manual track analysis concurrency', () => {
  it.runIf(process.platform === 'win32')(
    'warns about a missing CUDA runtime even if the dialog closed before detection',
    async () => {
      const progress = vi.fn()
      queue.keyAnalysisEvents.on('manual-batch-progress', progress)
      queue.enqueueManualKeyAnalysisBatch(files)
      const message = {
        type: 'beat-this-memory',
        deviceMemory: { device: 'cpu' },
        cpuReason: 'noAccelerator'
      }
      const detailed = new Promise<void>((resolve) => {
        queue.keyAnalysisEvents.on('manual-batch-progress', (event) => {
          if (event.analysisDevices?.[0]?.name) resolve()
        })
      })
      mocks.workers[0].emit('message', message)
      await detailed
      const count = progress.mock.calls.length
      mocks.workers[0].emit('message', message)
      expect(progress).toHaveBeenCalledTimes(count)
      expect(progress).toHaveBeenLastCalledWith(
        expect.objectContaining({
          analysisDevices: [
            { backend: 'cpu', name: 'NVIDIA GeForce RTX 3070', reason: 'cudaMissing' }
          ]
        })
      )
    }
  )

  it.each(['normal', 'dynamic'] as const)(
    'reports actual devices once per %s batch',
    (analysisGridMode) => {
      const progress = vi.fn()
      queue.keyAnalysisEvents.on('manual-batch-progress', progress)
      const { batchId } = queue.enqueueManualKeyAnalysisBatch(files, { analysisGridMode })
      progress.mockClear()
      const gpu = { device: 'cuda', name: 'NVIDIA GeForce RTX 3070' }
      report(gpu)
      report(gpu)
      expect(progress).toHaveBeenCalledTimes(1)
      expect(progress).toHaveBeenCalledWith(
        expect.objectContaining({
          id: batchId,
          analysisDevices: [{ backend: 'cuda', name: gpu.name }]
        })
      )
      mocks.workers[0].emit('message', {
        type: 'beat-this-memory',
        deviceMemory: { device: 'cpu' },
        cpuReason: 'cudaUnavailable'
      })
      expect(progress).toHaveBeenLastCalledWith(
        expect.objectContaining({
          id: batchId,
          analysisDevices: [
            { backend: 'cuda', name: gpu.name },
            { backend: 'cpu', reason: 'cudaUnavailable' }
          ]
        })
      )
      queue.keyAnalysisEvents.off('manual-batch-progress', progress)
    }
  )

  it.each([
    [2, 2],
    [5, 5],
    [6, 6],
    [7, 6],
    [8, 6],
    [32, 6]
  ])('性能优先在 %i 个可用逻辑核心上同时分析 %i 首', (cores, expected) => {
    mocks.cores = cores
    queue.enqueueManualKeyAnalysisBatch(files, keyOnly)
    expect(running()).toBe(expected)
  })

  it('旧配置默认流畅优先，切换模式时所有批次共享额度，降档不打断当前曲目', async () => {
    delete mocks.settings.analysisConcurrencyMode
    queue.enqueueManualKeyAnalysisBatch(files.slice(0, 3), keyOnly)
    expect(running()).toBe(2)
    mocks.settings.analysisConcurrencyMode = 'performance'
    queue.enqueueManualKeyAnalysisBatch(files.slice(3), keyOnly)
    expect(running()).toBe(4)
    mocks.settings.analysisConcurrencyMode = 'smooth'
    queue.enqueueManualKeyAnalysisBatch(['7.wav'])
    expect(running()).toBe(4)
    await finish('1.wav', '2.wav', '3.wav')
    expect(running()).toBe(2)
    expect(mocks.finish.has('5.wav')).toBe(true)
    expect(mocks.finish.has('6.wav')).toBe(false)
  })

  it('流畅优先播放和连续切歌时只派发一首，最后一次操作冷却后恢复并发', async () => {
    mocks.settings.analysisConcurrencyMode = 'smooth'
    queue.notifyPlaybackStateChange(true)
    queue.enqueueManualKeyAnalysisBatch(files, keyOnly)
    expect(running()).toBe(1)
    queue.notifyTransportActivity()
    queue.notifyPlaybackStateChange(false)
    vi.advanceTimersByTime(4000)
    queue.notifyTransportActivity()
    vi.advanceTimersByTime(4999)
    expect(running()).toBe(1)
    vi.advanceTimersByTime(20)
    expect(running()).toBe(2)
    queue.notifyPlaybackStateChange(true)
    await finish('1.wav', '2.wav', '3.wav', '4.wav')
    expect(running()).toBe(1)
  })

  it('按剩余曲目数分配，结束后后台分析保持单路', async () => {
    queue.enqueueManualKeyAnalysisBatch(files.slice(0, 2), keyOnly)
    expect(queue.getKeyAnalysisDiagnosticSnapshot()?.workerCount).toBe(2)
    await finish('1.wav', '2.wav')
    queue.enqueueKeyAnalysisList(files.slice(2), 'background')
    expect(queue.getKeyAnalysisDiagnosticSnapshot()?.workerCount).toBe(1)
    expect(running()).toBe(1)
  })

  it('普通播放器与横向浏览互不覆盖，手动跳转和加载曲目都会延迟提速', async () => {
    mocks.settings.analysisConcurrencyMode = 'smooth'
    const { registerPlaybackForegroundActivityHandlers } =
      await import('../playbackForegroundActivity')
    registerPlaybackForegroundActivityHandlers({
      onPlaybackChange: queue.refreshKeyAnalysisConcurrency,
      onTransportActivity: queue.notifyTransportActivity
    })
    const handler = mocks.on.mock.calls.find(([name]) => name === 'player:foreground-activity')?.[1]
    if (!handler) throw new Error('Missing player activity handler')
    const send = (state: string) => handler({}, { state, source: 'main-player', filePath: 'a.wav' })
    send('play')
    queue.enqueueManualKeyAnalysisBatch(files, keyOnly)
    queue.notifyPlaybackStateChange(true)
    queue.notifyPlaybackStateChange(false)
    expect(running()).toBe(1)
    send('seek')
    send('pause')
    vi.advanceTimersByTime(4000)
    send('start')
    send('end')
    vi.advanceTimersByTime(4000)
    expect(running()).toBe(1)
    vi.advanceTimersByTime(1100)
    expect(running()).toBe(2)
    send('play')
    await finish('1.wav', '2.wav', '3.wav')
    expect(running()).toBe(1)
    send('pause')
    expect(running()).toBe(2)
  })

  it('性能优先播放、跳转、切歌均不减速，超过四首也继续派发', async () => {
    mocks.cores = 16
    const { registerPlaybackForegroundActivityHandlers } =
      await import('../playbackForegroundActivity')
    registerPlaybackForegroundActivityHandlers({
      onPlaybackChange: queue.refreshKeyAnalysisConcurrency,
      onTransportActivity: queue.notifyTransportActivity
    })
    const handler = mocks.on.mock.calls.find(([name]) => name === 'player:foreground-activity')?.[1]
    if (!handler) throw new Error('Missing player activity handler')
    handler({}, { state: 'play', source: 'main-player', filePath: 'a.wav' })
    queue.notifyPlaybackStateChange(true)
    queue.enqueueManualKeyAnalysisBatch([...files, '7.wav', '8.wav'])
    cuda(12)
    expect(running()).toBe(8)
    queue.notifyTransportActivity()
    handler({}, { state: 'seek', source: 'main-player', filePath: 'a.wav' })
    await finish('8.wav')
    expect(running()).toBe(7)
    expect(queue.getKeyAnalysisDiagnosticSnapshot()?.workerCount).toBe(7)
  })

  it('流畅优先跨批次只扫描一首 Dynamic，其他位置可分析普通曲目', async () => {
    mocks.settings.analysisConcurrencyMode = 'smooth'
    queue.enqueueManualKeyAnalysisBatch(files.slice(0, 3), { analysisGridMode: 'dynamic' })
    queue.enqueueManualKeyAnalysisBatch(['7.wav', '8.wav'], { analysisGridMode: 'dynamic' })
    cuda(12)
    expect(running()).toBe(1)
    expect(queue.getKeyAnalysisDiagnosticSnapshot()?.workerCount).toBe(1)
    queue.enqueueManualKeyAnalysisBatch(files.slice(3), { analysisGridMode: 'normal' })
    expect([...mocks.finish.keys()]).toEqual(['1.wav', '4.wav'])
    await finish('4.wav')
    expect([...mocks.finish.keys()]).toEqual(['1.wav', '4.wav', '5.wav'])
    await finish('1.wav')
    expect(mocks.finish.has('2.wav')).toBe(true)
    expect(mocks.finish.has('7.wav')).toBe(false)
  })

  it('性能优先 Dynamic 播放时也按资源扩容，切回流畅优先后等待已有扫描完成', async () => {
    mocks.cores = 8
    queue.notifyPlaybackStateChange(true)
    queue.enqueueManualKeyAnalysisBatch(files, { analysisGridMode: 'dynamic' })
    expect(running()).toBe(1)
    cuda(12)
    expect(running()).toBe(6)
    queue.notifyPlaybackStateChange(false)
    mocks.settings.analysisConcurrencyMode = 'smooth'
    queue.enqueueManualKeyAnalysisBatch(['7.wav', '8.wav'], { analysisGridMode: 'dynamic' })
    expect(running()).toBe(6)
    await finish('1.wav', '2.wav', '3.wav', '4.wav', '5.wav')
    expect(running()).toBe(1)
    expect(mocks.finish.has('7.wav')).toBe(false)
    await finish('6.wav')
    expect(mocks.finish.has('7.wav')).toBe(true)
    expect(mocks.finish.has('8.wav')).toBe(false)
  })

  it('Dynamic 和 Normal 共用显存额度，性能优先切换时可继续调高并发', async () => {
    mocks.settings.analysisConcurrencyMode = 'smooth'
    queue.enqueueManualKeyAnalysisBatch(files.slice(0, 3), { analysisGridMode: 'dynamic' })
    mocks.settings.analysisConcurrencyMode = 'performance'
    queue.enqueueManualKeyAnalysisBatch(files.slice(3), { analysisGridMode: 'normal' })
    cuda(1.9)
    expect(running()).toBe(2)
    expect([...mocks.finish.keys()]).toEqual(['1.wav', '2.wav'])
    cuda(8)
    expect([...mocks.finish.keys()]).toEqual(['1.wav', '2.wav', '3.wav', '4.wav'])
    cuda(0.3)
    await finish('4.wav', '3.wav', '2.wav')
    expect(running()).toBe(1)
    cuda(8)
    expect(running()).toBe(3)
  })

  it('长批 Dynamic 根据完成速度超过起始并发，取消后释放所有名额', async () => {
    mocks.cores = 16
    const paths = Array.from({ length: 80 }, (_, i) => `dynamic-${i}.wav`)
    const { batchId } = queue.enqueueManualKeyAnalysisBatch(paths, { analysisGridMode: 'dynamic' })
    cuda(12)
    expect(running()).toBe(4)
    for (const file of paths.slice(0, 8)) {
      vi.advanceTimersByTime(400)
      await finish(file)
      queue.keyAnalysisEvents.emit('analysis-manual-sample')
    }
    expect(running()).toBe(7)
    await queue.cancelManualKeyAnalysisBatch(batchId)
    expect(running()).toBe(0)
    expect(queue.getKeyAnalysisDiagnosticSnapshot()?.workerCount).toBe(1)
    queue.enqueueManualKeyAnalysisBatch(files, { analysisGridMode: 'dynamic' })
    expect(running()).toBe(1)
  })

  it('只分析波形时不受 Dynamic 全曲网格限制', () => {
    queue.enqueueManualKeyAnalysisBatch(files, {
      analysisGridMode: 'dynamic',
      analysisTargets: { waveform: true }
    })
    expect(running()).toBe(4)
  })

  it('首次加载模型前只跑一首，显存不足时等待正在跑的曲目完成，恢复后继续提速', async () => {
    queue.enqueueManualKeyAnalysisBatch(files)
    expect(running()).toBe(1)
    cuda(12)
    expect(running()).toBe(4)
    cuda(0.3)
    expect(running()).toBe(4)
    await finish('2.wav', '3.wav', '4.wav')
    expect(running()).toBe(1)
    expect(mocks.finish.has('5.wav')).toBe(false)
    cuda(1.9)
    expect(running()).toBe(2)
    cuda(2.6)
    expect(running()).toBe(3)
    queue.enqueueManualKeyAnalysisBatch(['7.wav', '8.wav'])
    cuda(4)
    expect(running()).toBe(4)
  })

  it('能量和 BPM 共用显存额度，混合队列可跳过等待的网格任务分析调性', () => {
    queue.enqueueManualKeyAnalysisBatch(files.slice(0, 3), { analysisTargets: { energy: true } })
    cuda(0.5)
    queue.enqueueManualKeyAnalysisBatch(files.slice(3), keyOnly)
    expect([...mocks.finish.keys()]).toEqual(['1.wav', '4.wav', '5.wav', '6.wav'])
  })

  it('同一补缺批次按每首曲目的目标分配网格额度', async () => {
    const key = { key: true, bpm: false, waveform: false, energy: false, structure: false }
    const grid = { ...key, key: false, bpm: true }
    queue.enqueueManualKeyAnalysisBatch(files, {
      analysisTargetsByFile: [grid, grid, grid, key, key, key]
    })
    cuda(0.5)
    expect([...mocks.finish.keys()]).toEqual(['1.wav', '4.wav', '5.wav', '6.wav'])
    await finish('1.wav', '4.wav')
    expect(mocks.finish.has('2.wav')).toBe(true)
    expect(mocks.finish.has('3.wav')).toBe(false)
  })

  it('根据系统可用内存定期收放，已加载的模型不重复扣预算', async () => {
    mocks.freeGiB = 3
    queue.enqueueManualKeyAnalysisBatch([...files, '7.wav', '8.wav'])
    cuda(12)
    expect(running()).toBe(1)
    mocks.freeGiB = 8
    vi.advanceTimersByTime(2000)
    expect(running()).toBe(4)
    mocks.freeGiB = 3.4
    cuda(1.8)
    await finish('4.wav')
    expect(running()).toBe(4)
    mocks.freeGiB = 0.9
    cuda(0.3)
    vi.advanceTimersByTime(2000)
    await finish('2.wav', '3.wav', '5.wav')
    expect(running()).toBe(1)
    mocks.freeGiB = 16
    vi.advanceTimersByTime(2000)
    expect(running()).toBe(1)
    cuda(10)
    expect(running()).toBe(4)
  })

  it('CPU 推理不受显存限制，批次结束后停止采样并丢弃读数', async () => {
    queue.enqueueManualKeyAnalysisBatch(files.slice(0, 3))
    report({ device: 'cpu' })
    expect(running()).toBe(3)
    await finish('1.wav', '2.wav', '3.wav')
    expect(vi.getTimerCount()).toBe(0)
    queue.enqueueManualKeyAnalysisBatch(files.slice(3))
    expect(running()).toBe(1)
  })

  it('计数器不可用时保守限制，异常或过期读数不用于扩容', async () => {
    queue.enqueueManualKeyAnalysisBatch(files)
    report({ device: 'cuda', freeBytes: Infinity, totalBytes: 8192 })
    expect(running()).toBe(1)
    report({ device: 'directml' })
    expect(running()).toBe(2)
    cuda(8)
    expect(running()).toBe(4)
    vi.advanceTimersByTime(30_000)
    await finish('2.wav', '3.wav', '4.wav')
    expect(running()).toBe(1)
  })

  it('流畅优先维持原有并发，不开启性能模式采样', () => {
    mocks.settings.analysisConcurrencyMode = 'smooth'
    mocks.freeGiB = 1
    queue.enqueueManualKeyAnalysisBatch(files)
    cuda(0.1)
    expect(running()).toBe(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('大批次实测速度上升就继续加量，下降时缩小范围，最终保留更快的档位', async () => {
    mocks.cores = 16
    const { AnalysisResourceBudget } = await import('./analysisResources')
    const budget = new AnalysisResourceBudget()
    const current = () => budget.resolve(200, 0).workers
    const complete = (count: number, interval: number) => {
      for (let i = 0; i < count; i++) {
        vi.advanceTimersByTime(interval)
        budget.recordCompletion()
        current()
      }
    }
    expect(current()).toBe(4)
    complete(4, 5000)
    expect(current()).toBe(4)
    complete(4, 1000)
    expect(current()).toBe(7)
    complete(14, 700)
    expect(current()).toBe(12)
    complete(24, 800)
    expect(current()).toBe(9)
    complete(18, 600)
    expect(current()).toBe(10)
    complete(20, 900)
    expect(current()).toBe(9)
    complete(20, 500)
    expect(current()).toBe(9)
    vi.advanceTimersByTime(60_000)
    complete(18, 500)
    expect(current()).toBeGreaterThan(9)
  })

  it('内存只允许部分扩容时仍与上个速度比较，忽略跳过的曲目', async () => {
    mocks.cores = 16
    const paths = Array.from({ length: 120 }, (_, i) => `${i}.wav`)
    queue.enqueueManualKeyAnalysisBatch(paths, keyOnly)
    expect(running()).toBe(4)
    await finish(...paths.slice(0, 10))
    expect(running()).toBe(4)
    mocks.freeGiB = 2
    const succeed = (count: number, interval: number) => {
      for (let i = 0; i < count; i++) {
        vi.advanceTimersByTime(interval)
        queue.keyAnalysisEvents.emit('analysis-manual-sample')
      }
    }
    succeed(8, 500)
    expect(running()).toBe(6)
    succeed(12, 700)
    await finish('15.wav')
    expect(running()).toBe(5)
    succeed(10, 800)
    await finish('14.wav')
    expect(running()).toBe(4)
  })
})
