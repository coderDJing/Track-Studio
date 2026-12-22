import { isAnalysisLocked } from '../services/analysisLocks'
import { reportWaveformError } from '../caughtError'
import { ipcMain } from 'electron'
import { is } from '@electron-toolkit/utils'
import { FIXED_MIXTAPE_STEM_MODE } from '../../shared/mixtapeStemMode'
import fs from 'node:fs/promises'
import path from 'node:path'
import { clearTrackCoreAnalysisForReanalysis, findSongListRoot } from '../services/cacheMaintenance'
import { getLibrary, resolveLibraryPath } from '../utils'
import * as LibraryCacheDb from '../libraryCacheDb'
import type { StemWaveformDataLite } from '../stemWaveformCache'
import { queueMixtapeWaveforms } from '../services/mixtapeWaveformQueue'
import { ensureMixtapeStemWaveformBundle } from '../services/mixtapeStemWaveformService'
import { registerMixtapeRawWaveformHandlers } from './mixtapeRawWaveformHandlers'
import mainWindow from '../window/mainWindow'
import { scheduleStartupLibraryTreeReconcile } from '../libraryTreeWatcher'
import {
  cancelKeyAnalysisForPaths,
  enqueueKeyAnalysisList,
  enqueueManualKeyAnalysisBatch
} from '../services/keyAnalysisQueue'
import { isInRecordingLibraryAbsPath } from '../recordingLibraryService'
import { normalizeAnalysisBpmRangeId } from '../../shared/analysisBpmRange'
import store from '../store'
import { getQqDownloadRoot } from '../qqMusic/downloadPath'
import { isUnderPath } from '../services/libraryStemAssetStorage'
import {
  isAnalysisGridModeSupported,
  isDynamicGridReanalysis,
  normalizeAnalysisGridMode,
  resolveGridReanalysisClearPlan,
  resolveGridReanalysisTargets
} from '../../shared/analysisGridMode'
import {
  hasAnyTrackReanalysisUserSelection,
  isFullTrackReanalysisPlan,
  normalizeTrackReanalysisSelection,
  resolveTrackReanalysisPlan
} from '../../shared/trackReanalysisSelection'
import { renderPersistedWaveform } from '../services/persistedWaveform'
import type { UnifiedDisplayWaveformDetailData } from '../../shared/unifiedDisplayWaveform'
import type {
  WaveformGlobalOverviewData,
  WaveformListPreviewData
} from '../../shared/waveformSurfaceCache'
import { getAnalysisRuntimeDownloadState } from '../services/analysisRuntimeDownload'
import { getBeatThisRuntimeAvailabilitySnapshot } from '../workers/beatThisRuntime'
import {
  assertLibraryMergeMutationAllowed,
  isLibraryMergeMutationLocked
} from '../services/libraryMerge/runtime'

type TrackCacheClearBatchPayload = {
  filePaths?: string[]
  selection?: unknown
  analysisBpmRangeId?: string
  /** Dynamic 重新分析请求的网格模式；缺省时沿用全局设置。 */
  gridMode?: unknown
}

const normalizeClearBatchFilePaths = (payload: unknown) => {
  const rawPaths = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as TrackCacheClearBatchPayload).filePaths
      : []
  return Array.from(
    new Set(
      (Array.isArray(rawPaths) ? rawPaths : [])
        .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
        .map((p) => p.trim())
    )
  )
}

/**
 * 节拍网格 / BPM 是唯一需要 Python 分析运行时的目标。
 * 这里只用内存态与本地快照判断，不做 Python 探测，避免给 IPC 调用路径引入秒级延迟；
 * 判断口径与 worker 内部一致（快照为 false 时 worker 会跳过 BPM）。
 */
const resolveTrackAnalysisRuntimeBlockReason = (): string | null => {
  const status = getAnalysisRuntimeDownloadState().status
  if (status === 'downloading' || status === 'extracting') return 'analysis-runtime-downloading'
  if (getBeatThisRuntimeAvailabilitySnapshot() === false) return 'analysis-runtime-unavailable'
  return null
}

type PlayerWaveformCacheItem = {
  filePath: string
  data: WaveformGlobalOverviewData | null
}

type SurfaceCacheLoadOptions = {
  queueIfMissing?: boolean
  manualOnly?: boolean
}

type CacheFileStatResult =
  | {
      status: 'ready'
      stat: { size: number; mtimeMs: number }
    }
  | {
      status: 'missing'
    }
  | {
      status: 'unavailable'
    }

const isMissingFileError = (error: unknown): boolean => {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : ''
  return code === 'ENOENT' || code === 'ENOTDIR'
}

type ReanalysisSourceState = 'ok' | 'missing-file' | 'unreadable-file'

/** Dynamic 重新分析入队前的精确磁盘核对；缺失/不可读文件不能计入已清理。 */
const verifyReanalysisSource = async (filePath: string): Promise<ReanalysisSourceState> => {
  try {
    const fsStat = await fs.stat(filePath)
    return fsStat.isFile() ? 'ok' : 'unreadable-file'
  } catch (error) {
    return isMissingFileError(error) ? 'missing-file' : 'unreadable-file'
  }
}

const readCacheFileStat = async (filePath: string): Promise<CacheFileStatResult> => {
  try {
    const fsStat = await fs.stat(filePath)
    return {
      status: 'ready',
      stat: { size: fsStat.size, mtimeMs: fsStat.mtimeMs }
    }
  } catch (error) {
    return { status: isMissingFileError(error) ? 'missing' : 'unavailable' }
  }
}

export function registerCacheHandlers() {
  registerMixtapeRawWaveformHandlers()

  const clearLegacyLargeWaveformCaches = async (listRoot: string, filePath: string) => {
    await LibraryCacheDb.removeWaveformCacheEntry(listRoot, filePath)
    await LibraryCacheDb.removeCompactVisualWaveformCacheEntry(listRoot, filePath)
    await LibraryCacheDb.removeMixtapeRawWaveformCacheEntry(listRoot, filePath)
  }

  const parsePayloadListRoot = (listRootRaw: string) => {
    if (!listRootRaw) return ''
    try {
      let input = listRootRaw
      if (process.platform === 'win32' && /^\//.test(input)) input = input.replace(/^\/+/, '')
      return path.isAbsolute(input) ? input : resolveLibraryPath(input).absPath
    } catch {
      return ''
    }
  }

  const resolvePayloadListRoot = async (listRootRaw: string, filePath: string) => {
    const requestedRoot = parsePayloadListRoot(listRootRaw)
    if (isUnderPath(requestedRoot, filePath)) return requestedRoot
    return (await findSongListRoot(path.dirname(filePath))) || ''
  }

  const queueSurfaceAnalysis = (filePath: string, priority: 'low' | 'medium') => {
    if (isLibraryMergeMutationLocked()) return
    enqueueKeyAnalysisList([filePath], priority, {
      source: 'foreground',
      preemptible: true,
      category: 'waveform-preview',
      waveformOnly: true,
      includeStructure: false
    })
  }

  const loadExternalWaveform = async (
    filePath: string,
    stat: { size: number; mtimeMs: number },
    manualOnly = false
  ) => {
    if (manualOnly) {
      const entry = await LibraryCacheDb.loadExternalAnalysisCacheEntryByFilePath(filePath, stat)
      if (entry?.info.externalWaveformPreference !== 'frkb-manual' || !entry.hasWaveform)
        return null
    }
    return LibraryCacheDb.loadExternalAnalysisWaveformCacheDataByFilePath(filePath, stat)
  }

  const loadUnifiedDisplayWaveform = async (
    filePath: string,
    requestedRoot: string,
    options: SurfaceCacheLoadOptions = {}
  ): Promise<UnifiedDisplayWaveformDetailData | null> => {
    // The item's origin still points at the original playlist after FRKB moves the file.
    const songListRoot = await findSongListRoot(path.dirname(filePath))
    const listRoot = songListRoot || (isUnderPath(requestedRoot, filePath) ? requestedRoot : '')
    const file = await readCacheFileStat(filePath)
    if (file.status !== 'ready') {
      if (file.status === 'missing' && listRoot) {
        await LibraryCacheDb.removeUnifiedDisplayWaveformCacheEntry(listRoot, filePath)
        await clearLegacyLargeWaveformCaches(listRoot, filePath)
      }
      return null
    }
    if (!listRoot) {
      const waveform = await loadExternalWaveform(filePath, file.stat, options.manualOnly)
      const data = await renderPersistedWaveform(waveform, 'detail')
      if (
        !data &&
        options.queueIfMissing &&
        LibraryCacheDb.resolveExternalAnalysisContext(filePath)
      )
        queueSurfaceAnalysis(filePath, 'low')
      return data
    }
    if (options.manualOnly) return null
    try {
      const data = await LibraryCacheDb.loadUnifiedDisplayWaveformCacheData(
        listRoot,
        filePath,
        file.stat
      )
      if (data) {
        await LibraryCacheDb.removeCompactVisualWaveformCacheEntry(listRoot, filePath)
        await LibraryCacheDb.removeMixtapeRawWaveformCacheEntry(listRoot, filePath)
        return data
      }
    } catch (error) {
      reportWaveformError('detail-cache', error)
      await LibraryCacheDb.removeUnifiedDisplayWaveformCacheEntry(listRoot, filePath)
    }
    await clearLegacyLargeWaveformCaches(listRoot, filePath)
    if (options.queueIfMissing) queueSurfaceAnalysis(filePath, 'low')
    return null
  }

  const loadListPreviewSurface = async (
    filePath: string,
    listRootRaw: string,
    priority: 'low' | 'medium',
    options: SurfaceCacheLoadOptions = {}
  ): Promise<WaveformListPreviewData | null> => {
    if (isLibraryMergeMutationLocked()) return null
    const listRoot = await resolvePayloadListRoot(listRootRaw, filePath)
    const statResult = await readCacheFileStat(filePath)
    if (statResult.status === 'missing') {
      if (listRoot) {
        await LibraryCacheDb.removeSongCacheEntry(listRoot, filePath)
        await LibraryCacheDb.removeWaveformCacheEntry(listRoot, filePath)
        await LibraryCacheDb.removeCompactVisualWaveformCacheEntry(listRoot, filePath)
        await LibraryCacheDb.removeWaveformSurfaceCacheEntry(listRoot, filePath)
      }
      return null
    }
    if (statResult.status === 'unavailable') return null
    try {
      if (!listRoot) {
        const waveform = await loadExternalWaveform(filePath, statResult.stat, options.manualOnly)
        return await renderPersistedWaveform(waveform, 'listPreview')
      }
      if (options.manualOnly) return null
      const data = await LibraryCacheDb.loadWaveformListPreviewCacheData(
        listRoot,
        filePath,
        statResult.stat
      )
      if (data) {
        await LibraryCacheDb.removeCompactVisualWaveformCacheEntry(listRoot, filePath)
        await LibraryCacheDb.removeWaveformCacheEntry(listRoot, filePath)
        return data
      }
      // QQ Music downloads are analyzed when the waveform first enters view.
      if (
        options.queueIfMissing === true ||
        (store.databaseDir && listRoot === getQqDownloadRoot(store.databaseDir))
      ) {
        await LibraryCacheDb.removeCompactVisualWaveformCacheEntry(listRoot, filePath)
        await LibraryCacheDb.removeWaveformCacheEntry(listRoot, filePath)
        queueSurfaceAnalysis(filePath, priority)
      }
      return null
    } catch (error) {
      return reportWaveformError('list-preview', error)
    }
  }

  const loadGlobalOverviewSurface = async (
    filePath: string,
    listRootRaw: string,
    priority: 'low' | 'medium',
    options: SurfaceCacheLoadOptions = {}
  ): Promise<WaveformGlobalOverviewData | null> => {
    if (isLibraryMergeMutationLocked()) return null
    const listRoot = await resolvePayloadListRoot(listRootRaw, filePath)
    const statResult = await readCacheFileStat(filePath)
    if (statResult.status === 'missing') {
      if (listRoot) {
        await LibraryCacheDb.removeSongCacheEntry(listRoot, filePath)
        await LibraryCacheDb.removeWaveformCacheEntry(listRoot, filePath)
        await LibraryCacheDb.removeCompactVisualWaveformCacheEntry(listRoot, filePath)
        await LibraryCacheDb.removeWaveformSurfaceCacheEntry(listRoot, filePath)
      }
      return null
    }
    if (statResult.status === 'unavailable') return null
    try {
      if (!listRoot) {
        const waveform = await loadExternalWaveform(filePath, statResult.stat, options.manualOnly)
        return await renderPersistedWaveform(waveform, 'globalOverview')
      }
      if (options.manualOnly) return null
      const data = await LibraryCacheDb.loadWaveformGlobalOverviewCacheData(
        listRoot,
        filePath,
        statResult.stat
      )
      if (data) {
        await LibraryCacheDb.removeCompactVisualWaveformCacheEntry(listRoot, filePath)
        await LibraryCacheDb.removeWaveformCacheEntry(listRoot, filePath)
        return data
      }
      if (options.queueIfMissing === true) {
        await LibraryCacheDb.removeCompactVisualWaveformCacheEntry(listRoot, filePath)
        await LibraryCacheDb.removeWaveformCacheEntry(listRoot, filePath)
        queueSurfaceAnalysis(filePath, priority)
      }
      return null
    } catch (error) {
      return reportWaveformError('global-overview', error)
    }
  }

  ipcMain.handle(
    'track:cache:clear:batch',
    async (_e, payload: string[] | TrackCacheClearBatchPayload) => {
      assertLibraryMergeMutationAllowed()
      const skippedItems: Array<{ filePath: string; reason: string }> = []
      const files = normalizeClearBatchFilePaths(payload).filter((filePath) => {
        if (!isAnalysisLocked(filePath)) return true
        skippedItems.push({ filePath, reason: 'analysis-locked' })
        return false
      })
      const selection = normalizeTrackReanalysisSelection(
        Array.isArray(payload) ? undefined : payload?.selection
      )
      const plan = resolveTrackReanalysisPlan(selection)
      if (files.length === 0 || !hasAnyTrackReanalysisUserSelection(plan)) {
        return { cleared: 0, queued: 0, skipped: skippedItems.length, skippedItems }
      }

      const gridMode = normalizeAnalysisGridMode(
        Array.isArray(payload) ? undefined : payload?.gridMode,
        normalizeAnalysisGridMode(store.settingConfig?.analysisGridMode)
      )
      if (!isAnalysisGridModeSupported(gridMode, { isDevelopment: is.dev })) {
        // 发布启用开关关闭：明确拒绝，不静默改跑 Normal。
        for (const filePath of files)
          skippedItems.push({ filePath, reason: 'dynamic-grid-unavailable' })
        return { cleared: 0, queued: 0, skipped: skippedItems.length, skippedItems }
      }

      // 运行时未就绪时必须抢在清理之前拦下：否则旧网格被先清掉、新的又算不出来，
      // 用户只会看到“分析完成但网格没了”，且没有任何报错。
      if (plan.beatGrid) {
        const runtimeBlockReason = resolveTrackAnalysisRuntimeBlockReason()
        if (runtimeBlockReason) {
          for (const filePath of files) skippedItems.push({ filePath, reason: runtimeBlockReason })
          return {
            cleared: 0,
            queued: 0,
            skipped: skippedItems.length,
            skippedItems,
            blocked: true,
            reason: runtimeBlockReason
          }
        }
      }
      // 新网格成功后，按完整网格签名替换勾选的段落和能量结果。
      const dynamicGridReanalysis = isDynamicGridReanalysis(plan, gridMode)
      const clearPlan = dynamicGridReanalysis
        ? resolveGridReanalysisClearPlan(plan, gridMode)
        : plan
      const analysisTargets = resolveGridReanalysisTargets(plan, gridMode)

      const progressId = `reanalyze_${Date.now()}`
      const sendProgress = (now: number, dismiss = false) => {
        mainWindow.instance?.webContents.send('progressSet', {
          id: progressId,
          titleKey: 'tracks.clearingOldAnalysis',
          now,
          total: files.length,
          dismiss
        })
      }
      sendProgress(0)

      const cancellableFiles = files.filter(
        (filePath) => !isAnalysisLocked(filePath) && !isInRecordingLibraryAbsPath(filePath)
      )
      if (cancellableFiles.length > 0) {
        await cancelKeyAnalysisForPaths(cancellableFiles)
      }

      const clearedFiles: string[] = []
      for (let i = 0; i < files.length; i++) {
        const filePath = files[i]
        if (isAnalysisLocked(filePath)) {
          skippedItems.push({ filePath, reason: 'analysis-locked' })
        } else if (isInRecordingLibraryAbsPath(filePath)) {
          skippedItems.push({ filePath, reason: 'recording-library-unsupported' })
        } else if (dynamicGridReanalysis) {
          const sourceState = await verifyReanalysisSource(filePath)
          if (sourceState !== 'ok') {
            skippedItems.push({ filePath, reason: sourceState })
          } else {
            const result = hasAnyTrackReanalysisUserSelection(clearPlan)
              ? await clearTrackCoreAnalysisForReanalysis(filePath, clearPlan, { skipCancel: true })
              : null
            // 清理只是附带动作：Dynamic 网格本身不先清空，清理失败也不能阻止强制重算，
            // 但位置不支持时不能谎称已清理。
            if (
              result &&
              result.status === 'skipped' &&
              (result.reason === 'unsupported-location' ||
                result.reason === 'invalid-path' ||
                result.reason === 'analysis-locked')
            ) {
              skippedItems.push({ filePath: result.filePath, reason: result.reason })
            } else {
              clearedFiles.push(result?.filePath || filePath)
            }
          }
        } else {
          const result = await clearTrackCoreAnalysisForReanalysis(filePath, plan, {
            skipCancel: true
          })
          if (result.status === 'cleared') {
            clearedFiles.push(result.filePath)
          } else {
            skippedItems.push({ filePath: result.filePath, reason: result.reason })
          }
        }
        const processed = i + 1
        if (processed % 10 === 0 || processed === files.length) {
          sendProgress(processed)
        }
      }

      const eligible = clearedFiles.filter((filePath) => {
        if (!isAnalysisLocked(filePath)) return true
        skippedItems.push({ filePath, reason: 'analysis-locked' })
        return false
      })
      let queued = 0
      if (eligible.length > 0) {
        queued = enqueueManualKeyAnalysisBatch(eligible, {
          titleKey: 'tracks.reanalyzingTracks',
          // Dynamic 必须强制计算 BPM，不能被 complete-grid / no-bpm 缓存跳过。
          forceAnalysis: isFullTrackReanalysisPlan(plan) || dynamicGridReanalysis,
          analysisTargets,
          includeStructure: plan.structure,
          analysisGridMode: gridMode,
          analysisBpmRangeId: plan.beatGrid
            ? normalizeAnalysisBpmRangeId(
                Array.isArray(payload) ? undefined : payload?.analysisBpmRangeId
              )
            : undefined
        }).queued
      }

      sendProgress(files.length, true)
      return {
        cleared: clearedFiles.length,
        queued,
        skipped: skippedItems.length,
        skippedItems
      }
    }
  )

  ipcMain.handle('getLibrary', async () => {
    return await getLibrary()
  })

  // 主窗口首屏只读 SQLite 中已持久化的树，不能在这里递归扫描音乐库。
  // renderer 绘制完后会通过 library-tree:startup-ready 触发一次后台磁盘核对。
  ipcMain.handle('getLibrary:cached', async () => {
    return await getLibrary({ skipSync: true, skipPreparation: true })
  })

  ipcMain.on('library-tree:startup-ready', (event) => {
    scheduleStartupLibraryTreeReconcile(event.sender)
  })

  ipcMain.handle(
    'unified-display-waveform-cache:load',
    async (
      _e,
      payload: {
        listRoot?: string
        filePath?: string
        manualOnly?: boolean
      }
    ) => {
      if (isLibraryMergeMutationLocked()) return { status: 'missing' as const, data: null }
      const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
      if (!filePath) return { status: 'missing' as const, data: null }
      const listRootRaw = typeof payload?.listRoot === 'string' ? payload.listRoot.trim() : ''
      const data = await loadUnifiedDisplayWaveform(filePath, parsePayloadListRoot(listRootRaw), {
        manualOnly: payload?.manualOnly === true
      }).catch((error) => reportWaveformError('detail', error))
      return data ? { status: 'ready' as const, data } : { status: 'missing' as const, data: null }
    }
  )

  ipcMain.handle(
    'unified-display-waveform-cache:batch',
    async (
      _e,
      payload: {
        listRoot?: string
        filePaths?: string[]
      }
    ) => {
      if (isLibraryMergeMutationLocked()) {
        return {
          items: [] as Array<{ filePath: string; data: UnifiedDisplayWaveformDetailData | null }>
        }
      }
      const filePaths = Array.isArray(payload?.filePaths) ? payload.filePaths : []
      const normalizedPaths = filePaths.filter(
        (filePath) => typeof filePath === 'string' && filePath.trim().length > 0
      )
      if (normalizedPaths.length === 0) {
        return {
          items: [] as Array<{ filePath: string; data: UnifiedDisplayWaveformDetailData | null }>
        }
      }

      const items: Array<{ filePath: string; data: UnifiedDisplayWaveformDetailData | null }> = []
      const listRootRaw = typeof payload?.listRoot === 'string' ? payload.listRoot.trim() : ''
      const resolvedListRoot = parsePayloadListRoot(listRootRaw)
      for (const filePath of normalizedPaths) {
        const data = await loadUnifiedDisplayWaveform(filePath, resolvedListRoot, {
          queueIfMissing: true
        }).catch((error) => reportWaveformError('detail', error))
        items.push({ filePath, data })
      }

      return { items }
    }
  )

  const handleGlobalOverviewLoad = async (payload: {
    listRoot?: string
    filePath?: string
    queueIfMissing?: boolean
    manualOnly?: boolean
  }) => {
    const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
    if (!filePath) return { status: 'missing' as const, data: null }
    const listRootRaw = typeof payload?.listRoot === 'string' ? payload.listRoot.trim() : ''
    const data = await loadGlobalOverviewSurface(filePath, listRootRaw, 'medium', {
      queueIfMissing: payload?.queueIfMissing,
      manualOnly: payload?.manualOnly
    })
    return data ? { status: 'ready' as const, data } : { status: 'missing' as const, data: null }
  }

  const handleListPreviewBatch = async (payload: {
    listRoot?: string
    filePaths?: string[]
    queueIfMissing?: boolean
    manualOnly?: boolean
  }) => {
    const filePaths = Array.isArray(payload?.filePaths) ? payload.filePaths : []
    const normalizedPaths = filePaths.filter(
      (filePath) => typeof filePath === 'string' && filePath.trim().length > 0
    )
    if (normalizedPaths.length === 0) {
      return { items: [] as Array<{ filePath: string; data: WaveformListPreviewData | null }> }
    }
    const items: Array<{ filePath: string; data: WaveformListPreviewData | null }> = []
    const listRootRaw = typeof payload?.listRoot === 'string' ? payload.listRoot.trim() : ''
    for (const filePath of normalizedPaths) {
      items.push({
        filePath,
        data: await loadListPreviewSurface(filePath, listRootRaw, 'low', {
          queueIfMissing: payload?.queueIfMissing,
          manualOnly: payload?.manualOnly
        })
      })
    }
    return { items }
  }

  const handleGlobalOverviewBatch = async (payload: {
    listRoot?: string
    filePaths?: string[]
    queueIfMissing?: boolean
    manualOnly?: boolean
  }) => {
    const filePaths = Array.isArray(payload?.filePaths) ? payload.filePaths : []
    const normalizedPaths = filePaths.filter(
      (filePath) => typeof filePath === 'string' && filePath.trim().length > 0
    )
    if (normalizedPaths.length === 0) {
      return { items: [] as PlayerWaveformCacheItem[] }
    }
    const items: PlayerWaveformCacheItem[] = []
    const listRootRaw = typeof payload?.listRoot === 'string' ? payload.listRoot.trim() : ''
    for (const filePath of normalizedPaths) {
      items.push({
        filePath,
        data: await loadGlobalOverviewSurface(filePath, listRootRaw, 'low', {
          queueIfMissing: payload?.queueIfMissing,
          manualOnly: payload?.manualOnly
        })
      })
    }
    return { items }
  }

  ipcMain.handle(
    'waveform-list-preview-cache:load',
    async (
      _e,
      payload: {
        listRoot?: string
        filePath?: string
        queueIfMissing?: boolean
        manualOnly?: boolean
      }
    ) => {
      const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
      if (!filePath) return { status: 'missing' as const, data: null }
      const listRootRaw = typeof payload?.listRoot === 'string' ? payload.listRoot.trim() : ''
      const data = await loadListPreviewSurface(filePath, listRootRaw, 'medium', {
        queueIfMissing: payload?.queueIfMissing,
        manualOnly: payload?.manualOnly
      })
      return data ? { status: 'ready' as const, data } : { status: 'missing' as const, data: null }
    }
  )

  ipcMain.handle(
    'waveform-list-preview-cache:batch',
    async (
      _e,
      payload: {
        listRoot?: string
        filePaths?: string[]
        queueIfMissing?: boolean
        manualOnly?: boolean
      }
    ) => {
      return await handleListPreviewBatch(payload)
    }
  )

  ipcMain.handle(
    'waveform-global-overview-cache:load',
    async (
      _e,
      payload: {
        listRoot?: string
        filePath?: string
        queueIfMissing?: boolean
        manualOnly?: boolean
      }
    ) => {
      return await handleGlobalOverviewLoad(payload)
    }
  )

  ipcMain.handle(
    'waveform-global-overview-cache:batch',
    async (
      _e,
      payload: {
        listRoot?: string
        filePaths?: string[]
        queueIfMissing?: boolean
        manualOnly?: boolean
      }
    ) => {
      return await handleGlobalOverviewBatch(payload)
    }
  )

  ipcMain.handle(
    'mixtape-stem-waveform-cache:batch',
    async (
      _e,
      payload: {
        items?: Array<{
          listRoot?: string
          sourceFilePath?: string
          stemMode?: typeof FIXED_MIXTAPE_STEM_MODE
          stemModel?: string
          stemVersion?: string
          stemPaths?: {
            vocalPath?: string
            instPath?: string
            bassPath?: string
            drumsPath?: string
          }
        }>
      }
    ) => {
      const requests = Array.isArray(payload?.items) ? payload.items : []
      if (!requests.length) {
        return {
          items: [] as Array<{
            sourceFilePath: string
            stems: Array<{ stemId: string; filePath: string; data: StemWaveformDataLite | null }>
          }>
        }
      }

      const items: Array<{
        sourceFilePath: string
        stems: Array<{ stemId: string; filePath: string; data: StemWaveformDataLite | null }>
      }> = []
      for (const request of requests) {
        const sourceFilePath =
          typeof request?.sourceFilePath === 'string' ? request.sourceFilePath.trim() : ''
        if (!sourceFilePath) {
          items.push({ sourceFilePath: '', stems: [] })
          continue
        }
        const stemMode = FIXED_MIXTAPE_STEM_MODE
        try {
          const result = await ensureMixtapeStemWaveformBundle({
            listRoot: typeof request?.listRoot === 'string' ? request.listRoot.trim() : '',
            sourceFilePath,
            stemMode,
            stemModel: request?.stemModel,
            stemVersion: request?.stemVersion,
            stemPaths: {
              vocalPath: request?.stemPaths?.vocalPath,
              instPath: request?.stemPaths?.instPath,
              bassPath: request?.stemPaths?.bassPath,
              drumsPath: request?.stemPaths?.drumsPath
            }
          })
          if (!result) {
            items.push({ sourceFilePath, stems: [] })
            continue
          }
          items.push({
            sourceFilePath: result.sourceFilePath,
            stems: result.stems.map((stem) => ({
              stemId: stem.stemId,
              filePath: stem.filePath,
              data: stem.data ?? null
            }))
          })
        } catch (error) {
          reportWaveformError('mixtape-stems', error)
          items.push({ sourceFilePath, stems: [] })
        }
      }

      return { items }
    }
  )

  ipcMain.on(
    'mixtape-waveform:queue-visible',
    (_e, payload: { listRoot?: string; filePaths?: string[] }) => {
      const filePaths = Array.isArray(payload?.filePaths) ? payload.filePaths : []
      const normalizedPaths = filePaths.filter(
        (filePath) => typeof filePath === 'string' && filePath.trim().length > 0
      )
      if (normalizedPaths.length === 0) return
      const listRootRaw = typeof payload?.listRoot === 'string' ? payload.listRoot.trim() : ''
      let resolvedListRoot = ''
      try {
        if (listRootRaw) {
          let input = listRootRaw
          if (process.platform === 'win32' && /^\//.test(input)) input = input.replace(/^\/+/, '')
          if (path.isAbsolute(input)) {
            resolvedListRoot = input
          } else {
            resolvedListRoot = resolveLibraryPath(input).absPath
          }
        }
      } catch {
        return
      }
      queueMixtapeWaveforms(normalizedPaths, resolvedListRoot || undefined)
    }
  )
}
