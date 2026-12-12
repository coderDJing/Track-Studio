import { mapMixEnvelopeGainToYPercent, sampleMixEnvelopeAtSec } from './gainEnvelope'
import type { MixtapeEnvelopeParamId, MixtapeGainPoint } from './types'

export const studioToneParams = [
  { id: 'volume', label: 'mixtape.mixParamVolume' },
  { id: 'low', label: 'mixtape.mixParamLow' },
  { id: 'mid', label: 'mixtape.mixParamMid' },
  { id: 'high', label: 'mixtape.mixParamHigh' }
] as const

export const studioCurveKeys = (transition: boolean, stemOnly: boolean) => {
  const tone = stemOnly ? (['volume'] as const) : studioToneParams.map((option) => option.id)
  return transition ? [...tone, ...studioStemParams] : [...tone, 'gain' as const]
}

export type StudioTransitionCategory = 'curves' | 'stems' | 'effects'

export const studioCurveViews = ['waveform', 'volume', 'eq', 'stems'] as const
export type StudioCurveView = (typeof studioCurveViews)[number]
export const studioEqParams = ['low', 'mid', 'high'] as const
export const studioStemParams = ['drums', 'bass', 'inst', 'vocal'] as const

type DisplayCurve = {
  param: MixtapeEnvelopeParamId
  points: MixtapeGainPoint[]
  durationSec: number
}
// Use the same projected points as the editor, including cuts and non-linear bends.
// At a crossing the selected line wins. Two indistinguishable reference lines
// require choosing a lane explicitly so a drag cannot edit the wrong band.
export function pickStudioCurve(
  active: DisplayCurve,
  others: DisplayCurve[],
  x: number,
  y: number,
  height: number
) {
  if (!(height > 0 && x >= 0 && x <= 1)) return
  const distance = ({ param, points, durationSec }: DisplayCurve) => {
    const gain = sampleMixEnvelopeAtSec(param, points, x * durationSec)
    return Math.abs(y - (height * mapMixEnvelopeGainToYPercent(param, gain)) / 100)
  }
  const hits = others
    .map((line) => ({ line, d: distance(line) }))
    .filter((hit) => hit.d <= 7)
    .sort((a, b) => a.d - b.d)
  const closest = hits[0]
  if (!closest || closest.d + 1 >= distance(active) || (hits[1] && hits[1].d - closest.d < 1))
    return
  return closest.line.param
}
