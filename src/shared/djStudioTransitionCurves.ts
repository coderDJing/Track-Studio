import type { DjStudioEdit, DjStudioCurve } from './mixtapeDjStudio'
import type { SampleVolumePoint } from './mixtapeSampleVolume'
import type { SampleEqBand } from './mixtapeSampleClips'

const clamp = (v: number) => Math.min(1, Math.max(0, v))
const toDb = (gain: number) => Math.max(-36, 20 * Math.log10(Math.max(0.0001, gain)))
type Field = 'volume' | SampleEqBand

export function djStudioTransitionCurves(edit: DjStudioEdit, side: 0 | 1) {
  const t = edit.transition,
    len = t.beats
  const curves: Partial<Record<Field, DjStudioCurve[]>> = {}
  if (!len) return curves
  for (const { name, params: p } of t.effects) {
    const bass = name === 'AE_Bass_Swap' || name === 'AE_Bass_CrossFade'
    const field = bass ? 'low' : 'volume'
    const level =
      (side ? p.level : p.primaryLevel) ?? (bass ? 0.04 : name === 'AE_Swap' ? -50 : -20)
    const quiet = bass ? Math.max(0, level) : 10 ** (level / 20)
    const points: DjStudioCurve[] = []
    const put = (time: number, gain: number) => points.push({ time, value: toDb(gain) })
    if (name === 'AE_Swap' || name === 'AE_Bass_Swap') {
      const center = clamp(p.effectCenter ?? 0.5) * len
      const edge = Math.max(
        0,
        Math.min(len, center + ((side ? 1 : -1) * Math.max(0, p.beats ?? 0)) / 2)
      )
      put(0, side ? quiet : 1)
      put(Math.max(0, edge - 0.002), side ? quiet : 1)
      put(edge, side ? 1 : quiet)
    } else if (name === 'AE_CrossFade' || name === 'AE_Bass_CrossFade') {
      const range = clamp(p.range ?? (bass ? 1 : 0.5)),
        start = side ? 0 : (1 - range) * len
      put(0, side ? quiet : 1)
      for (let i = 0; i <= 16; i++) {
        const f = i / 16
        const weight = side ? f : !bass && range > 0.5 ? Math.cos((f * Math.PI) / 2) : 1 - f
        put(start + len * range * f, quiet + (1 - quiet) * weight)
      }
    } else continue
    put(len, side ? 1 : quiet)
    curves[field] = points
  }
  for (const field of ['volume', 'low', 'mid', 'high'] as const) {
    const manual = t.sides[side][field]
    if (
      !manual?.length ||
      (field === 'volume' && curves.volume && !t.effects.some((e) => e.name === 'AE_ManualVolume'))
    )
      continue
    curves[field] = manual.map((p) => ({
      time: Math.max(0, Math.min(len, p.time)),
      value: field === 'volume' ? p.value : toDb(p.value)
    }))
  }
  return curves
}

export function curvePointsInClip(
  points: readonly SampleVolumePoint[],
  start: number,
  end: number,
  offset: number
) {
  if (!points.length) return []
  const at = (sec: number) => {
    const i = points.findIndex((p) => p.sec > sec)
    if (i === 0) return points[0].db
    if (i < 0) return points[points.length - 1].db
    const a = points[i - 1],
      b = points[i]
    return a.db + ((b.db - a.db) * (sec - a.sec)) / (b.sec - a.sec)
  }
  return [
    { sec: start, db: at(start) },
    ...points.filter((p) => p.sec > start && p.sec < end),
    { sec: end, db: at(end) }
  ].map((p) => ({ sec: p.sec - start + offset, db: p.db }))
}
