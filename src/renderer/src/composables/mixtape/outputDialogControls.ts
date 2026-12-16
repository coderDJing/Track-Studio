import { formatTransitionTime } from '@shared/playerTime'
import { masterGainRange, type MixtapeMixFormat } from '@shared/mixtapeStudioExport'
import type { ExportFormatChoice } from './mixtapeExportPreferences'
import type { TransitionRange } from './transitionPresets'

export const EXPORT_PRESETS = [
  { id: 'club', format: 'wav24' as ExportFormatChoice, cueSheet: true, gainDb: 0 },
  { id: 'streaming', format: 'mp3' as ExportFormatChoice, cueSheet: false, gainDb: -1 },
  { id: 'video', format: 'mp4' as ExportFormatChoice, cueSheet: false, gainDb: -1 },
  { id: 'lossless', format: 'flac' as ExportFormatChoice, cueSheet: false, gainDb: 0 },
  { id: 'master', format: 'wav32f' as ExportFormatChoice, cueSheet: true, gainDb: 0 }
] as const

export type ExportPresetDefinition = (typeof EXPORT_PRESETS)[number]
export type ExportPresetId = ExportPresetDefinition['id']

export function resolveActiveExportPresetId(
  format: ExportFormatChoice,
  gainDb: number,
  cueSheet: boolean
): ExportPresetId | '' {
  return (
    EXPORT_PRESETS.find(
      (preset) =>
        preset.format === format &&
        Math.abs(preset.gainDb - gainDb) < 0.05 &&
        (!preset.format.startsWith('wav') || preset.cueSheet === cueSheet)
    )?.id ?? ''
  )
}

export function formatExportRangeFilename(baseFilename: string, span?: TransitionRange): string {
  if (!span) return baseFilename
  const stamp = (sec: number) => formatTransitionTime(sec).replace(':', '-')
  return (
    baseFilename.replace(/\.(wav|mp3|flac|mp4)$/i, '') +
    ' · ' +
    stamp(span.start) +
    '–' +
    stamp(span.end)
  )
}

export function stepExportListValue<T>(
  list: readonly T[],
  current: T,
  deltaX: number,
  deltaY: number
): T | undefined {
  const delta = Math.abs(deltaY) >= Math.abs(deltaX) ? deltaY : deltaX
  if (!delta || list.length < 2) return undefined
  const idx = list.indexOf(current)
  const baseIdx = idx < 0 ? 0 : idx
  const next = list[Math.max(0, Math.min(list.length - 1, baseIdx + (delta > 0 ? 1 : -1)))]
  return next !== current ? next : undefined
}

export function nudgeExportMasterGainDb(currentDb: number, deltaDb: number): number {
  return Number(
    Math.max(masterGainRange.min, Math.min(masterGainRange.max, currentDb + deltaDb)).toFixed(1)
  )
}

export function nudgeExportTailSec(
  currentTail: number | string,
  deltaSec: number,
  fallback = 0
): number {
  const parsed = Number(currentTail)
  const base = Number.isFinite(parsed) ? parsed : fallback
  return Number(Math.max(0, Math.min(10, base + deltaSec)).toFixed(1))
}

export function resolveExportOutputFormat(choice: ExportFormatChoice): MixtapeMixFormat {
  return choice === 'mp3' || choice === 'flac' || choice === 'mp4' ? choice : 'wav'
}

export function resolveExportBitDepth(choice: ExportFormatChoice): 16 | 24 | 32 {
  if (choice === 'wav32f') return 32
  if (choice === 'wav24' || choice === 'flac') return 24
  return 16
}
