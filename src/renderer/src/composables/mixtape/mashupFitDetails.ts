import { measureBarBands, compareBarBands, bandPenalty } from '@shared/mixtapePhraseBands'
import type { TonalAudio } from '@shared/mixtapePhraseHarmony'

export type FitDetail = {
  masked: boolean
  bleed: boolean
  weakest: boolean
  maskingRatio: number
  bleedRatio: number
}

export function mashupFitDetails(
  voice: TonalAudio,
  tonal: TonalAudio,
  removed: TonalAudio,
  duration: number,
  starts: number[],
  scores: (number | null)[]
): FitDetail[] {
  const details = scores.map((score, i) => {
    const start = starts[i],
      end = starts[i + 1] ?? duration
    const bands = score === null ? undefined : measureBarBands(voice, tonal, removed, start, end)
    const ratios = bands ? compareBarBands(bands, bands) : { maskingRatio: 0, bleedRatio: 0 }
    return {
      masked: ratios.maskingRatio >= 0.5,
      bleed: ratios.bleedRatio >= 0.5,
      ...ratios,
      weakest: false
    }
  })
  const { weakest } = assessMashupBars(scores, details)
  if (weakest >= 0) for (let i = weakest; i < weakest + 4; i++) details[i].weakest = true
  return details
}

export function assessMashupBars(scores: (number | null)[], details: FitDetail[]) {
  const adjusted = scores.map((h, i) =>
    h === null ? null : h - (details[i] ? bandPenalty(details[i]) : 0)
  )
  const measured = adjusted.filter((v): v is number => v !== null)
  if (!measured.length) return { rule: 0, weakest: -1 }
  const mean = measured.reduce((a, b) => a + b, 0) / measured.length
  let min = Infinity,
    max = -Infinity,
    index = -1
  for (let i = 0; i + 4 <= adjusted.length; i++) {
    const values = adjusted.slice(i, i + 4).filter((v): v is number => v !== null)
    if (values.length < 2) continue
    const score = values.reduce((a, b) => a + b, 0) / values.length
    if (score < min) {
      min = score
      index = i
    }
    max = Math.max(max, score)
  }
  return {
    rule: Math.max(0, 0.7 * mean + 0.3 * Math.min(mean, min)),
    weakest: max - min > 0.025 ? index : -1
  }
}
