import type { MixtapeChapterTrackInput } from './mixtapeChapterText'
import type { MixtapeWavDepth } from './mixtapeWav'

export type MixtapeMixFormat = 'wav' | 'mp3' | 'flac'
export const masterGainRange = { min: -24, max: 12, step: 0.5 } as const
export type MixtapeStreamDestination = {
  masterGainDb?: number
  trimFrames?: { start: number; end: number }
  outputPath: string
  outputFormat: MixtapeMixFormat
  outputFilename: string
  chapters?: MixtapeChapterTrackInput[]
  bitDepth?: MixtapeWavDepth
  studioProjectId?: string
}

export type StudioExportPicker = { token: string; fileName: string }

export type StudioExportImportRequest =
  | { token: string; action: 'cancel' }
  | { token: string; action: 'copy'; songListUUID: string; songListPath: string }

export type StudioExportImportResult =
  | { status: 'imported'; filePath: string }
  | { status: 'cancelled' | 'unavailable' | 'changed' | 'invalid-playlist' | 'failed' }

export const STUDIO_EXPORT_COMMENT_PREFIX = 'FRKB Mixtape ['
