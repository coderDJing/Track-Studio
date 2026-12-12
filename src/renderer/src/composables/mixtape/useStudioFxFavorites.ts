import { ref } from 'vue'
import {
  readStudioFxRanges,
  studioTransitionEffects,
  type StudioFxRange,
  type StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'
import { defaultFxCurve } from './studioTransitionFxPlan'

const presetKey = 'mixtape.studio.fxFavorites.v1'
function readFavorites() {
  try {
    const raw = JSON.parse(localStorage.getItem(presetKey) ?? '{}')
    const ranges = readStudioFxRanges(raw)
    const lengths: Partial<Record<StudioTransitionEffect, number>> = {}
    for (const key of studioTransitionEffects) {
      const value = raw?.lengths?.[key]
      if (ranges[key] && typeof value === 'number' && value > 0 && value <= 1000000)
        lengths[key] = value
    }
    return { ranges, lengths }
  } catch {
    return { ranges: {}, lengths: {} }
  }
}
const saved = readFavorites()
const favorites = ref(saved.ranges)
const lengths = ref(saved.lengths)
const error = ref(false)

function remember(effect: StudioTransitionEffect, value?: StudioFxRange, length = 1) {
  const next = { ...favorites.value }
  if (!value) delete next[effect]
  else next[effect] = { ...value, curve: value.curve ?? defaultFxCurve(effect, length) }
  const nextLengths = { ...lengths.value }
  if (value) nextLengths[effect] = length
  else delete nextLengths[effect]
  try {
    localStorage.setItem(presetKey, JSON.stringify({ ...next, lengths: nextLengths }))
    lengths.value = nextLengths
    favorites.value = next
    error.value = false
  } catch {
    error.value = true
  }
}

export function useStudioFxFavorites() {
  return { favorites, lengths, error, remember }
}
