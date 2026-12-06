import { FIXED_MIXTAPE_STEM_MODE } from '@shared/mixtapeStemMode'

export type MixtapeMixMode = 'eq' | 'stem'
export type MixtapeStemMode = typeof FIXED_MIXTAPE_STEM_MODE

export const DEFAULT_MIXTAPE_MIX_MODE: MixtapeMixMode = 'stem'

export function normalizeMixtapeMixMode(value: unknown): MixtapeMixMode {
  return value === 'eq' ? 'eq' : 'stem'
}
