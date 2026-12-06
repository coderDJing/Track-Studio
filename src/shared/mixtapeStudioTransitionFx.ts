export const studioTransitionEffects = ['filter', 'echo', 'brake', 'noise', 'pump'] as const
export type StudioTransitionEffect = (typeof studioTransitionEffects)[number]
export type StudioTransitionFx = Record<string, StudioTransitionEffect[]>

export function readStudioTransitionEffects(raw: unknown): StudioTransitionEffect[] {
  return Array.isArray(raw) ? studioTransitionEffects.filter((effect) => raw.includes(effect)) : []
}

export function readStudioTransitionFx(raw: unknown): StudioTransitionFx {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return Object.fromEntries(
    Object.entries(raw)
      .map(([id, value]) => [id, readStudioTransitionEffects(value)] as const)
      .filter(([id, effects]) => id && effects.length)
  )
}
