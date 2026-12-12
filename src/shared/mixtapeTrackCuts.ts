export type TrackCut = { startSec: number; endSec: number; pass: number }

// Source seconds keep a splice attached to the same audio through tempo and grid changes.
export function normalizeTrackCuts(value: unknown): TrackCut[] {
  if (!Array.isArray(value)) return []
  const sorted = value
    .filter(
      (c): c is TrackCut =>
        !!c &&
        Number.isFinite(c.startSec) &&
        Number.isFinite(c.endSec) &&
        c.startSec >= 0 &&
        c.endSec > c.startSec &&
        Number.isSafeInteger(c.pass) &&
        c.pass >= 0
    )
    .sort((a, b) => a.pass - b.pass || a.startSec - b.startSec)
  const result: TrackCut[] = []
  for (const { startSec, endSec, pass } of sorted) {
    const last = result.at(-1)
    if (last && last.pass === pass && last.endSec >= startSec - 0.00001)
      last.endSec = Math.max(last.endSec, endSec)
    else result.push({ startSec, endSec, pass })
  }
  return result
}
