import path from 'node:path'
import { stat } from 'node:fs/promises'
import { getLibraryDb } from '../libraryDb'
import {
  analysisLockEvents,
  changeAnalysisLocks,
  listAnalysisLocks
} from '../services/analysisLocks'
import { uniqueMainFilePaths } from '../filePathComparison'
import { BrowserWindow, ipcMain } from 'electron'
import { is } from '@electron-toolkit/utils'
import {
  cancelKeyAnalysisBackground,
  cancelKeyAnalysisForPaths,
  cancelManualKeyAnalysisBatch,
  enqueueKeyAnalysis,
  enqueueKeyAnalysisList,
  enqueueManualKeyAnalysisBatch,
  getManualKeyAnalysisPendingFilePaths,
  isKeyAnalysisPathQueued,
  prioritizePendingKeyAnalysis,
  getKeyAnalysisBackgroundStatus
} from '../services/keyAnalysisQueue'
import { isInRecordingLibraryAbsPath } from '../recordingLibraryService'
import { isLibraryMergeMutationLocked } from '../services/libraryMerge/runtime'
import { shouldEnqueuePlayingAnalysis } from '../services/keyAnalysis/playingQueuePolicy'
import { normalizeAnalysisBpmRangeId } from '../../shared/analysisBpmRange'
import { isAnalysisGridMode, isAnalysisGridModeSupported } from '../../shared/analysisGridMode'
import type { ManualAnalysisTargets } from '../../shared/trackReanalysisSelection'
import type { KeyAnalysisTargets } from '../services/keyAnalysis/types'

type VisibleQueuePayload = {
  analysisAuthority?: 'frkb'
  filePaths?: string[]
  waveformOnly?: boolean
  scope?: 'waveform-preview'
}

type ManualBatchPayload = {
  analysisAuthority?: 'frkb'
  filePaths?: string[]
  titleKey?: string
  analysisBpmRangeId?: string
  /** 缺失分析弹窗选择的网格模式；缺省时由队列按全局设置解析。 */
  analysisGridMode?: unknown
  includeStructure?: boolean
  analysisTargets?: KeyAnalysisTargets
  analysisTargetsByFile?: unknown
  forceAnalysis?: unknown
}

const targetKeys = ['key', 'bpm', 'waveform', 'energy', 'structure'] as const

function isCompleteTarget(value: unknown): value is ManualAnalysisTargets {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const fields = value as Record<string, unknown>
  return (
    Object.keys(fields).length === targetKeys.length &&
    targetKeys.every((key) => Object.hasOwn(fields, key) && typeof fields[key] === 'boolean') &&
    targetKeys.some((key) => fields[key] === true)
  )
}

// 校验整份请求后才入队。录音库过滤和分项过滤必须使用同一索引，避免把目标交给下一首。
function resolveManualFiles(paths: string[], targets: unknown) {
  if (targets === undefined) {
    return {
      files: paths.filter(
        (file) => typeof file === 'string' && file.trim() && !isInRecordingLibraryAbsPath(file)
      )
    }
  }
  if (!Array.isArray(targets) || !paths.length || targets.length !== paths.length) return null
  const files: string[] = []
  const analysisTargetsByFile: ManualAnalysisTargets[] = []
  for (let index = 0; index < paths.length; index++) {
    const file = paths[index]
    const target: unknown = targets[index]
    if (
      typeof file !== 'string' ||
      !path.isAbsolute(file.trim()) ||
      file.includes('\0') ||
      !isCompleteTarget(target)
    ) {
      return null
    }
    if (isInRecordingLibraryAbsPath(file.trim())) continue
    files.push(file.trim())
    analysisTargetsByFile.push(target)
  }
  return { files, analysisTargetsByFile }
}

type PlaybackQueuePayload = {
  analysisAuthority?: 'frkb'
  filePath?: string
  focusSlot?: string
  onlyIfQueued?: boolean
  analysisTargets?: {
    bpm?: boolean
    waveform?: boolean
  }
}

const hasFrkbAnalysisAuthority = (payload: { analysisAuthority?: unknown } | null | undefined) =>
  payload?.analysisAuthority === 'frkb'

export function registerKeyAnalysisHandlers() {
  let updates = Promise.resolve()
  const broadcastLocks = () => {
    const snapshot = listAnalysisLocks()
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.webContents.isDestroyed())
        win.webContents.send('key-analysis:locks-changed', snapshot)
    }
  }
  let refreshScheduled = false
  analysisLockEvents.on('changed', () => {
    if (refreshScheduled) return
    refreshScheduled = true
    queueMicrotask(() => {
      refreshScheduled = false
      broadcastLocks()
    })
  })
  ipcMain.handle('key-analysis:list-locks', () => listAnalysisLocks())
  ipcMain.handle('key-analysis:set-locks', (_event, paths: unknown, locked: unknown) => {
    if (
      typeof locked !== 'boolean' ||
      !Array.isArray(paths) ||
      !paths.every((p) => typeof p === 'string' && path.isAbsolute(p))
    )
      throw new Error('Invalid analysis lock request')
    const files = uniqueMainFilePaths(paths.map((file: string) => path.resolve(file)))
    const library = getLibraryDb()
    const update = updates.then(async () => {
      for (const file of files) {
        if (!(await stat(file)).isFile()) throw new Error('Track file unavailable')
      }
      if (!library || getLibraryDb() !== library) throw new Error('Library changed')
      if (isLibraryMergeMutationLocked()) throw new Error('Library merge in progress')
      return changeAnalysisLocks(files, locked, cancelKeyAnalysisForPaths)
    })
    updates = update.catch(() => {})
    return update
  })
  ipcMain.on('key-analysis:queue-visible', (_e, payload: VisibleQueuePayload) => {
    if (isLibraryMergeMutationLocked()) return
    if (!hasFrkbAnalysisAuthority(payload)) return
    const paths = Array.isArray(payload?.filePaths) ? payload.filePaths : []
    const normalized = paths
      .map((p) => (typeof p === 'string' ? p.trim() : ''))
      .filter((p) => p.length > 0)
    if (payload?.scope !== 'waveform-preview') return
    const waveformOnly = payload?.waveformOnly === true
    const normalPaths = normalized.filter((filePath) => !isInRecordingLibraryAbsPath(filePath))
    const recordingPaths = normalized.filter((filePath) => isInRecordingLibraryAbsPath(filePath))
    if (normalPaths.length > 0) {
      enqueueKeyAnalysisList(normalPaths, 'low', {
        source: 'foreground',
        preemptible: true,
        category: 'waveform-preview',
        waveformOnly,
        includeStructure: false
      })
    }
    if (recordingPaths.length > 0) {
      enqueueKeyAnalysisList(recordingPaths, 'low', {
        source: 'foreground',
        preemptible: true,
        category: 'waveform-preview',
        waveformOnly: true,
        includeStructure: false
      })
    }
  })

  ipcMain.on('key-analysis:queue-playing', (_e, payload: PlaybackQueuePayload) => {
    if (isLibraryMergeMutationLocked()) return
    if (!hasFrkbAnalysisAuthority(payload)) return
    const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
    if (!filePath) return
    if (isInRecordingLibraryAbsPath(filePath)) return
    if (!shouldEnqueuePlayingAnalysis(payload?.onlyIfQueued, isKeyAnalysisPathQueued(filePath))) {
      return
    }
    enqueueKeyAnalysis(filePath, 'high', {
      urgent: true,
      source: 'foreground',
      focusSlot: payload?.focusSlot,
      includeStructure: payload?.onlyIfQueued !== true && !payload?.analysisTargets,
      analysisTargets: payload?.analysisTargets
    })
  })

  ipcMain.on('key-analysis:queue-deck-idle', (_e, payload: PlaybackQueuePayload) => {
    if (isLibraryMergeMutationLocked()) return
    if (!hasFrkbAnalysisAuthority(payload)) return
    const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
    if (!filePath) return
    if (isInRecordingLibraryAbsPath(filePath)) return
    enqueueKeyAnalysis(filePath, 'low', {
      source: 'foreground',
      preemptible: true,
      includeStructure: !payload?.analysisTargets,
      analysisTargets: payload?.analysisTargets
    })
  })

  ipcMain.handle('key-analysis:cancel-background', (_e, payload?: { mode?: string }) => {
    const mode = String(payload?.mode || '')
    const pauseMs = mode === '1h' ? 60 * 60 * 1000 : mode === '3h' ? 3 * 60 * 60 * 1000 : 0
    cancelKeyAnalysisBackground(pauseMs || undefined)
  })

  ipcMain.handle('key-analysis:prioritize-pending', (_e, filePaths: unknown, mode: unknown) => {
    if (isLibraryMergeMutationLocked() || (mode !== 'check' && mode !== 'apply')) return null
    if (!Array.isArray(filePaths)) return 0
    const paths = filePaths.filter(
      (filePath): filePath is string => typeof filePath === 'string' && filePath.trim().length > 0
    )
    return prioritizePendingKeyAnalysis(paths, mode === 'apply')
  })

  ipcMain.handle('key-analysis:queue-manual-batch', (_e, payload?: ManualBatchPayload) => {
    if (isLibraryMergeMutationLocked()) {
      return { batchId: '', queued: 0, blocked: true }
    }
    if (!hasFrkbAnalysisAuthority(payload)) return { batchId: '', queued: 0, blocked: true }
    const analysisGridMode = isAnalysisGridMode(payload?.analysisGridMode)
      ? payload.analysisGridMode
      : undefined
    if (
      analysisGridMode === 'dynamic' &&
      !isAnalysisGridModeSupported(analysisGridMode, { isDevelopment: is.dev })
    ) {
      return { batchId: '', queued: 0, blocked: true, reason: 'dynamic-grid-unavailable' }
    }
    const paths = Array.isArray(payload?.filePaths) ? payload.filePaths : []
    const selected = resolveManualFiles(paths, payload?.analysisTargetsByFile)
    if (
      !selected ||
      (selected.analysisTargetsByFile &&
        (payload?.analysisTargets !== undefined || payload?.forceAnalysis === true))
    ) {
      return { batchId: '', queued: 0, blocked: true }
    }
    return enqueueManualKeyAnalysisBatch(selected.files, {
      titleKey: typeof payload?.titleKey === 'string' ? payload.titleKey : undefined,
      analysisBpmRangeId: normalizeAnalysisBpmRangeId(payload?.analysisBpmRangeId),
      analysisGridMode,
      includeStructure: payload?.includeStructure,
      analysisTargets: payload?.analysisTargets,
      analysisTargetsByFile: selected.analysisTargetsByFile
    })
  })

  ipcMain.handle('key-analysis:manual-batch-pending', (_e, payload?: { filePaths?: string[] }) => {
    const paths = Array.isArray(payload?.filePaths) ? payload.filePaths : undefined
    return { filePaths: getManualKeyAnalysisPendingFilePaths(paths) }
  })

  ipcMain.handle(
    'key-analysis:cancel-manual-batch',
    async (_e, payload?: { batchId?: string } | string) => {
      const batchId =
        typeof payload === 'string'
          ? payload
          : typeof payload?.batchId === 'string'
            ? payload.batchId
            : ''
      return await cancelManualKeyAnalysisBatch(batchId)
    }
  )

  ipcMain.handle('key-analysis:background-status', () => {
    return getKeyAnalysisBackgroundStatus()
  })
}
