import type { MixtapeMixFormat } from '@shared/mixtapeStudioExport'
import type { MixtapeWavDepth } from '@shared/mixtapeWav'
import {
  MIXTAPE_VIDEO_THEME_IDS,
  type MixtapeVideoAspect,
  type MixtapeVideoCoverMode,
  type MixtapeVideoExportSettings,
  type MixtapeVideoTheme,
  type MixtapeVideoVisualizer
} from '@shared/mixtapeVideoExport'

export type ExportFormatChoice = MixtapeMixFormat | 'wav24' | 'wav32f'
export type MixtapeExportSettings = {
  masterGainDb?: number
  range?: { start: number; end: number }
  outputFormat: MixtapeMixFormat
  bitDepth?: MixtapeWavDepth
  cueSheet?: boolean
  splitTracks?: boolean
  exportBuses?: boolean
  exportStemBuses?: boolean
  videoOptions?: MixtapeVideoExportSettings
  limiter?: boolean
  tailSec?: number
}
export const isExportTail = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 10

const prefKey = (clip: boolean) => 'frkb_mixtape_studio_export_v1_' + (clip ? 'clip' : 'mix')
export function readExportPreferences(clip: boolean, initial: MixtapeMixFormat) {
  let stored: Record<string, unknown> = {}
  try {
    const data: unknown = JSON.parse(localStorage.getItem(prefKey(clip)) || 'null')
    if (data && typeof data === 'object' && !Array.isArray(data))
      stored = data as Record<string, unknown>
  } catch {}
  const value = stored.format
  const format: ExportFormatChoice =
    value === 'wav' ||
    value === 'wav24' ||
    value === 'wav32f' ||
    (!clip && (value === 'mp3' || value === 'flac' || value === 'mp4'))
      ? value
      : clip
        ? 'wav'
        : initial === 'wav'
          ? 'wav24'
          : initial
  const videoAspect: MixtapeVideoAspect = stored.videoAspect === '9:16' ? '9:16' : '16:9'
  const videoVisualizer: MixtapeVideoVisualizer =
    stored.videoVisualizer === 'spectrum' || stored.videoVisualizer === 'minimal'
      ? stored.videoVisualizer
      : 'waveform'
  const videoTheme: MixtapeVideoTheme = MIXTAPE_VIDEO_THEME_IDS.includes(
    stored.videoTheme as MixtapeVideoTheme
  )
    ? (stored.videoTheme as MixtapeVideoTheme)
    : 'cyberBlue'
  const videoWatermark =
    typeof stored.videoWatermark === 'string' ? stored.videoWatermark.slice(0, 60) : ''
  const videoShowCountdown = stored.videoShowCountdown !== false
  const videoCustomCoverPath =
    typeof stored.videoCustomCoverPath === 'string' ? stored.videoCustomCoverPath.trim() : ''
  const videoCustomCoverMode: MixtapeVideoCoverMode =
    stored.videoCustomCoverMode === 'override' ? 'override' : 'fallback'
  return {
    format,
    cueSheet: !clip && stored.cueSheet === true,
    limiter: !clip && stored.limiter === true,
    tailSec: !clip && isExportTail(stored.tailSec) ? stored.tailSec : undefined,
    videoAspect,
    videoVisualizer,
    videoTheme,
    videoWatermark,
    videoShowCountdown,
    videoCustomCoverPath,
    videoCustomCoverMode
  }
}
export function rememberExportPreferences(clip: boolean, settings: MixtapeExportSettings) {
  const format: ExportFormatChoice =
    !clip && settings.outputFormat !== 'wav'
      ? settings.outputFormat
      : settings.bitDepth === 32
        ? 'wav32f'
        : settings.bitDepth === 24
          ? 'wav24'
          : 'wav'
  const saved = readExportPreferences(clip, 'wav')
  const cueSheet =
    settings.range || settings.outputFormat !== 'wav' ? saved.cueSheet : settings.cueSheet
  const tailSec = settings.range ? saved.tailSec : settings.tailSec
  const videoAspect = settings.videoOptions?.aspect ?? saved.videoAspect
  const videoVisualizer = settings.videoOptions?.visualizer ?? saved.videoVisualizer
  const videoTheme = settings.videoOptions?.theme ?? saved.videoTheme
  const videoWatermark =
    settings.videoOptions?.watermark !== undefined
      ? settings.videoOptions.watermark.slice(0, 60)
      : saved.videoWatermark
  const videoShowCountdown = settings.videoOptions?.showCountdown ?? saved.videoShowCountdown
  const videoCustomCoverPath =
    settings.videoOptions?.customCoverPath !== undefined
      ? settings.videoOptions.customCoverPath.trim()
      : saved.videoCustomCoverPath
  const videoCustomCoverMode = settings.videoOptions?.customCoverMode ?? saved.videoCustomCoverMode
  try {
    localStorage.setItem(
      prefKey(clip),
      JSON.stringify(
        clip
          ? { format }
          : {
              format,
              cueSheet,
              limiter: settings.limiter,
              tailSec,
              videoAspect,
              videoVisualizer,
              videoTheme,
              videoWatermark,
              videoShowCountdown,
              videoCustomCoverPath,
              videoCustomCoverMode
            }
      )
    )
  } catch {}
}
