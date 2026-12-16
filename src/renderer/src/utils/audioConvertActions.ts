import type { AudioConvertDialogResult } from '@renderer/components/audioConvertDialog.types'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import { uniqueRendererFilePaths } from '@renderer/utils/filePathComparison'
import {
  isSameAudioConversionFormat,
  type AudioConversionOptions,
  type AudioConversionReceipt,
  type AudioConversionRequest
} from '@shared/audioConversion'
import type { ConversionQualityRisk } from '@shared/audioConversionQuality'
import type { SupportedAudioFormat } from '@shared/audioFormats'

type StartAudioConvertFromFilesArgs = {
  files: string[]
  songListUUID?: string
  songListUUIDs?: string[]
  allowedSourceExts: string[]
  presetTargetFormat?: SupportedAudioFormat
  lockTargetFormat?: boolean
  excludeSameFormatAsTarget?: boolean
  skipExistingTargetCopies?: boolean
}

type StartAudioConvertFromFilesResult =
  | { status: 'started'; files: string[] }
  | { status: 'cancel' | 'failed'; files: string[] }
  | { status: 'no-files'; files: string[] }

type SongListScanRequest = {
  songListPath: string | string[]
  songListUUID: string
}

type CollectFilesForAudioConvertResult = { files: string[] } | { failed: true }

type FilterExistingTargetCopiesPayload = {
  files: string[]
  targetFormat: SupportedAudioFormat
  outputDir?: string
}

const getFileExtension = (filePath: string) => {
  const normalizedPath = String(filePath || '').toLowerCase()
  return normalizedPath.match(/\.[^\\/.]+$/)?.[0] || ''
}

const conversionErrorKeys = {
  AUDIO_CONVERSION_INVALID_REQUEST: 'invalidRequest',
  AUDIO_CONVERSION_SOURCE_BUSY: 'sourceBusy',
  AUDIO_CONVERSION_SOURCE_CHANGED: 'sourceChanged',
  AUDIO_CONVERSION_TARGET_EXISTS: 'targetExists',
  AUDIO_CONVERSION_INVALID_SOURCE: 'invalidSource',
  AUDIO_CONVERSION_ENCODER_FAILED: 'encoderFailed',
  AUDIO_CONVERSION_EMPTY_OUTPUT: 'emptyOutput',
  AUDIO_CONVERSION_BACKUP_FAILED: 'backupFailed',
  LIBRARY_MERGE_IN_PROGRESS: 'libraryBusy'
} as const

export const audioConversionErrorLabel = (message: string) => {
  const code = message.match(/\b(?:AUDIO_CONVERSION_[A-Z_]+|LIBRARY_MERGE_IN_PROGRESS)\b/)?.[0]
  if (code && Object.hasOwn(conversionErrorKeys, code)) {
    return t(`convert.${conversionErrorKeys[code as keyof typeof conversionErrorKeys]}`)
  }
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

const showAudioConversionStartError = (error: unknown) =>
  confirm({
    title: t('convert.startFailed'),
    content: [audioConversionErrorLabel(error instanceof Error ? error.message : String(error))],
    confirmShow: false
  })

const qualityReasonText = (reason: ConversionQualityRisk['reasons'][number]) => {
  if (reason === 'bitrateNotHigher') return t('convert.qualityReasonBitrate')
  return t('convert.qualityReasonLossy')
}

const summarizeQualityRisks = (risks: ConversionQualityRisk[]) => {
  const reasonCounts = new Map<string, number>()
  for (const risk of risks) {
    for (const reason of risk.reasons) {
      reasonCounts.set(reason, (reasonCounts.get(reason) || 0) + 1)
    }
  }
  const reasonLines = [...reasonCounts.entries()].map(([reason, count]) =>
    t('convert.qualityReasonCount', {
      count,
      reason: qualityReasonText(reason as ConversionQualityRisk['reasons'][number])
    })
  )
  return [
    t('convert.qualityWarningLead', { count: risks.length }),
    ...reasonLines,
    t('convert.qualityWarningHint')
  ]
}

/** 有损互转等质量风险：默认只提醒并允许继续，不强制拦截。取消则不开始转换。 */
export const confirmAudioConversionQuality = async (
  files: string[],
  options: Pick<AudioConversionOptions, 'targetFormat' | 'bitrateKbps'>
): Promise<boolean> => {
  const candidates = files.filter(
    (filePath) => !isSameAudioConversionFormat(filePath, options.targetFormat)
  )
  if (candidates.length === 0) return true
  let risks: ConversionQualityRisk[] = []
  try {
    risks = await window.electron.ipcRenderer.invoke('audio:convert:assess-quality-risks', {
      files: candidates,
      targetFormat: options.targetFormat,
      bitrateKbps: options.bitrateKbps
    })
  } catch (error) {
    await showAudioConversionStartError(error)
    return false
  }
  if (!Array.isArray(risks) || risks.length === 0) return true
  const answer = await confirm({
    title: t('convert.qualityWarningTitle'),
    content: summarizeQualityRisks(risks),
    confirmText: t('convert.qualityContinue'),
    cancelText: t('common.cancel')
  })
  return answer === 'confirm'
}

export const requestAudioConversion = async (
  payload: AudioConversionRequest
): Promise<AudioConversionReceipt | null> => {
  const accepted = await confirmAudioConversionQuality(payload.files, payload.options)
  if (!accepted) return null
  try {
    return await window.electron.ipcRenderer.invoke('audio:convert:start', payload)
  } catch (error) {
    await showAudioConversionStartError(error)
    return null
  }
}

const collectSourceExts = (files: string[], allowedSourceExts: string[]) => {
  const allowedExtSet = new Set(allowedSourceExts.map((item) => String(item || '').toLowerCase()))
  return Array.from(
    new Set(
      files
        .map((filePath) => getFileExtension(filePath))
        .filter((extension) => allowedExtSet.has(extension))
    )
  )
}

export const collectFilesForAudioConvert = async (songLists: SongListScanRequest[]) => {
  const result: CollectFilesForAudioConvertResult | null = await window.electron.ipcRenderer
    .invoke('audio:convert:collect-files', { songLists, titleKey: 'convert.scanningSourceFiles' })
    .catch(() => null)
  if (!result || !('files' in result) || !Array.isArray(result.files)) {
    await confirm({
      title: t('common.error'),
      content: [t('playlist.scanIncomplete')],
      confirmShow: false
    })
    return null
  }
  return uniqueRendererFilePaths(result.files.filter((file) => typeof file === 'string'))
}

export const startAudioConvertFromFiles = async ({
  files,
  songListUUID,
  songListUUIDs,
  allowedSourceExts,
  presetTargetFormat,
  lockTargetFormat = false,
  excludeSameFormatAsTarget = false,
  skipExistingTargetCopies = false
}: StartAudioConvertFromFilesArgs): Promise<StartAudioConvertFromFilesResult> => {
  const uniqueFiles = uniqueRendererFilePaths(files)
  const filteredFiles =
    excludeSameFormatAsTarget && presetTargetFormat
      ? uniqueFiles.filter((file) => !isSameAudioConversionFormat(file, presetTargetFormat))
      : uniqueFiles

  if (filteredFiles.length === 0) {
    return { status: 'no-files', files: filteredFiles }
  }

  const sourceExts = collectSourceExts(filteredFiles, allowedSourceExts)
  const { default: openConvertDialog } = await import('@renderer/components/audioConvertDialog')
  const dialogResult = (await openConvertDialog({
    sourceExts,
    presetTargetFormat,
    lockTargetFormat
  })) as AudioConvertDialogResult

  if (dialogResult === 'cancel' || 'files' in dialogResult) {
    return { status: 'cancel', files: filteredFiles }
  }

  let filesToConvert = filteredFiles
  if (skipExistingTargetCopies && dialogResult.strategy === 'new_file') {
    const payload: FilterExistingTargetCopiesPayload = {
      files: filteredFiles,
      targetFormat: dialogResult.targetFormat,
      outputDir: dialogResult.outputDir
    }
    try {
      const result: string[] = await window.electron.ipcRenderer.invoke(
        'audio:convert:filter-existing-target-copies',
        payload
      )
      filesToConvert = uniqueRendererFilePaths(result)
    } catch (error) {
      await showAudioConversionStartError(error)
      return { status: 'failed', files: filteredFiles }
    }
    if (filesToConvert.length === 0) {
      return { status: 'no-files', files: filesToConvert }
    }
  }

  const receipt = await requestAudioConversion({
    files: filesToConvert,
    options: dialogResult,
    songListUUID,
    songListUUIDs
  })

  return { status: receipt ? 'started' : 'failed', files: filesToConvert }
}
