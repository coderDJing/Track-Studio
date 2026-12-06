export type VocalOnlyRange = { startSec: number; endSec: number }

export function mergeTrackRanges(ranges: readonly VocalOnlyRange[]): VocalOnlyRange[] {
  const result: VocalOnlyRange[] = []
  for (const { startSec, endSec } of [...ranges].sort((a, b) => a.startSec - b.startSec)) {
    const previous = result.at(-1)
    if (previous && previous.endSec >= startSec) previous.endSec = Math.max(previous.endSec, endSec)
    else result.push({ startSec, endSec })
  }
  return result
}

export function readVocalOnlyRanges(value: unknown): VocalOnlyRange[] {
  if (!Array.isArray(value)) return []
  const ranges: VocalOnlyRange[] = []
  for (const range of value) {
    if (!range || typeof range !== 'object') continue
    if (!Number.isFinite(range.startSec) || !Number.isFinite(range.endSec)) continue
    const startSec = Number(range.startSec.toFixed(4))
    const endSec = Number(range.endSec.toFixed(4))
    if (startSec >= 0 && endSec > startSec) ranges.push({ startSec, endSec })
  }
  return mergeTrackRanges(ranges)
}

export function excludeTrackRange(ranges: VocalOnlyRange[], cut: VocalOnlyRange) {
  const next: VocalOnlyRange[] = []
  for (const range of ranges) {
    if (range.endSec <= cut.startSec || range.startSec >= cut.endSec) next.push(range)
    else {
      if (range.startSec < cut.startSec)
        next.push({ startSec: range.startSec, endSec: cut.startSec })
      if (range.endSec > cut.endSec) next.push({ startSec: cut.endSec, endSec: range.endSec })
    }
  }
  return next
}

// Arranged track time keeps edits to one occurrence of a repeated passage.
export const muteRangeFields = {
  drums: 'drumsMuteRanges',
  bass: 'bassMuteRanges',
  inst: 'instMuteRanges',
  vocal: 'vocalMuteRanges'
} as const
export const stemRangeFields = [
  ...Object.values(muteRangeFields),
  'instrumentalRanges',
  'vocalOnlyRanges'
] as const
export type StemRangeField = (typeof stemRangeFields)[number]
export function mutedStemId(field: StemRangeField) {
  return Object.entries(muteRangeFields).find(([, key]) => key === field)?.[0]
}
type TrackRanges = Partial<Record<StemRangeField, VocalOnlyRange[]>>

export function hasStemRangeEdits(track: TrackRanges) {
  return stemRangeFields.some((field) => !!track[field]?.length)
}

export function isStemRangeField(field: unknown): field is StemRangeField {
  return stemRangeFields.some((key) => key === field)
}

export function toggleTrackRange(ranges: VocalOnlyRange[], range: VocalOnlyRange) {
  return ranges.some((r) => r.startSec <= range.startSec && r.endSec >= range.endSec)
    ? excludeTrackRange(ranges, range)
    : mergeTrackRanges([...ranges, range])
}

export function trackRangeLabels(track: TrackRanges) {
  const edges = new Set<number>()
  for (const field of stemRangeFields) {
    for (const range of track[field] ?? []) {
      edges.add(range.startSec)
      edges.add(range.endSec)
    }
  }
  const times = [...edges].sort((a, b) => a - b)
  return times.slice(0, -1).flatMap((startSec, i) => {
    const fields = stemRangeFields.filter((field) =>
      track[field]?.some((r) => r.startSec <= startSec && startSec < r.endSec)
    )
    return fields.length ? [{ startSec, endSec: times[i + 1], fields }] : []
  })
}

export type StemRangeAction = StemRangeField | 'backingOnly' | 'clear'
export type StemRangeChange = {
  field: StemRangeField
  before: VocalOnlyRange[]
  after: VocalOnlyRange[]
}

export function planStemRangeEdit(
  track: TrackRanges,
  range: VocalOnlyRange,
  action: StemRangeAction
): StemRangeChange[] {
  const soloActive = track.vocalOnlyRanges?.some(
    (r) => r.startSec <= range.startSec && range.endSec <= r.endSec
  )
  return stemRangeFields.flatMap((field) => {
    const before = readVocalOnlyRanges(track[field])
    let after = before
    if (action === 'clear' || action === 'backingOnly') {
      after =
        action === 'backingOnly' && field === 'instrumentalRanges'
          ? mergeTrackRanges([...before, range])
          : excludeTrackRange(before, range)
    } else if (field === action) after = toggleTrackRange(before, range)
    else if (
      action === 'vocalOnlyRanges' &&
      !soloActive &&
      (field === 'instrumentalRanges' || field === 'vocalMuteRanges')
    )
      after = excludeTrackRange(before, range)
    return JSON.stringify(before) === JSON.stringify(after) ? [] : [{ field, before, after }]
  })
}
