export const SPLICE_XFADE_MS_CHOICES = [0, 15, 45, 120] as const
export const DEFAULT_UI_SPLICE_XFADE_MS = 15

export type TrackCut = {
  startSec: number
  endSec: number
  pass: number
  xfadeMs?: number
  gapSec?: number
  gapAtSec?: number
}

function normalizeXfadeMs(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined
  const rounded = Math.round(raw)
  return rounded >= 1 && rounded <= 500 ? rounded : undefined
}

export function isTrackGap(c: TrackCut): c is TrackCut & { gapSec: number; gapAtSec: number } {
  return (
    c.startSec === c.endSec &&
    Number.isFinite(c.gapSec) &&
    (c.gapSec ?? 0) > 0 &&
    Number.isFinite(c.gapAtSec) &&
    (c.gapAtSec ?? -1) >= 0
  )
}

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
        (c.endSec > c.startSec || isTrackGap(c)) &&
        Number.isSafeInteger(c.pass) &&
        c.pass >= 0
    )
    .sort((a, b) => a.pass - b.pass || a.startSec - b.startSec)
  const result: TrackCut[] = []
  const gaps: TrackCut[] = []
  for (const cut of sorted) {
    const { startSec, endSec, pass } = cut
    if (isTrackGap(cut)) {
      gaps.push({ startSec, endSec, pass, gapSec: cut.gapSec, gapAtSec: cut.gapAtSec })
      continue
    }
    const xfadeMs = normalizeXfadeMs(cut.xfadeMs)
    const last = result.at(-1)
    if (last && last.pass === pass && last.endSec >= startSec - 0.00001) {
      last.endSec = Math.max(last.endSec, endSec)
      const mergedXfade = Math.max(last.xfadeMs ?? 0, xfadeMs ?? 0)
      if (mergedXfade > 0) last.xfadeMs = mergedXfade
    } else {
      result.push(
        xfadeMs !== undefined ? { startSec, endSec, pass, xfadeMs } : { startSec, endSec, pass }
      )
    }
  }
  return gaps.length
    ? [...result, ...gaps].sort(
        (a, b) => a.pass - b.pass || a.startSec - b.startSec || a.endSec - b.endSec
      )
    : result
}
