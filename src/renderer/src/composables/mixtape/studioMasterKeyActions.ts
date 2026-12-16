import type { ChapterExportFormat } from '@renderer/components/mixtapeChapterDialogFormat'

export type MasterPanelSection = 'bus' | 'mixer' | 'vst'

export const EXPORT_PRESET_SHORTCUT_IDS = [
  'club',
  'streaming',
  'video',
  'lossless',
  'master'
] as const

export type ExportPresetShortcutId = (typeof EXPORT_PRESET_SHORTCUT_IDS)[number]

export const CHAPTER_FORMAT_SHORTCUTS: readonly ChapterExportFormat[] = [
  'youtube',
  'soundcloud',
  'numbered',
  'plain',
  'markdown',
  'cue'
]

export function resolveMasterSectionStep(
  current: MasterPanelSection,
  delta: 1 | -1,
  vstDisabled: boolean
): MasterPanelSection {
  const sections: MasterPanelSection[] = vstDisabled ? ['bus', 'mixer'] : ['bus', 'mixer', 'vst']
  const currentIndex = sections.indexOf(current)
  const safeIndex = currentIndex < 0 ? 0 : currentIndex
  const nextIndex = Math.max(0, Math.min(sections.length - 1, safeIndex + delta))
  return sections[nextIndex] ?? current
}

export function resolveExportPresetByShortcut(key: string): ExportPresetShortcutId | null {
  if (!/^[1-5]$/.test(key)) return null
  return EXPORT_PRESET_SHORTCUT_IDS[Number(key) - 1] ?? null
}

export function resolveChapterFormatByShortcut(key: string): ChapterExportFormat | null {
  if (!/^[1-6]$/.test(key)) return null
  return CHAPTER_FORMAT_SHORTCUTS[Number(key) - 1] ?? null
}
