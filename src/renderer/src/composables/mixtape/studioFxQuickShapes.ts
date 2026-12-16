import {
  STUDIO_FILTER_MIN_Q,
  STUDIO_FILTER_MAX_Q,
  type StudioFxPoint
} from '@shared/mixtapeStudioTransitionFx'

export const STUDIO_FX_QUICK_SHAPES = ['rampUp', 'arch', 'valley', 'hold', 'rampDown'] as const

export type StudioFxQuickShape = (typeof STUDIO_FX_QUICK_SHAPES)[number]

export const STUDIO_FX_QUICK_SHAPE_META: ReadonlyArray<{
  id: StudioFxQuickShape
  icon: string
  labelKey: string
}> = [
  { id: 'rampUp', icon: '↗', labelKey: 'mixtape.studio.fxShapeRampUp' },
  { id: 'arch', icon: '⌒', labelKey: 'mixtape.studio.fxShapeArch' },
  { id: 'valley', icon: '⌣', labelKey: 'mixtape.studio.fxShapeValley' },
  { id: 'hold', icon: '⊓', labelKey: 'mixtape.studio.fxShapeHold' },
  { id: 'rampDown', icon: '↘', labelKey: 'mixtape.studio.fxShapeRampDown' }
]

export function buildQuickFxShapeCurve(
  shape: StudioFxQuickShape,
  bipolar: boolean
): StudioFxPoint[] {
  if (bipolar) {
    switch (shape) {
      case 'rampUp':
        return [
          { at: 0, amount: 0 },
          { at: 0.94, amount: 0.85 },
          { at: 1, amount: 0 }
        ]
      case 'arch':
        return [
          { at: 0, amount: 0 },
          { at: 0.5, amount: -0.8 },
          { at: 1, amount: 0 }
        ]
      case 'valley':
        return [
          { at: 0, amount: 0.75 },
          { at: 0.5, amount: 0 },
          { at: 1, amount: 0.75 }
        ]
      case 'hold':
        return [
          { at: 0, amount: 0 },
          { at: 0.05, amount: 0.8 },
          { at: 0.95, amount: 0.8 },
          { at: 1, amount: 0 }
        ]
      case 'rampDown':
        return [
          { at: 0, amount: 0 },
          { at: 0.06, amount: 0.85 },
          { at: 1, amount: 0 }
        ]
    }
  }
  switch (shape) {
    case 'rampUp':
      return [
        { at: 0, amount: 0 },
        { at: 0.96, amount: 1 },
        { at: 1, amount: 0 }
      ]
    case 'arch':
      return [
        { at: 0, amount: 0 },
        { at: 0.5, amount: 1 },
        { at: 1, amount: 0 }
      ]
    case 'valley':
      return [
        { at: 0, amount: 1 },
        { at: 0.5, amount: 0 },
        { at: 1, amount: 1 }
      ]
    case 'hold':
      return [
        { at: 0, amount: 0 },
        { at: 0.04, amount: 1 },
        { at: 0.96, amount: 1 },
        { at: 1, amount: 0 }
      ]
    case 'rampDown':
      return [
        { at: 0, amount: 0 },
        { at: 0.04, amount: 1 },
        { at: 1, amount: 0 }
      ]
  }
}

export function formatStudioFxAxisValue(params: {
  value: number
  secondary: boolean
  bipolar: boolean
  pitch: boolean
  trans: boolean
  delayFeedback: number
  pitchAxisLabel: string
  formatDeckFilter: (value: number) => string
}): string {
  const { value, secondary, bipolar, pitch, trans, delayFeedback, pitchAxisLabel } = params
  if (secondary) {
    if (bipolar) {
      const q = STUDIO_FILTER_MIN_Q + (STUDIO_FILTER_MAX_Q - STUDIO_FILTER_MIN_Q) * value
      return `Q ${q.toFixed(2)}`
    }
    if (pitch) {
      return `${(24 * value - 12).toFixed(2)} ${pitchAxisLabel}`
    }
    return `${Math.round(value * (trans ? 1 : delayFeedback) * 100)}%`
  }
  if (bipolar) {
    return params.formatDeckFilter(Math.round((value - 0.5) * 200))
  }
  return `${Math.round(value * 100)}%`
}

export function stepClampedPercent(current: number, delta: number, max = 100, min = 0): number {
  return Math.min(max, Math.max(min, Math.round(current + delta)))
}
