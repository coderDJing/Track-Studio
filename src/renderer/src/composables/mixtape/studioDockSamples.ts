import { DEFAULT_INPUT_DUCK_DB, type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { sampleClipLength, sampleSourceDuration } from './timelineSampleClips'
import type { MixtapeTrack } from './types'

export const DUCK_DB_STEPS = [0, 3, 6, 9, 12, 15, 18, 24, 30, 36] as const

export type StudioDockSampleRow = {
  id: string
  fxCount: number
  name: string | undefined
  lane: number | undefined
  duckDb: number
  gainDb: number
  kind: MixtapeSampleClip['kind']
  start: number
  end: number
}

export function stepSampleDuckDb(current: number, direction: -1 | 1): number | null {
  const idx = DUCK_DB_STEPS.indexOf(current as (typeof DUCK_DB_STEPS)[number])
  const baseIdx = idx >= 0 ? idx : DUCK_DB_STEPS.findIndex((db) => db >= current)
  const next = DUCK_DB_STEPS[(baseIdx < 0 ? 0 : baseIdx) + direction]
  return next !== undefined && next !== current ? next : null
}

export function buildStudioDockSampleRows(params: {
  clips: readonly MixtapeSampleClip[]
  tracks: readonly MixtapeTrack[]
  displayLanes: ReadonlyMap<string, number>
  resolveTrackDurationSeconds: (track: MixtapeTrack) => number
}): StudioDockSampleRow[] {
  const { clips, tracks, displayLanes, resolveTrackDurationSeconds } = params
  const tracksById = new Map(tracks.map((track) => [track.id, track]))
  return clips
    .flatMap((clip) => {
      const source = tracksById.get(clip.trackId)
      const length = sampleClipLength(
        clip,
        source ? sampleSourceDuration(source, resolveTrackDurationSeconds, clip) : 0
      )
      if (!length) return []
      const name =
        clip.externalSource?.label ||
        clip.externalSource?.filePath.split(/[\\/]/).pop() ||
        source?.title
      return [
        {
          id: clip.id,
          fxCount:
            Object.keys(clip.studioFxRanges ?? {}).length +
            (clip.studioFxBlocks?.length ?? 0) +
            (clip.studioVst?.length ?? 0),
          name,
          lane: displayLanes.get(clip.id),
          duckDb: clip.duckDb ?? DEFAULT_INPUT_DUCK_DB,
          gainDb: clip.gainDb,
          kind: clip.kind,
          start: clip.startSec,
          end: clip.startSec + length
        }
      ]
    })
    .sort((a, b) => a.start - b.start)
}

export function filterStudioDockSamples(
  rows: readonly StudioDockSampleRow[],
  query: string,
  formatKindLabel: (kind: MixtapeSampleClip['kind']) => string
): StudioDockSampleRow[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...rows]
  return rows.filter((s) => `${s.name ?? ''} ${formatKindLabel(s.kind)}`.toLowerCase().includes(q))
}
