import type { StudioTransitionPreset } from './clubCraftTransitionPresets'
import type { InspectorEnergyTrend } from './studioInspectorSummary'
import type { StudioTransitionCategory } from './studioTransitionControls'

export type TransitionAdviceReason =
  | 'vocalClashStem'
  | 'vocalClashFilter'
  | 'bassClash'
  | 'largeBpmGap'
  | 'keyClash'
  | 'energyLift'
  | 'energyCool'
  | 'smoothHarmonic'

export type TransitionPrescription = {
  preset: StudioTransitionPreset
  category: Extract<StudioTransitionCategory, 'curves' | 'stems'>
  bars: 2 | 4 | 8 | 16
  reason: TransitionAdviceReason
}

export type TransitionAdvisorInput = {
  bpms: readonly (number | null | undefined)[]
  compatible: boolean | null
  energyTrend: InspectorEnergyTrend
  hasUnresolvedVocalClash: boolean
  hasUnresolvedBassClash: boolean
  stemsReady: boolean
}

export function computeTransitionBpmGapRatio(bpms: readonly (number | null | undefined)[]): number {
  const valid = bpms.filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0
  )
  if (valid.length < 2) return 0
  const minBpm = Math.min(valid[0], valid[1])
  return minBpm > 0 ? Math.abs(valid[1] - valid[0]) / minBpm : 0
}

export function recommendTransitionPrescriptions(
  input: TransitionAdvisorInput
): TransitionPrescription[] {
  const candidates: TransitionPrescription[] = []
  const push = (item: TransitionPrescription) => {
    if (!candidates.some((existing) => existing.preset === item.preset)) {
      candidates.push(item)
    }
  }

  const bpmGap = computeTransitionBpmGapRatio(input.bpms)

  if (input.hasUnresolvedVocalClash) {
    if (input.stemsReady) {
      push({ preset: 'stemSwap', category: 'stems', bars: 8, reason: 'vocalClashStem' })
    }
    push({ preset: 'hpfSweep', category: 'curves', bars: 8, reason: 'vocalClashFilter' })
    push({ preset: 'echoOut', category: 'curves', bars: 4, reason: 'vocalClashFilter' })
  }

  if (bpmGap > 0.08) {
    push({ preset: 'echoOut', category: 'curves', bars: 4, reason: 'largeBpmGap' })
    push({ preset: 'brakeStop', category: 'curves', bars: 2, reason: 'largeBpmGap' })
  }

  if (input.compatible === false) {
    push({ preset: 'echoOut', category: 'curves', bars: 4, reason: 'keyClash' })
    push({ preset: 'bassSwap', category: 'curves', bars: 4, reason: 'keyClash' })
    push({ preset: 'hardCut', category: 'curves', bars: 2, reason: 'keyClash' })
  }

  if (input.hasUnresolvedBassClash) {
    push({ preset: 'bassSwap', category: 'curves', bars: 8, reason: 'bassClash' })
    if (input.stemsReady) {
      push({ preset: 'stemBlend', category: 'stems', bars: 8, reason: 'bassClash' })
    }
  }

  if (input.energyTrend === 'lift') {
    push({ preset: 'rollDrop', category: 'curves', bars: 4, reason: 'energyLift' })
    push({ preset: 'bassSwap', category: 'curves', bars: 8, reason: 'energyLift' })
  } else if (input.energyTrend === 'cool') {
    push({ preset: 'reverbWash', category: 'curves', bars: 8, reason: 'energyCool' })
    push({ preset: 'lpfSweep', category: 'curves', bars: 8, reason: 'energyCool' })
  }

  if (input.stemsReady) {
    push({ preset: 'stemBlend', category: 'stems', bars: 16, reason: 'smoothHarmonic' })
  }
  push({ preset: 'bassSwap', category: 'curves', bars: 16, reason: 'smoothHarmonic' })
  push({ preset: 'hpfSweep', category: 'curves', bars: 8, reason: 'smoothHarmonic' })
  push({ preset: 'crossfade', category: 'curves', bars: 8, reason: 'smoothHarmonic' })

  return candidates.slice(0, 3)
}
