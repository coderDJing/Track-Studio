import { isSameAudioConversionFormat, type AudioConversionOptions } from './audioConversion'
import type { SupportedAudioFormat } from './audioFormats'
import { SUPPORTED_AUDIO_FORMATS } from './audioFormats'

/** 明确有损的容器/扩展名；作为源时互转默认提醒。 */
const LOSSY_FORMATS = new Set<SupportedAudioFormat>([
  'mp3',
  'ogg',
  'opus',
  'aac',
  'wma',
  'ac3',
  'dts',
  'webm'
])

/** FRKB 转到这些格式时走有损编码（含 m4a/mp4 → AAC）。 */
const LOSSY_TARGET_FORMATS = new Set<SupportedAudioFormat>([...LOSSY_FORMATS, 'm4a', 'mp4'])

/** 明确无损；转到有损是常规导出，不提醒。 */
const LOSSLESS_FORMATS = new Set<SupportedAudioFormat>([
  'wav',
  'flac',
  'aif',
  'aiff',
  'ape',
  'tak',
  'tta',
  'wv'
])

export type ConversionQualityReason = 'lossyToLossy' | 'bitrateNotHigher'

export type ConversionQualityAssessmentInput = {
  filePath: string
  targetFormat: SupportedAudioFormat
  /** 来自探测；未知时按扩展名保守判断。 */
  sourceLossy?: boolean | null
  sourceBitrateKbps?: number | null
  targetBitrateKbps?: number | null
}

export type ConversionQualityRisk = {
  filePath: string
  reasons: ConversionQualityReason[]
}

const supportedFormatSet = new Set<string>(SUPPORTED_AUDIO_FORMATS)

export const audioFormatFromPath = (filePath: string): SupportedAudioFormat | null => {
  const ext = String(filePath || '')
    .toLowerCase()
    .match(/\.([^\\/.]+)$/)?.[1]
  if (!ext) return null
  if (ext === 'aif' || ext === 'aiff') return ext
  return supportedFormatSet.has(ext) ? (ext as SupportedAudioFormat) : null
}

export const isLossyAudioFormat = (format: SupportedAudioFormat): boolean =>
  LOSSY_FORMATS.has(format)

export const isLossyConversionTarget = (format: SupportedAudioFormat): boolean =>
  LOSSY_TARGET_FORMATS.has(format)

export const isLosslessAudioFormat = (format: SupportedAudioFormat): boolean =>
  LOSSLESS_FORMATS.has(format)

/** 扩展名无法判断时（如 m4a 可能是 AAC 或 ALAC）返回 null。 */
export const lossyByFormatHint = (format: SupportedAudioFormat | null): boolean | null => {
  if (!format) return null
  if (LOSSY_FORMATS.has(format)) return true
  if (LOSSLESS_FORMATS.has(format)) return false
  return null
}

/**
 * 评估单文件是否属于“有损互转 / 目标码率不高于源”的质量风险。
 * 同格式由现有跳过逻辑处理，这里返回空。
 * 源为无损（或无法确认有损）时不提醒，避免把常规 FLAC→MP3 或 ALAC→MP3 吓停。
 */
export const assessConversionQualityRisk = (
  input: ConversionQualityAssessmentInput
): ConversionQualityReason[] => {
  const targetFormat = input.targetFormat
  if (!targetFormat || !isLossyConversionTarget(targetFormat)) return []
  if (isSameAudioConversionFormat(input.filePath, targetFormat)) return []

  const sourceFormat = audioFormatFromPath(input.filePath)
  const sourceLossy =
    typeof input.sourceLossy === 'boolean' ? input.sourceLossy : lossyByFormatHint(sourceFormat)
  if (sourceLossy !== true) return []

  const reasons: ConversionQualityReason[] = ['lossyToLossy']
  const sourceKbps = input.sourceBitrateKbps
  const targetKbps = input.targetBitrateKbps
  if (
    typeof sourceKbps === 'number' &&
    Number.isFinite(sourceKbps) &&
    sourceKbps > 0 &&
    typeof targetKbps === 'number' &&
    Number.isFinite(targetKbps) &&
    targetKbps > 0 &&
    targetKbps <= sourceKbps
  ) {
    reasons.push('bitrateNotHigher')
  }
  return reasons
}

export const collectConversionQualityRisks = (
  files: string[],
  options: Pick<AudioConversionOptions, 'targetFormat' | 'bitrateKbps'>,
  probes?: ReadonlyMap<string, { sourceLossy?: boolean | null; sourceBitrateKbps?: number | null }>
): ConversionQualityRisk[] => {
  const risks: ConversionQualityRisk[] = []
  for (const filePath of files) {
    const probe = probes?.get(filePath)
    const reasons = assessConversionQualityRisk({
      filePath,
      targetFormat: options.targetFormat,
      sourceLossy: probe?.sourceLossy,
      sourceBitrateKbps: probe?.sourceBitrateKbps,
      targetBitrateKbps: options.bitrateKbps
    })
    if (reasons.length) risks.push({ filePath, reasons })
  }
  return risks
}
