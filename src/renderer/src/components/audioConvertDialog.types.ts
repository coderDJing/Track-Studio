import type { SupportedAudioFormat } from '../../../shared/audioFormats'

import type { AudioConversionOptions } from '@shared/audioConversion'

export type ConvertOptions = AudioConversionOptions

export type OpenAudioConvertDialogArgs = {
  sourceExts?: string[]
  standaloneMode?: boolean
  presetTargetFormat?: SupportedAudioFormat
  lockTargetFormat?: boolean
  lockNewFile?: boolean
  requireOutputDir?: boolean
}

export type StandaloneConvertPayload = {
  files: string[]
  outputDir?: string
  options: ConvertOptions
}

export type AudioConvertDialogResult = ConvertOptions | StandaloneConvertPayload | 'cancel'
