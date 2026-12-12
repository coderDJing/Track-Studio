import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { vstValue, readVstSlots, type VstSlot, type VstPoint } from '@shared/mixtapeVst'
import { thinVstMotion } from './studioVstCurve'

// Persist coordinates on the displayed source waveform, just like sample EQ.
// Expose a zero-based window to the same rack used for full tracks and master.
export function sampleVstWindow(clip: MixtapeSampleClip, duration: number): VstSlot[] {
  const left = clip.sourceStartSec,
    right = left + duration
  return (clip.studioVst ?? []).flatMap((s) => {
    const r = s.range
    if (r && (r.end <= left || r.start >= right)) return []
    const range = r
      ? { start: Math.max(0, r.start - left), end: Math.min(duration, r.end - left) }
      : undefined
    return [
      {
        ...s,
        ...(range ? { range } : {}),
        lanes: s.lanes.map(({ id, points }) => {
          if (points.length === 1) return { id, points: [[0, points[0][1]]] as VstPoint[] }
          const out: VstPoint[] = points
            .filter(([sec]) => sec > left && sec < right)
            .map(([sec, y]) => [sec - left, y])
          if (points[0][0] <= left) out.unshift([0, vstValue(points, left)])
          if (points[points.length - 1][0] >= right) out.push([duration, vstValue(points, right)])
          return { id, points: thinVstMotion(out) }
        })
      }
    ]
  })
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export function storeSampleVst(clip: MixtapeSampleClip, duration: number, chain: VstSlot[]) {
  const left = clip.sourceStartSec,
    right = left + duration
  const visible = sampleVstWindow(clip, duration)
  const old = clip.studioVst ?? []
  const updated = chain.map((slot) => {
    const original = old.find((s) => s.id === slot.id)
    const prev = visible.find((s) => s.id === slot.id)
    const range =
      slot.range &&
      (same(prev?.range, slot.range)
        ? original?.range
        : { start: slot.range.start + left, end: slot.range.end + left })
    const lanes = slot.lanes.map((lane) => {
      const existing = original?.lanes.find((l) => l.id === lane.id)
      if (
        existing &&
        same(
          prev?.lanes.find((l) => l.id === lane.id),
          lane
        )
      )
        return existing
      const points: VstPoint[] = lane.points.map(([sec, value]) => [sec + left, value])
      // A single value sets the whole parameter, even after a left trim.
      const outside = existing && existing.points.length > 1 ? existing.points : []
      return {
        id: lane.id,
        points: thinVstMotion([
          ...outside.filter((p) => p[0] < left),
          ...points,
          ...outside.filter((p) => p[0] > right)
        ])
      }
    })
    return { ...slot, range, lanes }
  })
  // Keep inserts from a trimmed-away portion at their original rack positions.
  for (const [i, s] of old.entries())
    if (!visible.some((item) => item.id === s.id)) updated.splice(i, 0, { ...s, range: s.range })
  const saved = readVstSlots(updated)
  if (saved.length !== updated.length) throw Error('Invalid sample insert chain')
  const next = { ...clip }
  if (saved.length) next.studioVst = saved
  else delete next.studioVst
  return next
}

export function mapSampleVst(slots: VstSlot[], map: (t: number) => number): VstSlot[] {
  return slots.map((s) => ({
    ...s,
    ...(s.range ? { range: { start: map(s.range.start), end: map(s.range.end) } } : {}),
    lanes: s.lanes.map((l) => ({
      id: l.id,
      points: l.points.map(([t, v]): VstPoint => [map(t), v])
    }))
  }))
}
