import { showNewlySkippedAnalysisLocks } from './analysisLockActions'
import { uniqueRendererFilePaths } from './filePathComparison'
import { isAnalysisLocked } from './analysisLockState'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import openTrackReanalysisDialog, {
  type TrackAnalysisDialogPurpose
} from '@renderer/components/trackReanalysisDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { collectFilesNeedingSelectedAnalysis } from '@renderer/utils/manualKeyAnalysisCompleteness'
import {
  canSelectStructureAloneFromSongs,
  normalizeTrackReanalysisSelection,
  type TrackReanalysisSongHint,
  type TrackReanalysisUserSelection
} from '@shared/trackReanalysisSelection'
import { normalizeAnalysisBpmRangeId } from '@shared/analysisBpmRange'
import { normalizeAnalysisGridMode, type AnalysisGridMode } from '@shared/analysisGridMode'
import { normalizeKeyDetectorMode, type KeyDetectorMode } from '@shared/keyDetectorMode'
import {
  isCurrentRendererWindowsPathPlatform,
  normalizeFilePathForComparison
} from '@shared/filePathComparison'
import { showTrackReanalysisRuntimeBlockedHint } from '@renderer/utils/trackReanalysisRuntimeGate'

const normalizeFilePathKey = (filePath: string) =>
  normalizeFilePathForComparison(filePath, isCurrentRendererWindowsPathPlatform())

const persistTrackAnalysisDialogSettings = async (
  purpose: TrackAnalysisDialogPurpose,
  selection: TrackReanalysisUserSelection,
  analysisBpmRangeId?: string,
  analysisGridMode?: AnalysisGridMode,
  keyDetectorMode?: KeyDetectorMode
) => {
  const runtime = useRuntimeStore()
  if (purpose === 'missing') {
    runtime.setting.trackAnalysisSelection = selection
  } else {
    runtime.setting.trackReanalysisSelection = selection
  }
  if (analysisBpmRangeId) {
    runtime.setting.analysisBpmRange = normalizeAnalysisBpmRangeId(analysisBpmRangeId)
  }
  if (analysisGridMode) {
    runtime.setting.analysisGridMode = normalizeAnalysisGridMode(analysisGridMode)
  }
  if (keyDetectorMode) {
    runtime.setting.keyDetectorMode = normalizeKeyDetectorMode(keyDetectorMode)
  }
  try {
    await window.electron.ipcRenderer.invoke(
      'setSetting',
      JSON.parse(JSON.stringify(runtime.setting))
    )
  } catch (error) {
    console.error('[trackReanalysis] persist analysis settings failed', error)
  }
}

export const promptTrackAnalysisSelection = async (options: {
  filePaths: string[]
  songs?: Array<TrackReanalysisSongHint | null | undefined>
  purpose: TrackAnalysisDialogPurpose
  shouldContinue?: () => boolean
}) => {
  const candidates = uniqueRendererFilePaths(
    (Array.isArray(options.filePaths) ? options.filePaths : [])
      .filter((filePath): filePath is string => {
        return typeof filePath === 'string' && filePath.trim().length > 0
      })
      .map((filePath) => filePath.trim())
  )
  const files = candidates.filter((file) => !isAnalysisLocked(file))
  const lockedCount = candidates.length - files.length
  if (!files.length) {
    if (lockedCount && options.shouldContinue?.() !== false)
      await confirm({
        title: t('dialog.hint'),
        content: [t('tracks.analysisLocksSkipped', { count: lockedCount })],
        confirmShow: false
      })
    return null
  }

  const runtime = useRuntimeStore()
  const songs = Array.isArray(options.songs) ? options.songs : []
  const initialSelection = normalizeTrackReanalysisSelection(
    options.purpose === 'missing'
      ? runtime.setting.trackAnalysisSelection
      : runtime.setting.trackReanalysisSelection
  )
  const result = await openTrackReanalysisDialog({
    count: files.length,
    lockedCount,
    purpose: options.purpose,
    initialSelection,
    canSelectStructureAlone: canSelectStructureAloneFromSongs(
      songs,
      files,
      isCurrentRendererWindowsPathPlatform()
    ),
    initialBpmRangeId: normalizeAnalysisBpmRangeId(runtime.setting.analysisBpmRange),
    initialGridMode: normalizeAnalysisGridMode(runtime.setting.analysisGridMode),
    initialKeyDetectorMode: normalizeKeyDetectorMode(runtime.setting.keyDetectorMode)
  })
  if (!result || options.shouldContinue?.() === false) return null

  await persistTrackAnalysisDialogSettings(
    options.purpose,
    result.selection,
    result.analysisBpmRangeId,
    result.analysisGridMode,
    result.keyDetectorMode
  )
  return {
    files,
    selection: result.selection,
    analysisBpmRangeId: result.analysisBpmRangeId,
    analysisGridMode: result.analysisGridMode,
    keyDetectorMode: result.keyDetectorMode
  }
}

/** 重新分析提交结果；blocked 表示主进程在清理前就拦下了本次请求，未改动任何缓存。 */
export type TrackReanalysisStartResult = {
  canceled?: boolean
  cleared: number
  queued: number
  skipped: number
  blocked?: boolean
  reason?: string
}

const normalizeTrackReanalysisStartResult = (value: unknown): TrackReanalysisStartResult => {
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    cleared: Number(record.cleared) || 0,
    queued: Number(record.queued) || 0,
    skipped: Number(record.skipped) || 0,
    blocked: record.blocked === true,
    reason: typeof record.reason === 'string' ? record.reason : undefined
  }
}

const hasSkippedReason = (value: unknown, reason: string) => {
  const items =
    value && typeof value === 'object' ? (value as Record<string, unknown>).skippedItems : null
  return (
    Array.isArray(items) &&
    items.some(
      (item) =>
        Boolean(item) &&
        typeof item === 'object' &&
        (item as Record<string, unknown>).reason === reason
    )
  )
}

const hasNonLockSkippedItems = (value: unknown, totalSkipped: number) => {
  const items =
    value && typeof value === 'object' ? (value as Record<string, unknown>).skippedItems : null
  if (!Array.isArray(items)) return totalSkipped > 0
  return items.some(
    (item) =>
      Boolean(item) &&
      typeof item === 'object' &&
      (item as Record<string, unknown>).reason !== 'analysis-locked'
  )
}

export const promptAndStartTrackReanalysis = async (
  filePaths: string[],
  songs: Array<TrackReanalysisSongHint | null | undefined> = [],
  options?: {
    /** 用户确认分析项之后、提交之前执行；返回 false 表示已自行提示并中止。 */
    beforeStart?: (files: string[]) => Promise<boolean>
  }
): Promise<TrackReanalysisStartResult> => {
  const prompted = await promptTrackAnalysisSelection({
    filePaths,
    songs,
    purpose: 'reanalysis'
  })
  if (!prompted) return { canceled: true, queued: 0, cleared: 0, skipped: 0 }
  if (options?.beforeStart && !(await options.beforeStart(prompted.files)))
    return { canceled: true, queued: 0, cleared: 0, skipped: 0 }

  const runtime = useRuntimeStore()
  const shouldHoldProgress = !runtime.isProgressing
  if (shouldHoldProgress) runtime.isProgressing = true
  let raw: unknown
  try {
    raw = await window.electron.ipcRenderer.invoke('track:cache:clear:batch', {
      filePaths: prompted.files,
      selection: prompted.selection,
      analysisBpmRangeId: prompted.analysisBpmRangeId,
      gridMode: prompted.analysisGridMode
    })
  } catch (error) {
    console.error('[trackReanalysis] clear track cache batch failed', error)
    await confirm({
      title: t('dialog.hint'),
      content: [t('tracks.analysisQueueFailed')],
      confirmShow: false
    })
    return { queued: 0, cleared: 0, skipped: prompted.files.length }
  } finally {
    if (shouldHoldProgress) runtime.isProgressing = false
  }

  await showNewlySkippedAnalysisLocks(raw)
  const result = normalizeTrackReanalysisStartResult(raw)
  // 主进程兜底：提交瞬间运行时仍未就绪时不会清理任何缓存，这里补一次提示，
  // 避免出现“点了没有任何反应”。
  if (result.blocked) {
    await showTrackReanalysisRuntimeBlockedHint(result.reason || '')
  } else if (result.queued === 0 && result.cleared === 0 && result.skipped > 0) {
    if (
      hasSkippedReason(raw, 'unsupported-location') ||
      hasSkippedReason(raw, 'recording-library-unsupported')
    ) {
      // 所有曲目都因位置不支持被主进程跳过时必须明确告知，不能表现为“点了没反应”。
      await confirm({
        title: t('dialog.hint'),
        content: [t('tracks.reanalysisUnsupportedLocation')],
        confirmShow: false
      })
    } else if (hasNonLockSkippedItems(raw, result.skipped)) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('tracks.analysisQueueFailed')],
        confirmShow: false
      })
    }
  }
  return result
}

export const filterFilesForSelectedMissingAnalysis = (
  filePaths: string[],
  selection: TrackReanalysisUserSelection,
  songs: Array<TrackReanalysisSongHint | null | undefined> = [],
  missingWaveformFilePaths?: readonly string[]
) => {
  const files = Array.from(
    new Set(
      filePaths.filter((filePath) => typeof filePath === 'string' && filePath.trim().length > 0)
    )
  )
  if (!songs.length) return files
  const songList = songs.filter((song): song is TrackReanalysisSongHint => Boolean(song))
  const needed = new Set(
    collectFilesNeedingSelectedAnalysis(songList, selection, true, {
      missingWaveformFilePaths
    }).map((filePath) => normalizeFilePathKey(filePath))
  )
  return files.filter((filePath) => needed.has(normalizeFilePathKey(filePath)))
}
