// Each link has one token stored on its two project items. Item IDs may change on library merge.
export function readPositionLockIds(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))]
    : []
}

type LockMember = { id: string; positionLockIds?: string[] }

export function listPositionLocks(tracks: readonly LockMember[]) {
  const members = new Map<string, string[]>()
  for (const track of tracks) {
    for (const token of track.positionLockIds ?? []) {
      const ids = members.get(token)
      if (ids) ids.push(track.id)
      else members.set(token, [track.id])
    }
  }
  // A surviving endpoint after a deletion is an ordinary, independently movable track.
  return [...members].flatMap(([token, ids]) =>
    ids.length === 2 ? [{ token, first: ids[0], second: ids[1] }] : []
  )
}

export function linkedPositionTrackIds(
  links: ReturnType<typeof listPositionLocks>,
  initialIds: Iterable<string>
) {
  const neighbors = new Map<string, string[]>()
  for (const { first, second } of links) {
    for (const [a, b] of [
      [first, second],
      [second, first]
    ]) {
      const ids = neighbors.get(a)
      if (ids) ids.push(b)
      else neighbors.set(a, [b])
    }
  }
  const ids = new Set(initialIds)
  for (const id of ids) for (const neighbor of neighbors.get(id) ?? []) ids.add(neighbor)
  return ids
}

// A third track already audible in a locked handoff is part of its sound.
export function lockedMixSpans(tracks: readonly (LockMember & { start: number; end: number })[]) {
  const indices = new Map(tracks.map((t, i) => [t.id, i]))
  return listPositionLocks(tracks).map((link) => {
    let first = indices.get(link.first)!,
      last = indices.get(link.second)!
    const start = Math.max(tracks[first].start, tracks[last].start),
      end = Math.min(tracks[first].end, tracks[last].end)
    if (end > start)
      for (const [i, t] of tracks.entries()) {
        if (t.start < end && t.end > start) {
          first = Math.min(first, i)
          last = Math.max(last, i)
        }
      }
    return { first, last, start, end }
  })
}
