// A split is an edit boundary, not a removed range or a silence in the playback map.
export type TrackSplit = { sourceSec: number; pass: number }

export function readTrackSplits(value: unknown): TrackSplit[] {
  if (!Array.isArray(value)) return []
  const points: TrackSplit[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const { sourceSec, pass } = item
    if (Number.isFinite(sourceSec) && sourceSec > 0 && Number.isSafeInteger(pass) && pass >= 0)
      points.push({ sourceSec, pass })
  }
  return points
    .sort((a, b) => a.pass - b.pass || a.sourceSec - b.sourceSec)
    .filter(
      (point, i, all) =>
        !i || point.pass !== all[i - 1].pass || point.sourceSec - all[i - 1].sourceSec > 0.0001
    )
}
