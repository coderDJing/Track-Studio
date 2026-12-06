import {
  fadeRoles,
  type FadeRole,
  type VirtualDjFade,
  type VirtualDjFadeSelection
} from '../../shared/mixtapeVirtualDj'
import { mainFilePathKey } from '../filePathComparison'

type Source = { id: string; filePath: string }
export function collectVirtualDjFadeSelection(
  sources: Source[],
  selection?: VirtualDjFadeSelection
) {
  const byFile = new Map<string, { points: VirtualDjFade; conflicts: Set<FadeRole> }>()
  if (!selection) return byFile
  const ids = new Map(sources.map((s) => [s.id, mainFilePathKey(s.filePath)]))
  if (!Array.isArray(selection.rows) || selection.rows.length !== ids.size)
    throw Error('mixtape.vdjStale')
  for (const row of selection.rows) {
    const key = ids.get(row.id)
    if (!key || mainFilePathKey(row.filePath) !== key) throw Error('mixtape.vdjStale')
    ids.delete(row.id)
    const group = byFile.get(key) ?? { points: {}, conflicts: new Set<FadeRole>() }
    byFile.set(key, group)
    for (const role of fadeRoles) {
      const value = row[role]
      if (value === undefined) continue
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
        throw Error('mixtape.vdjInvalidFade')
      const previous = group.points[role]
      if (previous !== undefined && Math.abs(previous - value) > 0.0005) group.conflicts.add(role)
      group.points[role] = value
    }
  }
  for (const { points, conflicts } of byFile.values()) {
    for (const role of conflicts) delete points[role]
    if (
      points.fadeStart !== undefined &&
      points.fadeEnd !== undefined &&
      points.fadeStart >= points.fadeEnd
    ) {
      conflicts.add('fadeStart')
      conflicts.add('fadeEnd')
      delete points.fadeStart
      delete points.fadeEnd
    }
  }
  return byFile
}

// A fade endpoint may be stored without Pos when its source time is zero.
export function mergeVirtualDjFade(points: VirtualDjFade, pois: Element[], append: () => Element) {
  const roles = fadeRoles.filter((role) => points[role] !== undefined)
  if (!roles.length) return { written: 0, skipped: 0 }
  const named = (role: FadeRole) =>
    pois.filter((p) => p.getAttribute('Type') === 'automix' && p.getAttribute('Point') === role)
  const position = (p: Element) => Number(p.getAttribute('Pos') || 0)
  const ends = Object.fromEntries(fadeRoles.map((role) => [role, named(role)])) as Record<
    FadeRole,
    Element[]
  >
  // Multiple representations, or a new endpoint on the wrong side of the one being kept,
  // cannot define a unique valid playback interval.
  if (fadeRoles.some((r) => ends[r].length > 1)) return { written: 0, skipped: roles.length }
  const inSec = points.fadeStart ?? (ends.fadeStart[0] && position(ends.fadeStart[0]))
  const outSec = points.fadeEnd ?? (ends.fadeEnd[0] && position(ends.fadeEnd[0]))
  if (
    (inSec !== undefined && (!Number.isFinite(inSec) || inSec < 0)) ||
    (outSec !== undefined && (!Number.isFinite(outSec) || outSec < 0)) ||
    (inSec !== undefined && outSec !== undefined && inSec >= outSec)
  )
    return { written: 0, skipped: roles.length }
  for (const role of roles) {
    const poi = ends[role][0] ?? append()
    poi.setAttribute('Type', 'automix')
    poi.setAttribute('Point', role)
    poi.setAttribute('Pos', points[role]!.toFixed(6))
  }
  return { written: roles.length, skipped: 0 }
}
