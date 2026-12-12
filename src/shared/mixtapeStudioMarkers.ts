export const markerColors = ['amber', 'red', 'green', 'blue'] as const
export type MarkerColor = (typeof markerColors)[number]
export type StudioMarker = { id: string; sec: number; name: string; color?: MarkerColor }
export type StudioMarkerEdit = { before: StudioMarker | null; after: StudioMarker | null }

export function isStudioMarker(value: unknown): value is StudioMarker {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<StudioMarker>
  return (
    typeof item.id === 'string' &&
    !!item.id.trim() &&
    typeof item.sec === 'number' &&
    Number.isFinite(item.sec) &&
    item.sec >= 0 &&
    (item.color === undefined || markerColors.includes(item.color)) &&
    typeof item.name === 'string' &&
    !!item.name.trim()
  )
}
export function editStudioMarkers(markers: StudioMarker[], edit: StudioMarkerEdit) {
  const { before, after } = edit
  if (
    (!before && !after) ||
    (before !== null && !isStudioMarker(before)) ||
    (after !== null && !isStudioMarker(after)) ||
    (before && after && before.id !== after.id)
  )
    throw Error('MIXTAPE_MARKER_INVALID')
  const id = (before ?? after)!.id
  const current = markers.find((item) => item.id === id)
  if (
    before
      ? current?.name !== before.name ||
        current.sec !== before.sec ||
        current.color !== before.color
      : current
  )
    throw Error('MIXTAPE_MARKER_CHANGED')
  const next = markers.filter((item) => item.id !== id)
  if (after)
    next.push({
      id,
      sec: after.sec,
      name: after.name.trim(),
      ...(after.color && { color: after.color })
    })
  return next.sort((a, b) => a.sec - b.sec || a.id.localeCompare(b.id))
}
