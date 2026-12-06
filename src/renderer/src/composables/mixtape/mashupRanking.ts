import type { LibraryMatch } from '@shared/mixtapeLibraryMatch'

// Sample each track's first placement before spending remaining slots on alternate cues.
export function mashupShortlist(
  matches: LibraryMatch[],
  duration: number | ((index: number) => number)
) {
  const lengthAt = (i: number) =>
    (typeof duration === 'number' ? duration : duration(i)) * (matches[i].speed ?? 1)
  const groups = new Map<string, number[]>()
  matches.forEach(({ filePath }, i) => {
    const indices = groups.get(filePath)
    if (indices) indices.push(i)
    else groups.set(filePath, [i])
  })
  const groupsByOverlap = [...groups.values()].map((indices) => {
    indices.sort(
      (a, b) =>
        (matches[b].indexedFit ?? matches[b].placementFit ?? 1) -
        (matches[a].indexedFit ?? matches[a].placementFit ?? 1)
    )
    const distinct: number[] = [],
      overlapping: number[] = []
    for (const index of indices) {
      const point = matches[index],
        length = lengthAt(index)
      const repeats = distinct.some((other) => {
        const prior = matches[other],
          priorLength = lengthAt(other)
        if (prior.sourceChoice !== point.sourceChoice) return false
        const overlap =
          Math.min(point.start + length, prior.start + priorLength) -
          Math.max(point.start, prior.start)
        return overlap > Math.min(length, priorLength) / 2
      })
      if (repeats) overlapping.push(index)
      else if (distinct.length < 20) distinct.push(index)
    }
    return { distinct, overlapping }
  })
  const shortlist: number[] = []
  // Retain near-duplicate cues for manual selection. Spend the automatic budget on
  // different parts of each track first, in rounds so every candidate gets a turn.
  for (const kind of ['distinct', 'overlapping'] as const) {
    for (let round = 0; groupsByOverlap.some((group) => group[kind].length > round); round++) {
      for (const group of groupsByOverlap) {
        const index = group[kind][round]
        if (index !== undefined) shortlist.push(index)
        if (shortlist.length === 20) return shortlist
      }
    }
  }
  return shortlist
}

// Metadata alone cannot tell which source phrase fits a song. Render at least
// one placement for each such pairing even when the initial shortlist is full.
export function unindexedSourcePairs(matches: LibraryMatch[]) {
  const groups = new Map<string, Map<number, number>>()
  matches.forEach((row, i) => {
    if (row.indexedFit !== undefined) return
    const options = groups.get(row.filePath) ?? new Map<number, number>()
    const choice = row.sourceChoice ?? 0
    const previous = options.get(choice)
    if (previous === undefined || (matches[previous].placementFit ?? 1) < (row.placementFit ?? 1))
      options.set(choice, i)
    groups.set(row.filePath, options)
  })
  return [...groups.values()].flatMap((options) => (options.size > 1 ? [...options.values()] : []))
}

export function mashupRuleScore(fit: number, match: LibraryMatch, speedLimit: number) {
  const stretch = Math.abs((match.speed ?? 1) - 1) / (speedLimit / 100)
  return Math.max(
    0,
    fit * (match.placementFit ?? match.sectionFit ?? 1) -
      0.035 * Math.abs(match.shift) -
      0.08 * stretch ** 2
  )
}
