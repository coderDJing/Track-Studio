import type { MixtapeChapterTrackInput } from './mixtapeChapterText'
import type { MixtapeWavDepth } from './mixtapeWav'
import type { MixtapeVideoExportSettings } from './mixtapeVideoExport'

export type MixtapeMixFormat = 'wav' | 'mp3' | 'flac' | 'mp4'
export const masterGainRange = { min: -24, max: 12, step: 0.5 } as const
export type MixtapeStreamDestination = {
  masterGainDb?: number
  trimFrames?: { start: number; end: number }
  outputPath: string
  outputFormat: MixtapeMixFormat
  outputFilename: string
  chapters?: MixtapeChapterTrackInput[]
  videoOptions?: MixtapeVideoExportSettings
  videoCoverSources?: Array<{ startSec: number; filePath: string }>
  cueSheet?: boolean
  splitTracks?: boolean
  exportBuses?: boolean
  exportStemBuses?: boolean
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

export type MixtapeExportEstimateFormat = 'wav' | 'wav24' | 'wav32f' | 'flac' | 'mp3' | 'mp4'

const EXPORT_BYTES_PER_SEC: Record<MixtapeExportEstimateFormat, number> = {
  wav: 44100 * 2 * 2,
  wav24: 44100 * 2 * 3,
  wav32f: 44100 * 2 * 4,
  flac: Math.round(44100 * 2 * 3 * 0.58),
  mp3: 40000,
  mp4: 220000
}

export function estimateMixtapeExportBytes(
  durationSec: number,
  format: MixtapeExportEstimateFormat
): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0
  return Math.round(durationSec * (EXPORT_BYTES_PER_SEC[format] ?? EXPORT_BYTES_PER_SEC.wav))
}

export function formatExportFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  const mb = bytes / (1024 * 1024)
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`
  if (mb >= 10) return `${Math.round(mb)} MB`
  return `${Math.max(0.1, mb).toFixed(1)} MB`
}

export function summarizeExportPeakTrim(
  peak: number,
  ceilingDb = -0.1
): {
  peakDb: number
  trimDb: number
  formattedPeakDb: string
  formattedTrimDb: string
} {
  const safePeak = Number.isFinite(peak) && peak > 0 ? peak : 1
  const rawPeakDb = 20 * Math.log10(safePeak)
  const peakDb = Number(rawPeakDb.toFixed(2))
  const rawTrim = Math.min(0, ceilingDb - rawPeakDb)
  const trimDb = Number((Math.floor(rawTrim * 10) / 10).toFixed(1))
  return {
    peakDb,
    trimDb,
    formattedPeakDb: peakDb.toFixed(2),
    formattedTrimDb: trimDb === 0 ? '0.0' : trimDb.toFixed(1)
  }
}

export function formatPeakTimestamp(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0
  return Math.floor(safe / 60) + ':' + (safe % 60).toFixed(3).padStart(6, '0')
}
