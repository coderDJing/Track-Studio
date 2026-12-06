import type { MixtapeWavDepth } from '@shared/mixtapeWav'

export type ExportFormatChoice = 'wav' | 'wav24' | 'wav32f' | 'mp3'
export type MixtapeExportSettings = {
  outputFormat: 'wav' | 'mp3'
  bitDepth?: MixtapeWavDepth
  cueSheet?: boolean
  limiter?: boolean
  tailSec?: number
}
export const isExportTail = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 10

const prefKey = (clip: boolean) => 'frkb_mixtape_studio_export_v1_' + (clip ? 'clip' : 'mix')
export function readExportPreferences(clip: boolean, initial: 'wav' | 'mp3') {
  let stored: Record<string, unknown> = {}
  try {
    const data: unknown = JSON.parse(localStorage.getItem(prefKey(clip)) || 'null')
    if (data && typeof data === 'object' && !Array.isArray(data))
      stored = data as Record<string, unknown>
  } catch {}
  const value = stored.format
  const format: ExportFormatChoice =
    value === 'wav' || value === 'wav24' || value === 'wav32f' || (!clip && value === 'mp3')
      ? value
      : clip
        ? 'wav'
        : initial === 'wav'
          ? 'wav24'
          : initial
  return {
    format,
    cueSheet: !clip && stored.cueSheet === true,
    limiter: !clip && stored.limiter === true,
    tailSec: !clip && isExportTail(stored.tailSec) ? stored.tailSec : undefined
  }
}
export function rememberExportPreferences(clip: boolean, settings: MixtapeExportSettings) {
  const format: ExportFormatChoice =
    !clip && settings.outputFormat === 'mp3'
      ? 'mp3'
      : settings.bitDepth === 32
        ? 'wav32f'
        : settings.bitDepth === 24
          ? 'wav24'
          : 'wav'
  const cueSheet =
    format === 'mp3' ? readExportPreferences(false, 'wav').cueSheet : settings.cueSheet
  try {
    localStorage.setItem(
      prefKey(clip),
      JSON.stringify(
        clip
          ? { format }
          : { format, cueSheet, limiter: settings.limiter, tailSec: settings.tailSec }
      )
    )
  } catch {}
}
