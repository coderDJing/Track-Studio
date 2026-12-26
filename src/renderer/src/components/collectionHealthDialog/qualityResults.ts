import { qualityKinds } from '@renderer/utils/songAudioQuality'
import type {
  CollectionHealthCheckResult,
  CollectionHealthTrackHit
} from '@shared/collectionHealth'

export const qualityFilters = [
  'all',
  'suspicious',
  'inconclusive',
  'looksOk',
  'failed',
  'ignored'
] as const
export type QualityFilter = (typeof qualityFilters)[number]
export { qualityKinds }

export const qualityStatus = (row: CollectionHealthTrackHit) =>
  row.qualityFailed ? 'failed' : (row.quality?.overall ?? 'failed')

export function canIgnoreQuality(row: CollectionHealthTrackHit) {
  const status = qualityStatus(row)
  return status === 'suspicious' || status === 'inconclusive'
}

// Count tracks once per outcome. A single track may fail several checks.
export function qualityResults(result: CollectionHealthCheckResult) {
  const rows: Record<QualityFilter, CollectionHealthTrackHit[]> = {
    all: result.trackHits,
    suspicious: [],
    inconclusive: [],
    looksOk: [],
    failed: [],
    ignored: result.ignoredTracks
  }
  const byKind = new Map(qualityKinds.map((kind) => [kind, [] as CollectionHealthTrackHit[]]))
  for (const row of result.trackHits) {
    const status = qualityStatus(row)
    rows[status].push(row)
    if (status !== 'suspicious') continue
    for (const check of row.quality?.checks ?? []) {
      if (check.verdict === 'fail') byKind.get(check.kind)?.push(row)
    }
  }
  return { rows, byKind }
}
