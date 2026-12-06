import type { MixtapeChapterTrackInput } from './mixtapeChapterText'
import type { MixtapeWavDepth } from './mixtapeWav'

export type MixtapeStreamDestination = {
  outputPath: string
  outputFormat: 'wav' | 'mp3'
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
