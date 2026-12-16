import type { SupportedAudioFormat } from './audioFormats'

export type AudioConversionOptions = {
  targetFormat: SupportedAudioFormat
  bitrateKbps?: number
  sampleRate?: 44100 | 48000
  channels?: 1 | 2
  preserveMetadata?: boolean
  normalize?: boolean
  strategy: 'new_file' | 'replace'
  overwrite?: boolean
  backupOnReplace?: boolean
  addFingerprint?: boolean
  outputDir?: string
}

export type AudioConversionRequest = {
  files: string[]
  options: AudioConversionOptions
  songListUUID?: string
  songListUUIDs?: string[]
}

export type AudioConversionIssue = {
  filePath: string
  message: string
  stderr?: string
  retainedOutputPath?: string
}

export type AudioConversionSummary = {
  total: number
  success: number
  failed: number
  skipped: number
  overwritten: number
  renamed: number
  backupCount: number
  fingerprintAddedCount: number
  durationMs: number
  cancelledCount: number
  cancelled: boolean
  libraryUpdateFailed?: boolean
  metadataUpdateFailed?: boolean
}

export type AudioConversionReceipt = {
  jobId: string
  songListUUID?: string
  songListUUIDs?: string[]
  summary: AudioConversionSummary
  convertedPaths: string[]
  removedSourcePaths: string[]
  errors: AudioConversionIssue[]
}

export const isSameAudioConversionFormat = (
  filePath: string,
  targetFormat: SupportedAudioFormat
) => {
  const ext = filePath.toLowerCase().match(/\.[^\\/.]+$/)?.[0]
  return targetFormat === 'aif' || targetFormat === 'aiff'
    ? ext === '.aif' || ext === '.aiff'
    : ext === `.${targetFormat}`
}
