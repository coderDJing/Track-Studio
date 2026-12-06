import { visibleSampleVolume } from './mixtapeSampleVolume'

export const sampleEffectNames = ['echo', 'reverb'] as const
export type SampleEffectName = (typeof sampleEffectNames)[number]
export type SampleEffectPoint = { sec: number; amount: number }
export type SampleEffects = Partial<Record<SampleEffectName, SampleEffectPoint[]>>

export function readSampleEffect(value: unknown): SampleEffectPoint[] {
  if (!Array.isArray(value)) return []
  const points = new Map<number, SampleEffectPoint>()
  for (const point of value) {
    if (!point || !Number.isFinite(point.sec) || point.sec < 0 || !Number.isFinite(point.amount))
      continue
    const sec = Number(point.sec.toFixed(4))
    const amount = Math.max(0, Math.min(1, Number(point.amount.toFixed(3))))
    points.set(sec, { sec, amount })
  }
  return [...points.values()].sort((a, b) => a.sec - b.sec)
}

export function visibleSampleEffect(
  points: readonly SampleEffectPoint[],
  start: number,
  end: number
) {
  return visibleSampleVolume(
    points.map(({ sec, amount }) => ({ sec, db: amount })),
    start,
    end
  ).map(({ sec, db }) => ({ sec, amount: db }))
}
