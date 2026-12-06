export const studioToneParams = [
  { id: 'volume', label: 'mixtape.mixParamVolume' },
  { id: 'low', label: 'mixtape.mixParamLow' },
  { id: 'mid', label: 'mixtape.mixParamMid' },
  { id: 'high', label: 'mixtape.mixParamHigh' }
] as const

export type StudioTransitionCategory = 'curves' | 'stems' | 'effects'

export const studioCurveViews = ['waveform', 'volume', 'eq', 'stems'] as const
export type StudioCurveView = (typeof studioCurveViews)[number]
export const studioEqParams = ['low', 'mid', 'high'] as const
export const studioStemParams = ['drums', 'bass', 'inst', 'vocal'] as const
