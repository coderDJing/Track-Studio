import libraryUtils from '@renderer/utils/libraryUtils'
import { isNeteaseVirtualUuid } from '@shared/netease'
import confirm from '@renderer/components/confirmDialog'
import {
  collectMissingAnalysisFilesFromSongs,
  type AnalysisCandidate,
  type MissingAnalysisOptions
} from './manualKeyAnalysisCompleteness'
import { useRuntimeStore } from '@renderer/stores/runtime'
import openAnalysisBpmRangeDialog from '@renderer/components/analysisBpmRangeDialog'
import {
  normalizeAnalysisBpmRangeId,
  type AnalysisBpmRangePresetId
} from '@shared/analysisBpmRange'
import type { AnalysisGridMode } from '@shared/analysisGridMode'
import { t } from '@renderer/utils/translate'
import type {
  ManualAnalysisTargets,
  TrackReanalysisSongHint
} from '@shared/trackReanalysisSelection'

export {
  collectFilesNeedingSelectedAnalysis,
  collectMissingAnalysisFilesFromSongs,
  hasRequiredAnalysis,
  resolveMissingAnalysisReasons,
  type AnalysisCandidate,
  type MissingAnalysisOptions
} from './manualKeyAnalysisCompleteness'

type ScanSongListResult = {
  songListUUID?: string
  scanData?: AnalysisCandidate[]
  missingWaveformFilePaths?: string[]
}

type MissingAnalysisScanOptions = MissingAnalysisOptions & {
  onPlaylistScanned?: () => void
}

export const scanSongListsForMissingAnalysisFiles = async (
  uuids: string[],
  requiresRuntimeAnalysis: boolean,
  options: MissingAnalysisScanOptions = {}
): Promise<string[]> => {
  const { onPlaylistScanned, ...missingAnalysisOptions } = options
  const files: string[] = []
  const seen = new Set<string>()
  for (const uuid of uuids) {
    try {
      // 网易云歌单没有磁盘目录。
      if (isNeteaseVirtualUuid(uuid)) continue
      const dirPath = libraryUtils.findDirPathByUuid(uuid)
      if (!dirPath) throw new Error(t('tracks.analysisSourceUnavailable'))
      const scan = (await window.electron.ipcRenderer.invoke(
        'scanSongList',
        dirPath,
        uuid
      )) as ScanSongListResult | null
      if (!Array.isArray(scan?.scanData) || scan.songListUUID !== uuid) {
        throw new Error(t('tracks.analysisSourceUnavailable'))
      }
      files.push(
        ...collectMissingAnalysisFilesFromSongs(scan.scanData, requiresRuntimeAnalysis, seen, {
          ...missingAnalysisOptions,
          missingWaveformFilePaths: Array.isArray(scan.missingWaveformFilePaths)
            ? scan.missingWaveformFilePaths
            : undefined
        })
      )
    } finally {
      onPlaylistScanned?.()
    }
  }
  return files
}

type ManualKeyAnalysisQueueResult = {
  batchId: string
  queued: number
  blocked?: boolean
}

export const queueManualKeyAnalysisBatch = async (
  filePaths: string[],
  titleKey: string,
  analysisBpmRangeId: AnalysisBpmRangePresetId,
  options?: {
    includeStructure?: boolean
    analysisGridMode?: AnalysisGridMode
    analysisTargets?: Partial<ManualAnalysisTargets>
    analysisTargetsByFile?: ManualAnalysisTargets[]
  }
): Promise<ManualKeyAnalysisQueueResult> =>
  await window.electron.ipcRenderer.invoke('key-analysis:queue-manual-batch', {
    analysisAuthority: 'frkb',
    filePaths,
    titleKey,
    analysisBpmRangeId,
    analysisGridMode: options?.analysisGridMode,
    includeStructure: options?.includeStructure,
    analysisTargets: options?.analysisTargets,
    ...(options?.analysisTargetsByFile && { analysisTargetsByFile: options.analysisTargetsByFile })
  })

type AnalysisRows = {
  songInfoArr: Array<TrackReanalysisSongHint | null | undefined>
  missingWaveformFilePaths: readonly string[]
}

type PromptManualAnalysisOptions = {
  songs?: AnalysisRows['songInfoArr']
  missingWaveformFilePaths?: readonly string[]
  getCurrentRows?: () => AnalysisRows
  shouldContinue?: () => boolean
  filterQueueFiles?: (files: string[]) => Promise<string[]> | string[]
}

const abortedBatch = { batchId: '', queued: 0, canceled: false, aborted: true }
const emptyBatch = { batchId: '', queued: 0, canceled: false, empty: true }

const selectAndQueueManualKeyAnalysis = async (
  filePaths: string[],
  titleKey: string,
  options: PromptManualAnalysisOptions
) => {
  const shouldContinue = options.shouldContinue ?? (() => true)
  if (!shouldContinue()) return abortedBatch
  const { promptTrackAnalysisSelection, filterFilesForSelectedMissingAnalysis } =
    await import('@renderer/utils/trackReanalysis')
  if (!shouldContinue()) return abortedBatch
  const prompted = await promptTrackAnalysisSelection({
    filePaths,
    songs: options.songs,
    purpose: 'missing',
    shouldContinue
  })
  if (!shouldContinue()) return abortedBatch
  if (!prompted) {
    return { batchId: '', queued: 0, canceled: true }
  }
  const keepMissing = (paths: string[]) => {
    const current = options.getCurrentRows?.()
    if (current && !current.songInfoArr.length) return []
    return filterFilesForSelectedMissingAnalysis(
      paths,
      prompted.selection,
      current?.songInfoArr ?? options.songs,
      current?.missingWaveformFilePaths ?? options.missingWaveformFilePaths
    )
  }
  const files = keepMissing(prompted.files)
  if (!files.length) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('tracks.noMissingAnalysisTracks')],
      confirmShow: false
    })
    return emptyBatch
  }
  const filteredFiles = options.filterQueueFiles ? await options.filterQueueFiles(files) : files
  if (!shouldContinue()) return abortedBatch
  const { ensureNeteaseLocalFilePaths } = await import('@renderer/utils/neteaseLocalFiles')
  if (!shouldContinue()) return abortedBatch
  const localFiles = await ensureNeteaseLocalFilePaths(keepMissing(filteredFiles))
  if (!shouldContinue()) return abortedBatch
  const queueFiles = options.getCurrentRows ? keepMissing(localFiles) : localFiles
  if (!queueFiles.length) return emptyBatch
  const rangeId = prompted.selection.beatGrid
    ? normalizeAnalysisBpmRangeId(prompted.analysisBpmRangeId)
    : normalizeAnalysisBpmRangeId(useRuntimeStore().setting.analysisBpmRange)
  const queued = await queueManualKeyAnalysisBatch(queueFiles, titleKey, rangeId, {
    includeStructure: prompted.selection.structure,
    analysisGridMode: prompted.analysisGridMode,
    analysisTargets: {
      key: prompted.selection.key,
      bpm: prompted.selection.beatGrid,
      waveform: prompted.selection.waveform,
      energy: prompted.selection.energy,
      structure: prompted.selection.structure
    }
  })
  return {
    ...queued,
    selection: prompted.selection
  }
}

export const promptAndQueueManualKeyAnalysisBatch = async (
  filePaths: string[],
  titleKey: string,
  options: PromptManualAnalysisOptions = {}
) => {
  try {
    const result = await selectAndQueueManualKeyAnalysis(filePaths, titleKey, options)
    if (!('blocked' in result) || !result.blocked) return result
  } catch (error) {
    console.error('queue manual track analysis failed', error)
  }
  if (!options.shouldContinue || options.shouldContinue()) {
    await confirm({
      title: t('common.error'),
      content: [t('tracks.analysisQueueFailed')],
      confirmShow: false
    })
  }
  return { batchId: '', queued: 0, blocked: true }
}

export const promptAnalysisBpmRangeForManualBatch = async (count: number) => {
  const runtime = useRuntimeStore()
  const initialRangeId = normalizeAnalysisBpmRangeId(runtime.setting.analysisBpmRange)
  const selectedRangeId = await openAnalysisBpmRangeDialog({
    count,
    initialRangeId
  })
  if (!selectedRangeId) return null

  if (runtime.setting.analysisBpmRange !== selectedRangeId) {
    runtime.setting.analysisBpmRange = selectedRangeId
    await window.electron.ipcRenderer.invoke(
      'setSetting',
      JSON.parse(JSON.stringify(runtime.setting))
    )
  }

  return selectedRangeId
}
