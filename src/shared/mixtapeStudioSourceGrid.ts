import { normalizeSongBeatGridMapV2, type SongBeatGridMapV2 } from './songBeatGridMapV2'

export type StudioSourceGrid = {
  beatGridMap: SongBeatGridMapV2
  timeBasisOffsetMs?: number
}

export function readStudioSourceGrid(value: unknown): StudioSourceGrid | null {
  if (!value || typeof value !== 'object' || !('beatGridMap' in value)) return null
  const beatGridMap = normalizeSongBeatGridMapV2(value.beatGridMap, { allowSingleClip: true })
  if (!beatGridMap) return null
  const timeBasisOffsetMs = 'timeBasisOffsetMs' in value ? value.timeBasisOffsetMs : undefined
  return typeof timeBasisOffsetMs === 'number' &&
    Number.isFinite(timeBasisOffsetMs) &&
    timeBasisOffsetMs >= 0
    ? { beatGridMap, timeBasisOffsetMs }
    : { beatGridMap }
}

export function studioSourceGridRevision(grid: StudioSourceGrid) {
  return `${grid.beatGridMap.signature}:${grid.timeBasisOffsetMs ?? ''}`
}
