import { withDetectedAdapter } from './analysisDevicePreview'
import { isAnalysisLocked } from './analysisLocks'
import { EventEmitter } from 'node:events'
import type { AnalysisDevice, AnalysisCpuReason } from '../../shared/analysisDevice'
import { is } from '@electron-toolkit/utils'
import { KeyAnalysisQueue } from './keyAnalysis/queue'
import { mergeKeyAnalysisTargets, normalizeKeyAnalysisTargets } from './keyAnalysis/analysisTargets'
import { mayAnalyzeBeatGrid } from './keyAnalysis/dynamicGridScheduler'
import { AnalysisResourceBudget } from './keyAnalysis/analysisResources'
import type {
  KeyAnalysisBackgroundStatus,
  KeyAnalysisPriority,
  KeyAnalysisQueueCategory,
  KeyAnalysisRequestFlags,
  KeyAnalysisTargets
} from './keyAnalysis/types'
import { normalizePath } from './keyAnalysis/types'
import * as LibraryCacheDb from '../libraryCacheDb'
import store from '../store'
import { isPlaybackActive } from './playbackForegroundActivity'
import { isLibraryMergeMutationLocked } from './libraryMerge/mutationGate'
import type { AnalysisBpmRangePresetId } from '../../shared/analysisBpmRange'
import { SMOOTH_ANALYSIS_LIMIT } from '../../shared/analysisConcurrencyMode'
import type { AnalysisGridMode } from '../../shared/analysisGridMode'
import { isAnalysisGridModeSupported } from '../../shared/analysisGridMode'
import type { ManualAnalysisTargets } from '../../shared/trackReanalysisSelection'

type EnqueueKeyAnalysisOptions = KeyAnalysisRequestFlags & {
  urgent?: boolean
  source?: 'foreground' | 'background'
  fastAnalysis?: boolean
  focusSlot?: string
  preemptible?: boolean
  category?: KeyAnalysisQueueCategory
  waveformOnly?: boolean
  includeStructure?: boolean
  analysisBpmRangeId?: AnalysisBpmRangePresetId
  analysisGridMode?: AnalysisGridMode
  manualBatchId?: string
  manualBatchIds?: string[]
}

// 全局并发策略：所有分析任务共享同一个全局队列和并发额度。
// 并发上限属于全局队列，不属于任何单个任务或 batch。
// 即使存在多个手动批量任务，也必须共享同一份额度，不能按任务线性放大。
const SINGLE_WORKER = { workers: 1, grids: 1, adaptive: false }
const SMOOTH_WORKERS = {
  workers: SMOOTH_ANALYSIS_LIMIT,
  grids: SMOOTH_ANALYSIS_LIMIT,
  adaptive: false
}
let resources: AnalysisResourceBudget | undefined
let memoryTimer: ReturnType<typeof setInterval> | undefined

// 最后一次切歌或拖动后，等待播放操作稳定再提高并发。
const CONCURRENCY_BOOST_COOLDOWN_MS = 5000

// 播放状态跟踪
let isAnyDeckPlaying = false
let lastTransportActivityAt = 0
let concurrencyCooldownTimer: ReturnType<typeof setTimeout> | null = null

/** 只有流畅优先在播放、切歌和拖动期间限速。后台分析仍为单路。 */
function resolveKeyAnalysisConcurrency() {
  if (!manualBatches.size) return SINGLE_WORKER
  const performance = store.settingConfig.analysisConcurrencyMode === 'performance'
  if (
    !performance &&
    (isAnyDeckPlaying ||
      Date.now() - lastTransportActivityAt < CONCURRENCY_BOOST_COOLDOWN_MS ||
      isPlaybackActive())
  ) {
    return SINGLE_WORKER
  }
  // 流畅优先为所有 Dynamic 批次合计留一个位置，性能优先按剩余曲目数计入网格需求。
  let cpuOnlyTracks = 0
  let gridTracks = 0
  let hasDynamicGrid = false
  let hasMultiTrackBatch = false
  for (const batch of manualBatches.values()) {
    const count = batch.pendingByPath.size
    if (!count) continue
    if (count > 1) hasMultiTrackBatch = true
    const grids = batch.pendingGridPaths?.size ?? (batch.workload === 'cpu' ? 0 : count)
    cpuOnlyTracks += count - grids
    if (grids && !performance && batch.workload === 'dynamic') hasDynamicGrid = true
    else gridTracks += grids
  }
  if (hasDynamicGrid) gridTracks++
  if (cpuOnlyTracks + gridTracks <= 1) return SINGLE_WORKER
  if (!performance) {
    return hasMultiTrackBatch ? SMOOTH_WORKERS : SINGLE_WORKER
  }
  resources ??= new AnalysisResourceBudget()
  return { ...resources.resolve(cpuOnlyTracks, gridTracks), adaptive: true }
}

/**
 * 通知队列播放状态变化，触发并发策略重新评估。
 */
export function notifyPlaybackStateChange(playing: boolean) {
  if (isAnyDeckPlaying === playing) return
  isAnyDeckPlaying = playing
  refreshKeyAnalysisConcurrency()
  if (!playing) {
    scheduleCooldownReevaluation()
  }
}

/**
 * 通知队列 transport 操作发生（preparePlayhead / seek / 切歌），触发并发降级。
 */
export function notifyTransportActivity() {
  lastTransportActivityAt = Date.now()
  refreshKeyAnalysisConcurrency()
  scheduleCooldownReevaluation()
}

export function refreshKeyAnalysisConcurrency() {
  if (!queue) return
  const target = resolveKeyAnalysisConcurrency()
  if (!target.adaptive) {
    resources = undefined
    clearInterval(memoryTimer)
    memoryTimer = undefined
  } else if (!memoryTimer) {
    // 长曲分析期间也能响应其他程序占用或释放的系统内存。
    memoryTimer = setInterval(refreshKeyAnalysisConcurrency, 2000)
    memoryTimer.unref()
  }
  queue.setGlobalConcurrency(target.workers, target.grids, target.adaptive)
}

function scheduleCooldownReevaluation() {
  if (concurrencyCooldownTimer) {
    clearTimeout(concurrencyCooldownTimer)
    concurrencyCooldownTimer = null
  }
  if (isAnyDeckPlaying) return
  const remaining = CONCURRENCY_BOOST_COOLDOWN_MS - (Date.now() - lastTransportActivityAt)
  if (remaining <= 0) return
  concurrencyCooldownTimer = setTimeout(() => {
    concurrencyCooldownTimer = null
    refreshKeyAnalysisConcurrency()
  }, remaining + 10)
}

export const keyAnalysisEvents = new EventEmitter()
keyAnalysisEvents.on(
  'analysis-device-memory',
  (sample: unknown, ids?: string[], reason?: AnalysisCpuReason) => {
    if (
      ids?.length &&
      sample &&
      typeof sample === 'object' &&
      'device' in sample &&
      typeof sample.device === 'string'
    ) {
      const backend = sample.device
      const name = 'name' in sample && typeof sample.name === 'string' ? sample.name : undefined
      for (const id of ids) {
        const batch = manualBatches.get(id)
        if (!batch || batch.workload === 'cpu') continue
        const devices = batch.devices
        if (devices.some((d) => d.backend === backend && (backend === 'cpu' || d.name === name)))
          continue
        const device = { backend, name, reason }
        const deviceIndex = devices.push(device) - 1
        emitManualBatchProgress(batch)
        if (backend === 'cpu') {
          void withDetectedAdapter(device).then((detail) => {
            if (detail === device || manualBatches.get(id) !== batch) return
            devices[deviceIndex] = detail
            emitManualBatchProgress(batch)
          })
        }
      }
    }
    if (!resources) return
    resources.recordDeviceMemory(sample)
    refreshKeyAnalysisConcurrency()
  }
)
keyAnalysisEvents.on('analysis-manual-sample', () => {
  if (!resources) return
  resources.recordCompletion()
  refreshKeyAnalysisConcurrency()
})
let queue: KeyAnalysisQueue | null = null
let nextManualBatchSeq = 0

type ManualKeyAnalysisBatch = {
  devices: AnalysisDevice[]
  id: string
  workload: 'cpu' | 'grid' | 'dynamic'
  titleKey: string
  filePaths: string[]
  pendingByPath: Map<string, string>
  // 逐曲补缺时，只有需要 BPM 或能量的曲目占用网格分析额度。
  pendingGridPaths?: Set<string>
  /** 本轮真失败的曲目与原因；只有它非空时批次结束才需要向用户汇总。 */
  failedByPath: Map<string, string>
  total: number
  completed: number
  canceled: boolean
}

const manualBatches = new Map<string, ManualKeyAnalysisBatch>()

const isPathTrackedByQueue = (normalizedPath: string): boolean =>
  Boolean(queue?.hasTrackedPath(normalizedPath))

/** 等待中、进行中或延迟补跑的分析任务都视为已在队列中。 */
export function isKeyAnalysisPathQueued(filePath: string): boolean {
  const normalized = normalizePath(typeof filePath === 'string' ? filePath.trim() : '')
  if (!normalized) return false
  return isPathTrackedByQueue(normalized)
}

const isPathPendingInManualBatch = (normalizedPath: string): boolean => {
  if (!normalizedPath) return false
  for (const batch of manualBatches.values()) {
    if (batch.pendingByPath.has(normalizedPath) && isPathTrackedByQueue(normalizedPath)) {
      return true
    }
  }
  return false
}

export function getManualKeyAnalysisPendingFilePaths(filePaths?: string[]) {
  pruneUntrackedManualBatchPaths()
  const filterSet = new Set(
    (Array.isArray(filePaths) ? filePaths : [])
      .map((filePath) => (typeof filePath === 'string' ? normalizePath(filePath.trim()) : ''))
      .filter(Boolean)
  )
  const result: string[] = []
  const seen = new Set<string>()
  for (const batch of manualBatches.values()) {
    for (const [normalizedPath, filePath] of batch.pendingByPath) {
      if (!isPathTrackedByQueue(normalizedPath)) continue
      if (filterSet.size > 0 && !filterSet.has(normalizedPath)) continue
      if (seen.has(normalizedPath)) continue
      seen.add(normalizedPath)
      result.push(filePath)
    }
  }
  return result
}

/**
 * 获取全局单例队列实例。
 * 禁止任何入口直接 new KeyAnalysisQueue(...)，所有分析必须通过这个单例。
 * 任务只负责逻辑归属（batch id、进度、取消），不持有并发额度，不自己 drain 队列。
 */
const getQueue = () => {
  if (!queue) {
    queue = new KeyAnalysisQueue(1, keyAnalysisEvents)
    if (manualBatches.size) refreshKeyAnalysisConcurrency()
  }
  return queue
}

export function enqueueKeyAnalysis(
  filePath: string,
  priority: KeyAnalysisPriority = 'low',
  options: EnqueueKeyAnalysisOptions = {}
) {
  if (isLibraryMergeMutationLocked()) return
  getQueue().enqueue(filePath, priority, options)
}

export function enqueueKeyAnalysisList(
  filePaths: string[],
  priority: KeyAnalysisPriority = 'low',
  options: EnqueueKeyAnalysisOptions = {}
) {
  if (isLibraryMergeMutationLocked()) return
  getQueue().enqueueList(filePaths, priority, options)
}

export function prioritizePendingKeyAnalysis(filePaths: string[], apply: boolean): number {
  return queue?.prioritizePending(filePaths, apply) ?? 0
}

const emitManualBatchProgress = (batch: ManualKeyAnalysisBatch) => {
  keyAnalysisEvents.emit('manual-batch-progress', {
    ...(batch.devices.length ? { analysisDevices: [...batch.devices] } : {}),
    id: batch.id,
    titleKey: batch.titleKey,
    now: Math.min(batch.completed, batch.total),
    total: batch.total,
    cancelable: true,
    cancelChannel: 'key-analysis:cancel-manual-batch',
    cancelPayload: { batchId: batch.id }
  })
}

const finishManualBatch = (
  batch: ManualKeyAnalysisBatch,
  canceled = false,
  terminalStage?: 'job-done' | 'job-error'
) => {
  if (!manualBatches.has(batch.id)) return
  manualBatches.delete(batch.id)
  batch.canceled = canceled
  // 取消的批次不汇总失败：用户已经主动中止，逐个报告失败没有意义。
  const failedItems = canceled
    ? []
    : Array.from(batch.failedByPath, ([filePath, detail]) => ({ filePath, detail }))
  keyAnalysisEvents.emit('manual-batch-end', {
    batchId: batch.id,
    filePaths: batch.filePaths,
    canceled,
    total: batch.total,
    failed: failedItems.length,
    // 只带前若干条明细，避免大批量失败时把整份清单塞进 IPC。
    failedItems: failedItems.slice(0, 20)
  })
  keyAnalysisEvents.emit('manual-batch-progress', {
    id: batch.id,
    ...(canceled
      ? { dismiss: true }
      : {
          titleKey: batch.titleKey,
          now: batch.total,
          total: batch.total,
          cancelable: false
        })
  })
  const stageToEmit = terminalStage || (canceled ? 'job-error' : undefined)
  if (stageToEmit) {
    for (const filePath of batch.filePaths) {
      keyAnalysisEvents.emit('analysis-stage-update', {
        filePath,
        stage: stageToEmit,
        manualBatchIds: [batch.id]
      })
    }
  }
  refreshKeyAnalysisConcurrency()
}

function pruneUntrackedManualBatchPaths() {
  for (const batch of Array.from(manualBatches.values())) {
    let changed = false
    for (const normalizedPath of Array.from(batch.pendingByPath.keys())) {
      if (isPathTrackedByQueue(normalizedPath)) continue
      batch.pendingByPath.delete(normalizedPath)
      batch.pendingGridPaths?.delete(normalizedPath)
      batch.completed++
      changed = true
    }
    if (changed && batch.pendingByPath.size === 0) {
      finishManualBatch(batch, false, 'job-done')
    } else if (changed) {
      emitManualBatchProgress(batch)
    }
  }
}

const completeManualBatchFile = (
  filePath: string,
  manualBatchIds?: string[],
  failure?: { detail: string }
) => {
  const normalizedPath = normalizePath(filePath)
  if (!normalizedPath) return
  // 同一路径可能正在执行后台任务，手动补缺仍在等待补跑。只有任务归属的批次能结算。
  if (!manualBatchIds?.length) return
  let changed = false
  for (const batchId of manualBatchIds) {
    const batch = manualBatches.get(batchId)
    if (!batch?.pendingByPath.has(normalizedPath)) continue
    if (failure) batch.failedByPath.set(normalizedPath, failure.detail)
    batch.pendingByPath.delete(normalizedPath)
    batch.pendingGridPaths?.delete(normalizedPath)
    batch.completed = Math.min(batch.total, batch.completed + 1)
    changed = true
    if (batch.pendingByPath.size === 0) {
      finishManualBatch(batch)
    } else {
      emitManualBatchProgress(batch)
    }
  }
  if (changed) {
    refreshKeyAnalysisConcurrency()
  }
}

keyAnalysisEvents.on(
  'analysis-stage-update',
  (payload?: {
    filePath?: string
    stage?: string
    manualBatchIds?: string[]
    manualBatchFailed?: boolean
    manualBatchFailureDetail?: string
  }) => {
    const stage = String(payload?.stage || '')
    if (stage !== 'job-done' && stage !== 'job-error') return
    // 只有主进程明确标记过的“真失败”才计数：结果作废等 job-error 不算。
    const failure =
      payload?.manualBatchFailed === true
        ? { detail: String(payload?.manualBatchFailureDetail || '').slice(0, 200) }
        : undefined
    completeManualBatchFile(String(payload?.filePath || ''), payload?.manualBatchIds, failure)
  }
)

keyAnalysisEvents.on(
  'analysis-job-skipped',
  (payload?: { filePath?: string; manualBatchIds?: string[] }) => {
    if (!Array.isArray(payload?.manualBatchIds) || payload.manualBatchIds.length === 0) return
    keyAnalysisEvents.emit('analysis-stage-update', {
      filePath: String(payload?.filePath || ''),
      stage: 'job-done',
      manualBatchIds: payload.manualBatchIds
    })
  }
)

export function enqueueManualKeyAnalysisBatch(
  filePaths: string[],
  options?: {
    titleKey?: string
    analysisBpmRangeId?: AnalysisBpmRangePresetId
    analysisGridMode?: AnalysisGridMode
    includeStructure?: boolean
    analysisTargetsByFile?: readonly ManualAnalysisTargets[]
  } & KeyAnalysisRequestFlags
) {
  if (isLibraryMergeMutationLocked()) return { batchId: '', queued: 0 }
  if (
    options?.analysisGridMode === 'dynamic' &&
    !isAnalysisGridModeSupported(options.analysisGridMode, { isDevelopment: is.dev })
  ) {
    return { batchId: '', queued: 0, blocked: true, reason: 'dynamic-grid-unavailable' }
  }
  const perFile = options?.analysisTargetsByFile
  if (
    perFile !== undefined &&
    (!Array.isArray(filePaths) ||
      !Array.isArray(perFile) ||
      perFile.length !== filePaths.length ||
      options?.analysisTargets !== undefined ||
      options?.forceAnalysis === true)
  ) {
    return { batchId: '', queued: 0, blocked: true }
  }
  pruneUntrackedManualBatchPaths()
  const pendingByPath = new Map<string, string>()
  const targetsByPath = new Map<string, KeyAnalysisTargets>()
  for (const [index, filePath] of (Array.isArray(filePaths) ? filePaths : []).entries()) {
    if (typeof filePath !== 'string') continue
    const trimmed = filePath.trim()
    if (!trimmed || isAnalysisLocked(trimmed)) continue
    const normalized = normalizePath(trimmed)
    if (!normalized || isPathPendingInManualBatch(normalized)) continue
    const original = pendingByPath.get(normalized) ?? trimmed
    if (perFile) {
      const targets = mergeKeyAnalysisTargets(targetsByPath.get(original), perFile[index])
      if (!targets) return { batchId: '', queued: 0, blocked: true }
      targetsByPath.set(original, targets)
    }
    pendingByPath.set(normalized, original)
  }
  const uniqueFilePaths = Array.from(pendingByPath.values())
  if (uniqueFilePaths.length === 0) {
    return { batchId: '', queued: 0 }
  }

  const batchId = `key-analysis.manual.${Date.now()}.${++nextManualBatchSeq}`
  const pendingGridPaths = perFile ? new Set<string>() : undefined
  if (pendingGridPaths) {
    for (const [key, original] of pendingByPath) {
      if (mayAnalyzeBeatGrid({ analysisTargets: targetsByPath.get(original) }))
        pendingGridPaths.add(key)
    }
  }
  const usesGrid = pendingGridPaths
    ? pendingGridPaths.size > 0
    : mayAnalyzeBeatGrid({
        forceAnalysis: options?.forceAnalysis,
        analysisTargets: normalizeKeyAnalysisTargets(options?.analysisTargets)
      })
  const gridMode = options?.analysisGridMode ?? store.settingConfig.analysisGridMode
  const batch: ManualKeyAnalysisBatch = {
    devices: [],
    id: batchId,
    workload: !usesGrid ? 'cpu' : gridMode === 'dynamic' ? 'dynamic' : 'grid',
    titleKey: String(options?.titleKey || 'tracks.analyzingTracks'),
    filePaths: uniqueFilePaths,
    pendingByPath,
    pendingGridPaths,
    failedByPath: new Map(),
    total: uniqueFilePaths.length,
    completed: 0,
    canceled: false
  }
  manualBatches.set(batchId, batch)
  keyAnalysisEvents.emit('manual-batch-start', {
    batchId,
    filePaths: uniqueFilePaths
  })
  emitManualBatchProgress(batch)
  // 在派发第一首曲目前应用弹窗刚保存的模式，避免沿用上一批的并发额度。
  refreshKeyAnalysisConcurrency()
  const shared: EnqueueKeyAnalysisOptions = {
    source: 'foreground',
    preemptible: store.settingConfig.analysisConcurrencyMode !== 'performance',
    category: 'manual-batch',
    manualBatchId: batchId,
    analysisGridMode: options?.analysisGridMode,
    analysisBpmRangeId: options?.analysisBpmRangeId
  }
  if (perFile) {
    for (const [filePath, analysisTargets] of targetsByPath) {
      enqueueKeyAnalysis(filePath, 'medium', {
        ...shared,
        analysisTargets,
        includeStructure: analysisTargets.structure
      })
    }
  } else {
    enqueueKeyAnalysisList(uniqueFilePaths, 'medium', {
      ...shared,
      forceAnalysis: options?.forceAnalysis,
      analysisTargets: options?.analysisTargets,
      includeStructure: options?.includeStructure ?? true
    })
  }
  scheduleCooldownReevaluation()
  return { batchId, queued: uniqueFilePaths.length }
}

export async function cancelManualKeyAnalysisBatch(batchId: string) {
  const normalizedBatchId = String(batchId || '').trim()
  const batch = manualBatches.get(normalizedBatchId)
  if (!batch) return { canceled: false }
  await getQueue().cancelManualBatch(normalizedBatchId)
  finishManualBatch(batch, true)
  return { canceled: true }
}

/** Cancel every key-analysis queue item (manual/playing/background) before library merge. */
export async function cancelAllKeyAnalysisForLibraryMerge() {
  const batches = Array.from(manualBatches.values())
  for (const batch of batches) {
    finishManualBatch(batch, true)
  }
  if (!queue) return
  await queue.cancelAllWorkForLibraryMerge()
}

export function startKeyAnalysisBackground() {
  if (isLibraryMergeMutationLocked()) return
  getQueue().startBackgroundSweep()
}

export function cancelKeyAnalysisBackground(pauseMs?: number) {
  if (!queue) return
  queue.cancelBackgroundWork(pauseMs)
}

export async function cancelKeyAnalysisForPaths(filePaths: string[] | string) {
  if (!queue) return
  const list = Array.isArray(filePaths) ? filePaths : [filePaths]
  await queue.cancelByPath(list)
  pruneUntrackedManualBatchPaths()
}

export function getKeyAnalysisBackgroundStatus(): KeyAnalysisBackgroundStatus {
  if (!queue) {
    return {
      active: false,
      pending: 0,
      inFlight: 0,
      processing: 0,
      scanInProgress: false,
      enabled: false
    }
  }
  return queue.getBackgroundStatusSnapshot()
}

export function isKeyAnalysisForegroundBusy(): boolean {
  if (!queue) return false
  return queue.isForegroundBusy()
}

export const getKeyAnalysisDiagnosticSnapshot = () => queue?.getDiagnosticSnapshot() ?? null

/** Activity snapshot for library-merge busy gating (in-flight vs pending-only). */
export function getKeyAnalysisLibraryMergeActivity(): {
  inFlight: boolean
  pendingOnly: boolean
  any: boolean
} {
  if (!queue) {
    return { inFlight: false, pendingOnly: false, any: false }
  }
  return queue.getLibraryMergeActivity()
}

export function invalidateKeyAnalysisCache(filePaths: string[] | string) {
  if (!queue) return
  const list = Array.isArray(filePaths) ? filePaths : [filePaths]
  queue.invalidateDoneByPath(list)
  LibraryCacheDb.unregisterExternalAnalysisContexts(list)
}

export function remapKeyAnalysisTrackedPath(fromPath: string, toPath: string) {
  if (!queue) return
  queue.remapTrackedPath(fromPath, toPath)
}

export type { KeyAnalysisBackgroundStatus } from './keyAnalysis/types'
