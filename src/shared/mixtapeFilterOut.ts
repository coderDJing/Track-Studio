// Local times on the arranged outgoing track, including loops. The cutoff reaches its
// highest frequency at cutSec; the outgoing track stays silent until endSec.
export type FilterOut = { startSec: number; cutSec: number; endSec: number }
export function readFilterOuts(raw: unknown): FilterOut[] {
  if (!Array.isArray(raw)) return []
  const ranges: FilterOut[] = []
  for (const item of raw) {
    if (!item || ![item.startSec, item.cutSec, item.endSec].every(Number.isFinite)) continue
    const [startSec, cutSec, endSec] = [item.startSec, item.cutSec, item.endSec].map((sec) =>
      Number(sec.toFixed(4))
    )
    if (startSec >= 0 && cutSec > startSec && endSec >= cutSec)
      ranges.push({ startSec, cutSec, endSec })
  }
  return ranges
    .sort((a, b) => a.startSec - b.startSec)
    .reduce<FilterOut[]>((result, range) => {
      if (!result.length || result[result.length - 1].endSec <= range.startSec) result.push(range)
      return result
    }, [])
}
