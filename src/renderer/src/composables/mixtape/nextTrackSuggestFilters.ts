import type { NextTrackSuggestion } from '@shared/mixtapeNextTrackSuggest'

export const SUGGEST_BPM_LIMIT_STEPS = [0, 3, 6] as const
export type SuggestBpmLimit = (typeof SUGGEST_BPM_LIMIT_STEPS)[number]

export const SUGGEST_ENERGY_DIR_STEPS = ['all', 'up', 'steady', 'down'] as const
export type SuggestEnergyDir = (typeof SUGGEST_ENERGY_DIR_STEPS)[number]

export function stepSuggestBpmLimit(
  current: SuggestBpmLimit,
  direction: -1 | 1 = 1
): SuggestBpmLimit {
  const idx = SUGGEST_BPM_LIMIT_STEPS.indexOf(current)
  const nextIdx =
    idx < 0
      ? 0
      : (idx + direction + SUGGEST_BPM_LIMIT_STEPS.length) % SUGGEST_BPM_LIMIT_STEPS.length
  return SUGGEST_BPM_LIMIT_STEPS[nextIdx]
}

export function stepSuggestEnergyDir(
  current: SuggestEnergyDir,
  direction: -1 | 1 = 1
): SuggestEnergyDir {
  const idx = SUGGEST_ENERGY_DIR_STEPS.indexOf(current)
  const nextIdx =
    idx < 0
      ? 0
      : (idx + direction + SUGGEST_ENERGY_DIR_STEPS.length) % SUGGEST_ENERGY_DIR_STEPS.length
  return SUGGEST_ENERGY_DIR_STEPS[nextIdx]
}

export function filterNextTrackSuggestions(params: {
  suggestions: readonly NextTrackSuggestion[]
  onlyHarmonic: boolean
  bpmLimit: SuggestBpmLimit
  energyDir: SuggestEnergyDir
  refEnergy?: number
  query: string
}): NextTrackSuggestion[] {
  const { suggestions, onlyHarmonic, bpmLimit, energyDir, refEnergy, query } = params
  const q = query.trim().toLowerCase()
  return suggestions.filter((item) => {
    if (onlyHarmonic && (item.move === 'distant' || item.move === 'unknown')) return false
    if (bpmLimit > 0 && Math.abs(item.bpmPercent) > bpmLimit) return false
    if (energyDir !== 'all' && typeof refEnergy === 'number' && Number.isFinite(refEnergy)) {
      if (typeof item.energyScore !== 'number' || !Number.isFinite(item.energyScore)) return false
      if (energyDir === 'up' && item.energyScore < refEnergy + 0.04) return false
      if (energyDir === 'down' && item.energyScore > refEnergy - 0.04) return false
      if (energyDir === 'steady' && Math.abs(item.energyScore - refEnergy) > 0.08) return false
    }
    if (!q) return true
    return `${item.title} ${item.artist} ${item.key} ${item.bpm}`.toLowerCase().includes(q)
  })
}
