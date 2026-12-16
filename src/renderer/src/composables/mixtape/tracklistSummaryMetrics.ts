import type { MixtapeTrack } from './types'
import { hasStudioStemAssets } from './mixtapeStudioStem'

export type TracklistStemSummary = {
  total: number
  missingCount: number
  pendingCount: number
  percent: number
  idlePaths: string[]
}

export type TracklistHealthSummary = {
  bpmRangeText: string
  avgBpmText: string
  harmonicMatches: number
  harmonicTotal: number
  harmonicPct: number | null
  avgEnergyPct: number | null
}

export function computeTracklistStemProgressSummary(
  tracks: readonly MixtapeTrack[],
  progressByTrackId: Record<string, { percent?: number } | undefined>
): TracklistStemSummary | null {
  const valid = tracks.filter((track) => !track.fileMissing)
  if (!valid.length) return null
  const missing = valid.filter((track) => !hasStudioStemAssets(track))
  const pending = missing.filter(
    (track) => track.stemStatus === 'pending' || track.stemStatus === 'running'
  )
  const percent =
    pending.length > 0
      ? Math.floor(
          valid.reduce(
            (sum, track) =>
              sum +
              (hasStudioStemAssets(track) ? 100 : (progressByTrackId[track.id]?.percent ?? 0)),
            0
          ) / valid.length
        )
      : 0
  return {
    total: valid.length,
    missingCount: missing.length,
    pendingCount: pending.length,
    percent,
    idlePaths: [
      ...new Set(
        missing
          .filter((track) => track.stemStatus !== 'pending' && track.stemStatus !== 'running')
          .map((track) => track.filePath)
      )
    ]
  }
}

export function computeTracklistMixHealthSummary(
  entries: ReadonlyArray<{
    track: Pick<MixtapeTrack, 'originalBpm' | 'bpm' | 'energyScore'>
    move?: string
  }>
): TracklistHealthSummary {
  const bpms = entries
    .map((item) => Number(item.track.originalBpm ?? item.track.bpm))
    .filter((value) => Number.isFinite(value) && value > 0)
  const minBpm = bpms.length ? Math.min(...bpms) : 0
  const maxBpm = bpms.length ? Math.max(...bpms) : 0
  const avgBpm = bpms.length ? bpms.reduce((sum, v) => sum + v, 0) / bpms.length : 0
  const bpmRangeText = !bpms.length
    ? ''
    : Math.abs(maxBpm - minBpm) < 0.1
      ? `${Number(minBpm.toFixed(1))} BPM`
      : `${Number(minBpm.toFixed(1))}–${Number(maxBpm.toFixed(1))} BPM`
  const transitions = entries.slice(1).filter((item) => item.move)
  const harmonicMatches = transitions.filter((item) => item.move !== 'distant').length
  const harmonicPct = transitions.length
    ? Math.round((harmonicMatches / transitions.length) * 100)
    : null
  const energies = entries
    .map((item) => item.track.energyScore)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  const avgEnergyPct = energies.length
    ? Math.round((energies.reduce((sum, v) => sum + v, 0) / energies.length) * 100)
    : null
  return {
    bpmRangeText,
    avgBpmText: bpms.length ? Number(avgBpm.toFixed(1)).toString() : '',
    harmonicMatches,
    harmonicTotal: transitions.length,
    harmonicPct,
    avgEnergyPct
  }
}

export function findAdjacentAlertTrackId(
  rows: ReadonlyArray<{ track: { id: string }; hasAlert: boolean }>,
  currentId: string,
  direction: -1 | 1
): string | null {
  const alertRows = rows.filter((item) => item.hasAlert)
  if (!alertRows.length) return null
  const curPos = alertRows.findIndex((item) => item.track.id === currentId)
  const picked =
    curPos < 0
      ? direction > 0
        ? alertRows[0]
        : alertRows.at(-1)
      : alertRows[(curPos + direction + alertRows.length) % alertRows.length]
  return picked?.track.id ?? null
}

export function resolveTracklistRowStepIndex(params: {
  total: number
  currentIdx: number
  key: string
  code: string
  pageSize?: number
}): number | null {
  const { total, currentIdx, key, code, pageSize = 8 } = params
  if (total <= 0) return null
  if (key === 'Home') return 0
  if (key === 'End') return total - 1
  const down = key === 'ArrowDown' || key === 'PageDown' || code === 'BracketRight' || key === ']'
  const up = key === 'ArrowUp' || key === 'PageUp' || code === 'BracketLeft' || key === '['
  if (!down && !up) return null
  const stride = key === 'PageUp' || key === 'PageDown' ? pageSize : 1
  if (currentIdx < 0) return down ? 0 : total - 1
  return Math.max(0, Math.min(total - 1, currentIdx + (down ? stride : -stride)))
}
