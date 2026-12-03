import type { Stats } from 'node:fs'
import type { TrackMetadataRevision } from '../../shared/trackMetadataEdit'

export function fileRevision({ size, mtimeMs, ctimeMs, dev, ino }: Stats): TrackMetadataRevision {
  return { size, mtimeMs, ctimeMs, dev, ino }
}

export function sameFileRevision(
  current: TrackMetadataRevision,
  expected: TrackMetadataRevision
): boolean {
  return (
    current.dev === expected.dev &&
    current.ino === expected.ino &&
    current.size === expected.size &&
    current.mtimeMs === expected.mtimeMs &&
    current.ctimeMs === expected.ctimeMs
  )
}
