import type { EventEmitter } from 'node:events'
import type { Worker } from 'node:worker_threads'
import path from 'node:path'
import { isAnalysisLocked } from '../analysisLocks'
import { is } from '@electron-toolkit/utils'
import { createKeyAnalysisBackground, type KeyAnalysisBackground } from './background'
import { createKeyAnalysisPersistence, type KeyAnalysisPersistence } from './persistence'
import { createKeyAnalysisWorkerPool, type KeyAnalysisWorkerPool } from './workerPool'
import { createKeyAnalysisFailureTracker, type KeyAnalysisFailureTracker } from './failureTracker'
import { hasCurrentKeyAnalysisJobOwnership } from './jobOwnership'
import { KeyAnalysisDeferredQueue } from './deferredQueue'
import { selectPendingJobs, promotePendingJobs } from './prioritizePendingJobs'
import { buildKeyAnalysisWorkerMessage } from './workerDispatch'
import { terminateWorkerWithDynamicSidecarCleanup } from './workerTermination'
import { getKeyAnalysisJobDiagnostics } from './diagnostics'
import {
  addManualBatchIdsToJob,
  applyKeyAnalysisIncludeStructureOption,
  applyKeyAnalysisQueueCategory,
  applyKeyAnalysisReRequestOptions,
  applyKeyAnalysisRequestFlags,
  applyKeyAnalysisWaveformOnlyOption,
  applyPendingAnalysisGridModeReRequest,
  isHigherKeyAnalysisPriority,
  narrowKeyAnalysisNeedsForDynamicGrid,
  normalizeKeyAnalysisFocusSlot,
  normalizeManualBatchIds,
  removeManualBatchIdFromJob,
  resolveRequestedAnalysisGridMode,
  type KeyAnalysisEnqueueOptions
} from './queueJobOptions'
import { normalizeKeyAnalysisTargets } from './analysisTargets'
import { KeyAnalysisGridRequestTracker } from './gridRequestTracking'
import { DynamicGridSingleFlight, isDynamicGridHeavyJob } from './dynamicGridScheduler'
import { getEstimatedAnalysisDurationSec, getKeyAnalysisStageTimeoutMs } from './jobTimeoutPolicy'
import { log } from '../../log'
import store from '../../store'
import {
  resolveAnalysisGridMode,
  isAnalysisGridModeSupported
} from '../../../shared/analysisGridMode'
import { normalizeKeyDetectorMode } from '../../../shared/keyDetectorMode'
import { resolveAnalysisBpmRange } from '../../../shared/analysisBpmRange'
import {
  BACKGROUND_MAX_INFLIGHT,
  KEY_ANALYSIS_WORKER_MAX,
  normalizePath,
  type KeyAnalysisAudioProbe,
  type DoneEntry,
  type KeyAnalysisBackgroundStatus,
  type KeyAnalysisFailureRecord,
  type KeyAnalysisJob,
  type KeyAnalysisPreemptionKind,
  type KeyAnalysisPriority,
  type KeyAnalysisProgress,
  type KeyAnalysisQueueCategory,
  type KeyAnalysisRequestFlags
} from './types'

/** 所有手动、可见、播放和后台分析任务共享的全局队列。 */
export class KeyAnalysisQueue {
  private workers: Worker[] = []
  private idle: Worker[] = []
  private foregroundWorker: Worker | null = null
  private pendingHigh: KeyAnalysisJob[] = []
  private pendingMedium: KeyAnalysisJob[] = []
  private pendingLow: KeyAnalysisJob[] = []
  private pendingBackground: KeyAnalysisJob[] = []
  private pendingByPath = new Map<string, KeyAnalysisJob>()
  private activeByPath = new Map<string, KeyAnalysisJob>()
  private deferred = new KeyAnalysisDeferredQueue()
  private busy = new Map<Worker, number>()
  private inFlight = new Map<number, KeyAnalysisJob>()
  private preemptedJobs = new Map<number, KeyAnalysisPreemptionKind>()
  private expectedWorkerTerminations = new WeakMap<Worker, string>()
  private focusPathBySlot = new Map<string, string>()
  private doneByPath = new Map<string, DoneEntry>()
  private failedByPath = new Map<string, KeyAnalysisFailureRecord>()
  private gridRequests = new KeyAnalysisGridRequestTracker()
  private dynamicGridScheduler = new DynamicGridSingleFlight()
  private failureProbeInFlight = new Set<string>()
  private probeCache = new Map<
    string,
    {
      size: number
      mtimeMs: number
      probedAt: number
      probe: KeyAnalysisAudioProbe
    }
  >()
  private jobTimeouts = new Map<number, ReturnType<typeof setTimeout>>()
  private retiringWorkers = new Set<Worker>()
  private nextJobId = 0
  private events: EventEmitter
  private persistence: KeyAnalysisPersistence
  private background: KeyAnalysisBackground
  private workerPool: KeyAnalysisWorkerPool
  private failureTracker: KeyAnalysisFailureTracker
  private globalConcurrencyLimit = 1
  private readonly deferredHelpers = {
    nextJobId: () => ++this.nextJobId,
    isHigherPriority: isHigherKeyAnalysisPriority,
    applyQueueCategory: (job: KeyAnalysisJob, category?: KeyAnalysisQueueCategory) =>
      applyKeyAnalysisQueueCategory(job, category),
    applyWaveformOnlyOption: (job: KeyAnalysisJob, waveformOnly?: boolean) =>
      applyKeyAnalysisWaveformOnlyOption(job, waveformOnly),
    applyIncludeStructureOption: (job: KeyAnalysisJob, includeStructure?: boolean) =>
      applyKeyAnalysisIncludeStructureOption(job, includeStructure),
    applyRequestFlags: (job: KeyAnalysisJob, flags: KeyAnalysisRequestFlags) =>
      applyKeyAnalysisRequestFlags(job, flags),
    addManualBatchIdsToJob: (job: KeyAnalysisJob, batchIds: string[]) =>
      addManualBatchIdsToJob(job, batchIds),
    addFocusSlotToJob: (job: KeyAnalysisJob, focusSlot?: string) =>
      this.addFocusSlotToJob(job, focusSlot),
    removeManualBatchIdFromJob: (job: KeyAnalysisJob, batchId: string) =>
      removeManualBatchIdFromJob(job, batchId),
    isManualOnlyJob: (job: KeyAnalysisJob) => this.isManualOnlyJob(job),
    resolveGridMode: (fallback?: unknown) =>
      resolveAnalysisGridMode(fallback, store.settingConfig?.analysisGridMode),
    nextGridRequestGeneration: (normalizedPath: string) =>
      this.nextGridRequestGeneration(normalizedPath)
  }

  /** workerCount 是所有任务共享的全局并发上限。 */
  constructor(workerCount: number, events: EventEmitter) {
    const count = Math.max(1, Math.min(workerCount, KEY_ANALYSIS_WORKER_MAX))
    this.globalConcurrencyLimit = count
    this.events = events
    this.persistence = createKeyAnalysisPersistence({
      doneByPath: this.doneByPath,
      events
    })
    this.failureTracker = createKeyAnalysisFailureTracker({
      failedByPath: this.failedByPath,
      probeCache: this.probeCache,
      failureProbeInFlight: this.failureProbeInFlight
    })
    this.background = createKeyAnalysisBackground({
      events,
      enqueueList: (filePaths, priority, options) => this.enqueueList(filePaths, priority, options),
      clearPendingBackground: () => this.clearPendingBackground(),
      hasForegroundWork: () => this.hasForegroundWork(),
      isIdle: () => this.isIdle(),
      countBackgroundInFlight: () => this.countBackgroundInFlight(),
      getPendingBackgroundCount: () => this.pendingBackground.length,
      pendingByPath: this.pendingByPath,
      activeByPath: this.activeByPath,
      doneByPath: this.doneByPath,
      persistence: this.persistence
    })
    this.workerPool = createKeyAnalysisWorkerPool({
      workers: this.workers,
      idle: this.idle,
      busy: this.busy,
      inFlight: this.inFlight,
      activeByPath: this.activeByPath,
      preemptedJobs: this.preemptedJobs,
      retiringWorkers: this.retiringWorkers,
      getGlobalConcurrencyLimit: () => this.globalConcurrencyLimit,
      getForegroundWorker: () => this.foregroundWorker,
      setForegroundWorker: (worker) => {
        this.foregroundWorker = worker
      },
      markExpectedWorkerTermination: (worker, reason) => {
        this.markExpectedWorkerTermination(worker, reason)
      },
      clearExpectedWorkerTermination: (worker) => {
        this.clearExpectedWorkerTermination(worker)
      },
      hasExpectedWorkerTermination: (worker) => this.expectedWorkerTerminations.has(worker),
      consumeExpectedWorkerTermination: (worker) => this.consumeExpectedWorkerTermination(worker),
      // 只用于提交资格，不参与 worker 清理/退出判断。
      isCurrentGridRequest: (job) => this.isCurrentGridRequest(job),
      persistence: this.persistence,
      background: this.background,
      enqueue: (filePath, priority, options) => this.enqueue(filePath, priority, options),
      onJobProgress: (worker, job, progress) => this.handleJobProgress(worker, job, progress),
      onJobFailure: (job, reason, detail) =>
        this.failureTracker.recordJobFailure(job, reason, detail),
      onJobSuccess: (job) => this.failureTracker.clearJobFailure(job),
      drain: () => this.drain(),
      events: this.events
    })
    for (let i = 0; i < count; i += 1) {
      this.workers.push(this.workerPool.createWorker())
    }
    this.workerPool.refreshForegroundWorker()
  }

  getBackgroundStatusSnapshot(): KeyAnalysisBackgroundStatus {
    return this.background.getBackgroundStatusSnapshot()
  }

  getDiagnosticSnapshot() {
    return {
      workerCount: this.workers.length,
      pending: this.pendingByPath.size,
      jobs: getKeyAnalysisJobDiagnostics(this.inFlight.values())
    }
  }

  isForegroundBusy(): boolean {
    return this.hasForegroundWork()
  }

  /**
   * Library-merge gate: distinguish real in-flight work (needs user confirm)
   * from pending-only queues that can be dropped silently.
   */
  getLibraryMergeActivity(): {
    inFlight: boolean
    pendingOnly: boolean
    any: boolean
  } {
    const hasInFlightJobs = this.inFlight.size > 0
    const background = this.background.getBackgroundStatusSnapshot()
    const hasProcessing = background.processing > 0
    const hasPendingQueues =
      this.pendingHigh.length > 0 ||
      this.pendingMedium.length > 0 ||
      this.pendingLow.length > 0 ||
      this.pendingBackground.length > 0 ||
      this.deferred.size > 0 ||
      background.pending > 0
    // Scan itself is not a DB writer; treat as pending-side activity.
    const hasScan = background.scanInProgress
    const inFlight = hasInFlightJobs || hasProcessing
    const any = inFlight || hasPendingQueues || hasScan
    return {
      inFlight,
      pendingOnly: !inFlight && any,
      any
    }
  }

  getWorkerCount(): number {
    return this.workers.length
  }

  /** 缩容等待当前任务自然结束；扩容立即补充可复用 worker。 */
  setGlobalConcurrency(targetCount: number) {
    const clamped = Math.max(1, Math.min(targetCount, KEY_ANALYSIS_WORKER_MAX))
    this.globalConcurrencyLimit = clamped
    const current = this.workers.length
    const retiringCount = this.retiringWorkers.size
    const effectiveCurrent = current - retiringCount
    if (clamped === effectiveCurrent) return

    if (clamped > effectiveCurrent) {
      let toAdd = clamped - effectiveCurrent
      for (const worker of Array.from(this.retiringWorkers)) {
        if (toAdd <= 0) break
        if (!this.workers.includes(worker)) {
          this.retiringWorkers.delete(worker)
          continue
        }
        this.retiringWorkers.delete(worker)
        toAdd -= 1
      }
      for (let i = 0; i < toAdd; i += 1) {
        this.workers.push(this.workerPool.createWorker())
      }
      this.workerPool.refreshForegroundWorker()
      this.drain()
      return
    }

    // 缩容：标记多余 worker 为 retiring，等当前 job 完成后自然退出
    const toRemove = effectiveCurrent - clamped
    let removed = 0
    for (let i = this.workers.length - 1; i >= 0 && removed < toRemove; i -= 1) {
      const worker = this.workers[i]
      if (!worker) continue
      if (this.retiringWorkers.has(worker)) continue
      if (this.busy.has(worker)) {
        // worker 正在执行 job，标记为 retiring，job 完成后不再复用
        this.retiringWorkers.add(worker)
        removed += 1
      } else {
        // worker 空闲，直接移除
        this.workers.splice(i, 1)
        const idleIdx = this.idle.indexOf(worker)
        if (idleIdx !== -1) this.idle.splice(idleIdx, 1)
        this.markExpectedWorkerTermination(worker, 'concurrency-downscale')
        void this.terminateWorker(worker, () => {
          this.clearExpectedWorkerTermination(worker)
          this.retiringWorkers.delete(worker)
        })
        removed += 1
      }
    }
    this.workerPool.refreshForegroundWorker()
    this.drain()
  }

  private releaseWorkerAfterSkippedJob(worker: Worker) {
    if (!this.retiringWorkers.has(worker)) {
      if (!this.expectedWorkerTerminations.has(worker) && !this.idle.includes(worker)) {
        this.idle.push(worker)
      }
      return
    }
    this.retiringWorkers.delete(worker)
    const workerIdx = this.workers.indexOf(worker)
    if (workerIdx !== -1) this.workers.splice(workerIdx, 1)
    const idleIdx = this.idle.indexOf(worker)
    if (idleIdx !== -1) this.idle.splice(idleIdx, 1)
    this.markExpectedWorkerTermination(worker, 'concurrency-retire')
    void this.terminateWorker(worker, () => {
      this.clearExpectedWorkerTermination(worker)
    })
    this.workerPool.refreshForegroundWorker()
  }

  private isCurrentWorkerJob(worker: Worker, job: KeyAnalysisJob) {
    return hasCurrentKeyAnalysisJobOwnership(job, {
      terminationExpected: this.expectedWorkerTerminations.has(worker),
      busyJobId: this.busy.get(worker),
      inFlightJob: this.inFlight.get(job.jobId),
      activeJob: this.activeByPath.get(job.normalizedPath)
    })
  }

  private nextGridRequestGeneration(normalizedPath: string): number {
    return this.gridRequests.nextGeneration(normalizedPath)
  }

  /** 主集成交接：读取路径当前网格请求代次，旧代次结果不得提交。 */
  getGridRequestGeneration(normalizedPath: string): number {
    return this.gridRequests.getGeneration(normalizePath(normalizedPath))
  }

  /** 任务仍持有该路径最新网格代次时才算有效。 */
  isCurrentGridRequest(job: KeyAnalysisJob): boolean {
    return this.gridRequests.isCurrent(job)
  }

  startBackgroundSweep() {
    this.background.startBackgroundSweep()
  }

  hasTrackedPath(normalizedPath: string): boolean {
    if (!normalizedPath) return false
    return (
      this.pendingByPath.has(normalizedPath) ||
      this.activeByPath.has(normalizedPath) ||
      this.deferred.has(normalizedPath)
    )
  }

  private isTerminalStage(stage: unknown): stage is 'job-done' | 'job-error' {
    return stage === 'job-done' || stage === 'job-error'
  }

  private emitTerminalStageForManualBatchIds(job: KeyAnalysisJob, batchIds: string[]) {
    if (!batchIds.length || !this.isTerminalStage(job.trace?.lastStage)) return
    this.events.emit('analysis-stage-update', {
      filePath: job.filePath,
      stage: job.trace.lastStage,
      needsKey: job.needsKey,
      needsBpm: job.needsBpm,
      needsWaveform: job.needsWaveform,
      needsEnergy: job.needsEnergy,
      needsStructure: job.needsStructure,
      manualBatchIds: batchIds
    })
  }

  private isManualOnlyJob(job: KeyAnalysisJob): boolean {
    return job.category === 'manual-batch' && !this.hasActiveFocusSlot(job)
  }

  enqueue(
    filePath: string,
    priority: KeyAnalysisPriority,
    options: KeyAnalysisEnqueueOptions = {}
  ) {
    if (!filePath || isAnalysisLocked(filePath)) return
    if (priority === 'background' && !this.background.isEnabled()) return
    this.background.clearBackgroundTimer()
    const normalizedPath = normalizePath(filePath)
    const source = options.source || (priority === 'background' ? 'background' : 'foreground')
    const focusSlot = normalizeKeyAnalysisFocusSlot(options.focusSlot)
    const manualBatchIds = normalizeManualBatchIds(options)
    const requestedGridMode = resolveRequestedAnalysisGridMode(options.analysisGridMode)
    // 抢占重入队不会回传模式：只消费同一批次留下的一次性快照，不影响之后独立请求的默认语义。
    const restoredGridMode = requestedGridMode
      ? undefined
      : this.gridRequests.consumeFrozenMode(normalizedPath, manualBatchIds)
    if (source === 'foreground') {
      this.background.touchForeground()
    }
    if (focusSlot) {
      this.releaseFocusSlotFromPreviousAssignment(focusSlot, normalizedPath)
    }
    const active = this.activeByPath.get(normalizedPath)
    if (active) {
      this.addFocusSlotToJob(active, focusSlot)
      if (this.deferred.requiresFollowUp(active, options)) {
        this.deferred.defer(
          active,
          priority,
          source,
          options,
          focusSlot,
          manualBatchIds,
          this.deferredHelpers
        )
        return
      }
      addManualBatchIdsToJob(active, manualBatchIds)
      this.emitTerminalStageForManualBatchIds(active, manualBatchIds)
      return
    }
    const existing = this.pendingByPath.get(normalizedPath)
    if (existing) {
      // 最新显式模式优先，但必须复用同一个待执行任务：旧等待方的 batch / focus / 优先级都保留。
      applyPendingAnalysisGridModeReRequest(existing, options, () =>
        this.nextGridRequestGeneration(normalizedPath)
      )
      const shouldReorder =
        isHigherKeyAnalysisPriority(priority, existing.priority) ||
        (options.urgent === true && existing.priority === 'high')
      if (shouldReorder) this.removePending(existing)
      applyKeyAnalysisReRequestOptions(existing, options, priority, source, manualBatchIds)
      this.addFocusSlotToJob(existing, focusSlot)
      if (shouldReorder) this.addPending(existing, options.urgent && existing.priority === 'high')
      return
    }

    const analysisGridMode = resolveAnalysisGridMode(
      requestedGridMode,
      restoredGridMode,
      store.settingConfig?.analysisGridMode
    )
    if (!isAnalysisGridModeSupported(analysisGridMode, { isDevelopment: is.dev })) {
      // 发布启用开关关闭的 Dynamic 不得静默改跑 Normal；显式拒绝并让手动批次正常结算。
      this.events.emit('analysis-job-skipped', {
        filePath,
        manualBatchIds: manualBatchIds.length ? manualBatchIds : undefined
      })
      return
    }
    const job: KeyAnalysisJob = {
      jobId: ++this.nextJobId,
      filePath,
      normalizedPath,
      priority,
      fastAnalysis: options.fastAnalysis ?? false,
      source,
      preemptible: options.preemptible === true,
      category: options.category,
      waveformOnly: options.waveformOnly === true,
      includeStructure: options.includeStructure === true,
      analysisBpmRange: resolveAnalysisBpmRange(
        options.analysisBpmRangeId ?? store.settingConfig.analysisBpmRange
      ),
      analysisGridMode,
      keyDetectorMode: normalizeKeyDetectorMode(store.settingConfig?.keyDetectorMode),
      gridRequestGeneration: this.nextGridRequestGeneration(normalizedPath),
      forceAnalysis: options.forceAnalysis === true,
      analysisTargets: normalizeKeyAnalysisTargets(options.analysisTargets),
      manualBatchIds: manualBatchIds.length ? manualBatchIds : undefined
    }
    if (requestedGridMode && manualBatchIds.length > 0) {
      this.gridRequests.rememberFrozenMode(normalizedPath, requestedGridMode, manualBatchIds)
    }
    this.addFocusSlotToJob(job, focusSlot)
    this.addPending(job, options.urgent && job.priority === 'high')
    if (source === 'foreground') {
      this.workerPool.maybePreemptForJob(job)
    }
    this.drain()
  }

  enqueueList(
    filePaths: string[],
    priority: KeyAnalysisPriority,
    options: KeyAnalysisEnqueueOptions = {}
  ) {
    if (!Array.isArray(filePaths) || filePaths.length === 0) return
    for (const filePath of filePaths) {
      this.enqueue(filePath, priority, options)
    }
  }

  prioritizePending(filePaths: string[], apply: boolean): number {
    const jobs = selectPendingJobs(filePaths, this.pendingByPath)
    if (!apply || jobs.length === 0) return jobs.length
    const queues = [this.pendingHigh, this.pendingMedium, this.pendingLow, this.pendingBackground]
    promotePendingJobs(jobs, queues)
    this.pendingHigh = jobs.concat(this.pendingHigh)
    this.background.emitBackgroundStatus()
    this.drain()
    return jobs.length
  }

  cancelBackgroundWork(pauseMs?: number) {
    for (const [worker, jobId] of this.busy.entries()) {
      const job = this.inFlight.get(jobId)
      if (job && job.source === 'background') {
        this.background.unmarkProcessing(job.jobId)
        this.markExpectedWorkerTermination(worker, 'background-cancel')
        void this.terminateWorker(worker, () => {
          this.clearExpectedWorkerTermination(worker)
        })
      }
    }
    this.background.cancelBackgroundWork(pauseMs)
  }

  async cancelByPath(filePaths: string[]) {
    if (!Array.isArray(filePaths) || filePaths.length === 0) return
    const normalizedPaths = new Set(
      filePaths
        .filter((filePath) => typeof filePath === 'string' && filePath.trim().length > 0)
        .map((filePath) => normalizePath(filePath))
        .filter(Boolean)
    )
    if (normalizedPaths.size === 0) return

    for (const normalizedPath of normalizedPaths) {
      const pending = this.pendingByPath.get(normalizedPath)
      if (pending) {
        this.removePending(pending)
      }
      this.deferred.delete(normalizedPath)
      this.doneByPath.delete(normalizedPath)
      this.failedByPath.delete(normalizedPath)
      this.probeCache.delete(normalizedPath)
      this.gridRequests.forget(normalizedPath)
    }

    for (const [focusSlot, normalizedPath] of this.focusPathBySlot.entries()) {
      if (normalizedPaths.has(normalizedPath)) {
        this.focusPathBySlot.delete(focusSlot)
      }
    }

    const terminations: Array<Promise<unknown>> = []
    for (const [worker, jobId] of Array.from(this.busy.entries())) {
      const job = this.inFlight.get(jobId)
      if (!job || !normalizedPaths.has(job.normalizedPath)) continue
      this.dynamicGridScheduler.release(job.jobId)
      if (job.source === 'background') {
        this.background.unmarkProcessing(job.jobId)
      }
      this.markExpectedWorkerTermination(worker, 'path-cancel')
      terminations.push(
        this.terminateWorker(worker, () => {
          this.clearExpectedWorkerTermination(worker)
        })
      )
    }

    if (terminations.length > 0) {
      await Promise.allSettled(terminations)
      this.background.emitBackgroundStatus()
    }
    // worker exit 可能略晚于 terminate()；这里兜底清掉路径占用，避免紧接着重新入队被当成仍在队列里而跳过。
    for (const normalizedPath of normalizedPaths) {
      this.activeByPath.delete(normalizedPath)
    }
  }

  async cancelManualBatch(batchId: string) {
    const normalizedBatchId = String(batchId || '').trim()
    if (!normalizedBatchId) return

    for (const job of Array.from(this.pendingByPath.values())) {
      if (!removeManualBatchIdFromJob(job, normalizedBatchId)) continue
      if (!job.manualBatchIds && this.isManualOnlyJob(job)) {
        this.removePending(job)
      }
    }

    this.deferred.removeManualBatch(normalizedBatchId, this.deferredHelpers)

    const terminations: Array<Promise<unknown>> = []
    for (const [worker, jobId] of Array.from(this.busy.entries())) {
      const job = this.inFlight.get(jobId)
      if (!job) continue
      if (!removeManualBatchIdFromJob(job, normalizedBatchId)) continue
      if (job.manualBatchIds || !this.isManualOnlyJob(job)) continue
      this.markExpectedWorkerTermination(worker, 'manual-batch-cancel')
      terminations.push(
        this.terminateWorker(worker, () => {
          this.clearExpectedWorkerTermination(worker)
        })
      )
    }

    if (terminations.length > 0) {
      await Promise.allSettled(terminations)
      this.background.emitBackgroundStatus()
    }
  }

  /**
   * Safe cancel path used before library merge: drop pending analysis work and terminate
   * in-flight workers so they cannot keep writing song_cache / waveform rows during merge.
   */
  async cancelAllWorkForLibraryMerge() {
    this.background.cancelBackgroundWork()
    this.deferred.clearAll()

    for (const job of Array.from(this.pendingByPath.values())) {
      this.removePending(job)
    }
    this.pendingHigh = []
    this.pendingMedium = []
    this.pendingLow = []
    this.pendingBackground = []
    this.focusPathBySlot.clear()

    const terminations: Array<Promise<unknown>> = []
    for (const [worker, jobId] of Array.from(this.busy.entries())) {
      const job = this.inFlight.get(jobId)
      if (job?.source === 'background') {
        this.background.unmarkProcessing(job.jobId)
      }
      this.dynamicGridScheduler.release(jobId)
      this.markExpectedWorkerTermination(worker, 'library-merge-cancel')
      terminations.push(
        this.terminateWorker(worker, () => {
          this.clearExpectedWorkerTermination(worker)
        })
      )
    }
    if (terminations.length > 0) {
      await Promise.allSettled(terminations)
    }
    this.background.emitBackgroundStatus()
  }

  private markExpectedWorkerTermination(worker: Worker, reason: string) {
    this.expectedWorkerTerminations.set(worker, reason)
  }

  /** terminate() 不触发 worker 内 process.exit hook：Dynamic sidecar 由 workerPool 在终止前后清理。 */
  private terminateWorker(worker: Worker, onSettled?: () => void): Promise<unknown> {
    return terminateWorkerWithDynamicSidecarCleanup(
      worker,
      (target) => this.workerPool.cleanupDynamicSidecar(target),
      onSettled
    )
  }

  private clearExpectedWorkerTermination(worker: Worker) {
    this.expectedWorkerTerminations.delete(worker)
  }

  private consumeExpectedWorkerTermination(worker: Worker): string | null {
    const reason = this.expectedWorkerTerminations.get(worker) || null
    this.expectedWorkerTerminations.delete(worker)
    return reason
  }

  private clearPendingBackground() {
    if (this.pendingBackground.length === 0) return
    for (const job of this.pendingBackground) {
      this.pendingByPath.delete(job.normalizedPath)
    }
    this.pendingBackground = []
    this.deferred.clearBackground()
  }

  private addFocusSlotToJob(job: KeyAnalysisJob, focusSlot?: string) {
    const normalizedSlot = normalizeKeyAnalysisFocusSlot(focusSlot)
    if (!normalizedSlot) return
    const currentSlots = Array.isArray(job.focusSlots) ? job.focusSlots.filter(Boolean) : []
    if (!currentSlots.includes(normalizedSlot)) {
      job.focusSlots = [...currentSlots, normalizedSlot]
    } else {
      job.focusSlots = currentSlots
    }
    this.focusPathBySlot.set(normalizedSlot, job.normalizedPath)
  }

  private removeFocusSlotFromJob(job: KeyAnalysisJob, focusSlot: string) {
    const normalizedSlot = normalizeKeyAnalysisFocusSlot(focusSlot)
    if (!normalizedSlot || !Array.isArray(job.focusSlots) || job.focusSlots.length === 0) return
    const nextSlots = job.focusSlots.filter(
      (slot) => normalizeKeyAnalysisFocusSlot(slot) !== normalizedSlot
    )
    job.focusSlots = nextSlots.length > 0 ? nextSlots : undefined
  }

  private hasActiveFocusSlot(job: KeyAnalysisJob): boolean {
    return Array.isArray(job.focusSlots) && job.focusSlots.length > 0
  }

  private releaseFocusSlotFromPreviousAssignment(focusSlot: string, nextNormalizedPath: string) {
    const previousNormalizedPath = this.focusPathBySlot.get(focusSlot)
    if (!previousNormalizedPath || previousNormalizedPath === nextNormalizedPath) {
      this.focusPathBySlot.set(focusSlot, nextNormalizedPath)
      return
    }

    const previousJob =
      this.activeByPath.get(previousNormalizedPath) ||
      this.pendingByPath.get(previousNormalizedPath) ||
      this.deferred.get(previousNormalizedPath)
    if (previousJob) {
      this.removeFocusSlotFromJob(previousJob, focusSlot)
      if (!this.hasActiveFocusSlot(previousJob) && !previousJob.userPrioritized) {
        if (this.pendingByPath.get(previousNormalizedPath) === previousJob) {
          this.removePending(previousJob)
        }
      }
    }

    this.focusPathBySlot.set(focusSlot, nextNormalizedPath)
  }

  private addPending(job: KeyAnalysisJob, atFront?: boolean) {
    this.pendingByPath.set(job.normalizedPath, job)
    const queues = {
      high: this.pendingHigh,
      medium: this.pendingMedium,
      low: this.pendingLow,
      background: this.pendingBackground
    }
    const queue = queues[job.priority]
    if (atFront) queue.unshift(job)
    else queue.push(job)
    if (job.priority === 'background') {
      this.background.emitBackgroundStatus()
    }
  }

  private removePending(job: KeyAnalysisJob) {
    const removeFrom = (queue: KeyAnalysisJob[]) => {
      const idx = queue.findIndex((item) => item.normalizedPath === job.normalizedPath)
      if (idx !== -1) queue.splice(idx, 1)
    }
    removeFrom(this.pendingHigh)
    removeFrom(this.pendingMedium)
    removeFrom(this.pendingLow)
    removeFrom(this.pendingBackground)
    this.pendingByPath.delete(job.normalizedPath)
    if (job.priority === 'background') {
      this.background.emitBackgroundStatus()
    }
  }

  private popNextJob(): KeyAnalysisJob | null {
    const job =
      this.pendingHigh.shift() ||
      this.pendingMedium.shift() ||
      this.pendingLow.shift() ||
      this.pendingBackground.shift()
    if (!job) return null
    this.pendingByPath.delete(job.normalizedPath)
    return job
  }

  private hasForegroundWork(): boolean {
    if (
      this.pendingHigh.length > 0 ||
      this.pendingMedium.length > 0 ||
      this.pendingLow.length > 0
    ) {
      return true
    }
    for (const job of this.inFlight.values()) {
      if (job.source === 'foreground') return true
    }
    if (this.deferred.hasForegroundWork()) return true
    return false
  }

  private isIdle(): boolean {
    return (
      this.inFlight.size === 0 &&
      this.pendingHigh.length === 0 &&
      this.pendingMedium.length === 0 &&
      this.pendingLow.length === 0 &&
      this.pendingBackground.length === 0 &&
      this.deferred.size === 0
    )
  }

  private countBackgroundInFlight(): number {
    return this.workerPool.countBackgroundInFlight()
  }

  private clearJobTimeout(jobId: number) {
    const timer = this.jobTimeouts.get(jobId)
    if (!timer) return
    clearTimeout(timer)
    this.jobTimeouts.delete(jobId)
  }

  private cleanupStaleJobTimeouts() {
    if (this.jobTimeouts.size === 0) return
    for (const jobId of this.jobTimeouts.keys()) {
      if (!this.inFlight.has(jobId)) {
        this.clearJobTimeout(jobId)
      }
    }
  }

  private scheduleJobTimeout(
    worker: Worker,
    job: KeyAnalysisJob,
    stage: KeyAnalysisProgress['stage'] = job.trace?.lastStage || 'job-received'
  ) {
    this.clearJobTimeout(job.jobId)
    const timeoutMs = getKeyAnalysisStageTimeoutMs(job, stage)
    const estimatedDurationSec = getEstimatedAnalysisDurationSec(job)
    const timer = setTimeout(() => {
      this.jobTimeouts.delete(job.jobId)
      const activeJob = this.inFlight.get(job.jobId)
      if (!activeJob) return
      if (this.busy.get(worker) !== job.jobId) return
      activeJob.trace = {
        ...(activeJob.trace || {}),
        timedOutAt: Date.now()
      }
      this.failureTracker.recordJobFailure(activeJob, 'timeout')
      const trace = activeJob.trace
      const stageStuckMs =
        typeof trace?.lastUpdateAt === 'number' ? Date.now() - trace.lastUpdateAt : undefined
      log.error('[闲时分析] 任务执行超时，终止 worker', {
        filePath: activeJob.filePath,
        fileName: path.basename(activeJob.filePath),
        source: activeJob.source,
        workerThreadId: worker.threadId,
        stage: trace?.lastStage || 'unknown',
        stageStuckMs,
        diagnostic: getKeyAnalysisJobDiagnostics([activeJob])[0],
        elapsedMs: trace?.elapsedMs,
        decodeMs: trace?.decodeMs,
        analyzeMs: trace?.analyzeMs,
        waveformMs: trace?.waveformMs,
        decodeBackend: trace?.decodeBackend || 'unknown',
        sampleRate: trace?.sampleRate,
        channels: trace?.channels,
        totalFrames: trace?.totalFrames,
        framesToProcess: trace?.framesToProcess,
        partialKeyPersisted: trace?.partialKeyPersisted === true,
        partialBpmPersisted: trace?.partialBpmPersisted === true,
        detail: trace?.detail,
        timeoutMs,
        estimatedDurationSec
      })
      this.markExpectedWorkerTermination(worker, 'timeout')
      void this.terminateWorker(worker, () => {
        this.clearExpectedWorkerTermination(worker)
      })
    }, timeoutMs)
    this.jobTimeouts.set(job.jobId, timer)
  }

  private handleJobProgress(worker: Worker, job: KeyAnalysisJob, progress: KeyAnalysisProgress) {
    if (this.busy.get(worker) !== job.jobId) return
    if (progress.stage === 'job-done' || progress.stage === 'job-error') {
      this.clearJobTimeout(job.jobId)
      this.dynamicGridScheduler.release(job.jobId)
      // 正常结算后不再需要抢占恢复快照，避免影响该路径后续独立请求的默认模式。
      this.gridRequests.clearRestore(job.normalizedPath)
      return
    }
    if (
      progress.stage === 'decode-start' ||
      progress.stage === 'analyze-start' ||
      progress.stage === 'waveform-start'
    ) {
      this.scheduleJobTimeout(worker, job, progress.stage)
    }
  }

  private emitCachedEnergyIfVisible(job: KeyAnalysisJob) {
    if (job.category !== 'manual-batch' && job.category !== 'visible') return
    if (job.prepareDetails?.energyCacheHit !== true) return
    const cached = this.doneByPath.get(job.normalizedPath)
    if (cached?.energyScore === undefined || cached.energyAlgorithmVersion === undefined) return
    this.events.emit('energy-updated', {
      filePath: job.filePath,
      energyScore: cached.energyScore,
      energyAlgorithmVersion: cached.energyAlgorithmVersion,
      energyAnalysis: cached.energyAnalysis
    })
  }

  /** 按优先级分配任务，同时限制后台任务占用的 worker 数量。 */
  private drain() {
    this.dynamicGridScheduler.releaseIfInactive((jobId) => this.inFlight.has(jobId))
    this.deferred.promote(
      (normalizedPath) =>
        this.activeByPath.has(normalizedPath) || this.pendingByPath.has(normalizedPath),
      (job) => this.addPending(job)
    )
    this.failureTracker.cleanupStaleFailures()
    this.failureTracker.cleanupStaleProbeCache()
    this.cleanupStaleJobTimeouts()
    // 本轮被全局单飞挡下的 Dynamic 任务先挪出队列，避免阻塞同轮其它任务。
    const heldDynamicJobs: KeyAnalysisJob[] = []
    while (this.idle.length > 0) {
      if (this.busy.size >= this.globalConcurrencyLimit) break
      const hasForegroundPending =
        this.pendingHigh.length > 0 || this.pendingMedium.length > 0 || this.pendingLow.length > 0
      const allowAggressiveBackgroundConcurrency =
        !hasForegroundPending &&
        this.pendingBackground.length > 0 &&
        this.background.canUseAggressiveConcurrency()
      if (!hasForegroundPending && this.pendingBackground.length > 0) {
        const maxBackgroundInFlight = allowAggressiveBackgroundConcurrency
          ? Math.max(BACKGROUND_MAX_INFLIGHT, this.workers.length)
          : BACKGROUND_MAX_INFLIGHT
        if (this.countBackgroundInFlight() >= maxBackgroundInFlight) break
      }
      const worker = this.workerPool.getIdleWorker(
        hasForegroundPending ||
          !this.workerPool.getReservedWorker() ||
          allowAggressiveBackgroundConcurrency
      )
      if (!worker) break
      const job = this.popNextJob()
      if (!job) {
        this.idle.push(worker)
        break
      }
      // 全局只允许一个 Dynamic 重任务真正开始（此检查在预解码之前）；等待者仍可取消。
      if (isDynamicGridHeavyJob(job) && !this.dynamicGridScheduler.tryAcquire(job.jobId)) {
        heldDynamicJobs.push(job)
        this.idle.push(worker)
        continue
      }
      this.busy.set(worker, job.jobId)
      this.inFlight.set(job.jobId, job)
      this.activeByPath.set(job.normalizedPath, job)

      void (async () => {
        const ready = !isAnalysisLocked(job.filePath) && (await this.persistence.prepareJob(job))
        if (!this.isCurrentWorkerJob(worker, job)) return
        if (!ready) {
          this.dynamicGridScheduler.release(job.jobId)
          this.emitCachedEnergyIfVisible(job)
          this.gridRequests.clearRestore(job.normalizedPath)
          this.events.emit('analysis-job-skipped', {
            filePath: job.filePath,
            manualBatchIds: job.manualBatchIds
          })
          if (!this.isCurrentWorkerJob(worker, job)) return
          this.inFlight.delete(job.jobId)
          this.busy.delete(worker)
          if (this.activeByPath.get(job.normalizedPath) === job) {
            this.activeByPath.delete(job.normalizedPath)
          }
          this.releaseWorkerAfterSkippedJob(worker)
          this.drain()
          return
        }
        // Dynamic 网格只隔离尚未适配的段落阶段，并把强制分析收窄回调用方明确勾选的目标。
        narrowKeyAnalysisNeedsForDynamicGrid(job)
        const coolingRecord =
          job.needsKey || job.needsBpm || job.needsEnergy || job.needsStructure
            ? this.failureTracker.getFailureCooldownRecord(job)
            : null
        if (coolingRecord) {
          this.dynamicGridScheduler.release(job.jobId)
          this.gridRequests.clearRestore(job.normalizedPath)
          this.events.emit('analysis-job-skipped', {
            filePath: job.filePath,
            manualBatchIds: job.manualBatchIds
          })
          if (!this.isCurrentWorkerJob(worker, job)) return
          this.inFlight.delete(job.jobId)
          this.busy.delete(worker)
          if (this.activeByPath.get(job.normalizedPath) === job) {
            this.activeByPath.delete(job.normalizedPath)
          }
          this.releaseWorkerAfterSkippedJob(worker)
          this.drain()
          return
        }
        if (job.source === 'background') {
          job.startTime = Date.now()
          this.background.markProcessing(job.jobId)
          this.background.emitBackgroundStatus()
        }
        try {
          await this.failureTracker.ensureJobProbe(job)
        } catch (error) {
          if (this.isCurrentWorkerJob(worker, job)) {
            log.error('[闲时分析] 音频探测失败，回退默认预算', {
              jobId: job.jobId,
              filePath: job.filePath,
              source: job.source,
              error: error instanceof Error ? error.message : String(error)
            })
          }
        }
        if (!this.isCurrentWorkerJob(worker, job)) return
        job.trace = {
          ...(job.trace || {}),
          lastStage: 'job-received',
          lastUpdateAt: Date.now(),
          elapsedMs: 0
        }
        this.scheduleJobTimeout(worker, job, 'job-received')
        try {
          if (!this.isCurrentWorkerJob(worker, job)) return
          const workerMessage = await buildKeyAnalysisWorkerMessage(job)
          if (!this.isCurrentWorkerJob(worker, job)) return
          worker.postMessage(workerMessage)
        } finally {
          job.cachedUnifiedDisplayWaveformData = undefined
        }
      })()
    }
    for (const heldJob of heldDynamicJobs.reverse()) {
      this.addPending(heldJob, true)
    }
    if (this.isIdle()) {
      this.background.scheduleBackgroundScan()
    }
    this.background.emitBackgroundStatus()
  }

  invalidateDoneByPath(filePaths: string[]) {
    if (!Array.isArray(filePaths) || filePaths.length === 0) return
    for (const filePath of filePaths) {
      if (!filePath) continue
      const normalizedPath = normalizePath(filePath)
      this.doneByPath.delete(normalizedPath)
      this.failedByPath.delete(normalizedPath)
      this.probeCache.delete(normalizedPath)
    }
  }

  remapTrackedPath(fromPath: string, toPath: string) {
    const fromNormalizedPath = normalizePath(fromPath)
    const toNormalizedPath = normalizePath(toPath)
    if (!fromNormalizedPath || !toNormalizedPath || fromNormalizedPath === toNormalizedPath) return

    const rebindJobPath = (job: KeyAnalysisJob) => {
      job.filePath = toPath
      job.normalizedPath = toNormalizedPath
    }

    const pendingJob = this.pendingByPath.get(fromNormalizedPath)
    if (pendingJob) {
      const hasConflict =
        this.pendingByPath.has(toNormalizedPath) || this.activeByPath.has(toNormalizedPath)
      this.pendingByPath.delete(fromNormalizedPath)
      if (hasConflict) {
        this.removePending(pendingJob)
      } else {
        rebindJobPath(pendingJob)
        this.pendingByPath.set(toNormalizedPath, pendingJob)
      }
    }

    const activeJob = this.activeByPath.get(fromNormalizedPath)
    if (activeJob) {
      this.activeByPath.delete(fromNormalizedPath)
      rebindJobPath(activeJob)
      this.activeByPath.set(toNormalizedPath, activeJob)
    }

    this.deferred.remap(fromNormalizedPath, toNormalizedPath, rebindJobPath, this.deferredHelpers)

    const doneEntry = this.doneByPath.get(fromNormalizedPath)
    if (doneEntry) {
      this.doneByPath.delete(fromNormalizedPath)
      if (!this.doneByPath.has(toNormalizedPath)) {
        this.doneByPath.set(toNormalizedPath, doneEntry)
      }
    }

    const failedEntry = this.failedByPath.get(fromNormalizedPath)
    if (failedEntry) {
      this.failedByPath.delete(fromNormalizedPath)
      if (!this.failedByPath.has(toNormalizedPath)) {
        this.failedByPath.set(toNormalizedPath, failedEntry)
      }
    }

    const probeEntry = this.probeCache.get(fromNormalizedPath)
    if (probeEntry) {
      this.probeCache.delete(fromNormalizedPath)
      if (!this.probeCache.has(toNormalizedPath)) {
        this.probeCache.set(toNormalizedPath, probeEntry)
      }
    }

    this.gridRequests.remap(fromNormalizedPath, toNormalizedPath)
    for (const [focusSlot, normalizedPath] of this.focusPathBySlot.entries()) {
      if (normalizedPath === fromNormalizedPath) {
        this.focusPathBySlot.set(focusSlot, toNormalizedPath)
      }
    }
  }
}
