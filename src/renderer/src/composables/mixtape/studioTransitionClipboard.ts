import { shallowRef } from 'vue'
import type { MixtapeTrack } from './types'
import type { TransitionDirectoryRow } from './transitionDirectory'
import {
  capturePersonalPreset,
  planPersonalTransition,
  presetSides,
  type PersonalPreset
} from './studioPersonalPresets'

export type StudioTransitionClipboardEntry = {
  preset: PersonalPreset
  label: string
}

export const copiedTransitionClipboard = shallowRef<StudioTransitionClipboardEntry | null>(null)

export function canCopyStudioTransition(
  row: TransitionDirectoryRow,
  sourceDurationOf: (track: MixtapeTrack) => number
): boolean {
  const sides = presetSides(row, sourceDurationOf)
  return sides.length === 2 && sides.every((side) => side.windows.length > 0)
}

export function copyStudioTransition(
  row: TransitionDirectoryRow,
  sourceDurationOf: (track: MixtapeTrack) => number,
  label: string
): boolean {
  const sides = presetSides(row, sourceDurationOf)
  if (sides.length !== 2 || !sides.every((side) => side.windows.length > 0)) return false
  const captured = capturePersonalPreset(label.trim() || 'Transition', sides)
  if (!captured) return false
  copiedTransitionClipboard.value = { preset: captured, label: label.trim() || 'Transition' }
  return true
}

export function canPasteStudioTransition(
  row: TransitionDirectoryRow,
  sourceDurationOf: (track: MixtapeTrack) => number
): boolean {
  if (!copiedTransitionClipboard.value) return false
  const sides = presetSides(row, sourceDurationOf)
  return sides.length === 2 && sides.every((side) => !side.repeated && side.windows.length === 1)
}

export function planPasteStudioTransition(
  row: TransitionDirectoryRow,
  sourceDurationOf: (track: MixtapeTrack) => number
) {
  const entry = copiedTransitionClipboard.value
  if (!entry) return null
  const sides = presetSides(row, sourceDurationOf)
  if (sides.length !== 2 || !sides.every((side) => !side.repeated && side.windows.length === 1)) {
    return null
  }
  return planPersonalTransition(entry.preset, sides)
}
