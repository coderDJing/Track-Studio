// Coordinates use the source's arranged waveform time, so trimming a clip is reversible.
export type SampleVolumePoint = { sec: number; db: number }
export const SAMPLE_CURVE_MIN_DB = -36
export const SAMPLE_CURVE_MAX_DB = 12

export function readSampleVolume(value: unknown): SampleVolumePoint[] {
  if (!Array.isArray(value)) return []
  const points = new Map<number, SampleVolumePoint>()
  for (const item of value) {
    if (!item || !Number.isFinite(item.sec) || item.sec < 0 || !Number.isFinite(item.db)) continue
    const sec = Number(item.sec.toFixed(4))
    const db = Math.max(
      SAMPLE_CURVE_MIN_DB,
      Math.min(SAMPLE_CURVE_MAX_DB, Number(item.db.toFixed(1)))
    )
    points.set(sec, { sec, db })
  }
  return [...points.values()].sort((a, b) => a.sec - b.sec)
}

export function sampleVolumeAt(points: readonly SampleVolumePoint[], sec: number) {
  if (!points.length) return 0
  const i = points.findIndex((p) => p.sec >= sec)
  if (i < 0) return points[points.length - 1].db
  if (!i) return points[0].db
  const a = points[i - 1],
    b = points[i]
  return a.db + ((b.db - a.db) * (sec - a.sec)) / (b.sec - a.sec)
}

export function visibleSampleVolume(
  points: readonly SampleVolumePoint[],
  start: number,
  end: number
) {
  return [
    { sec: start, db: sampleVolumeAt(points, start) },
    ...points.filter((p) => p.sec > start && p.sec < end),
    { sec: end, db: sampleVolumeAt(points, end) }
  ]
}

export const sampleFilterHz = (value: number) => Math.min(20000, 20000 * 2 ** (value / 4))
