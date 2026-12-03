import type { ISongInfo } from '../../../../../../types/globals'
import { normalizeSongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import { normalizeSongBeatGridQuality } from '@shared/beatGridQuality'

export type SongGridUpdatePayload = {
  filePath?: string
  timeBasisOffsetMs?: number
  beatGridMap?: ISongInfo['beatGridMap'] | null
  beatGridQuality?: ISongInfo['beatGridQuality'] | null
}

export type PreparedSongGridPatch = {
  eventFilePath: string
  normalizedTargetPath: string
  timeBasisOffsetMs?: number
  hasTimeBasisOffsetMs: boolean
  hasBeatGridMapPayload: boolean
  nextBeatGridMap: ISongInfo['beatGridMap'] | null
  shouldClearBeatGridMap: boolean
  hasBeatGridQualityPayload: boolean
  nextBeatGridQuality: ISongInfo['beatGridQuality']
}

export const prepareSongGridPatch = (
  payload: SongGridUpdatePayload | null | undefined,
  normalizePath: (path: string) => string
): PreparedSongGridPatch | null => {
  const filePath = typeof payload?.filePath === 'string' ? payload.filePath : ''
  if (!filePath) return null
  const hasTimeBasisOffsetMs =
    typeof payload?.timeBasisOffsetMs === 'number' && Number.isFinite(payload.timeBasisOffsetMs)
  const hasBeatGridMapPayload = Object.prototype.hasOwnProperty.call(payload, 'beatGridMap')
  const hasBeatGridQualityPayload = Object.prototype.hasOwnProperty.call(payload, 'beatGridQuality')
  if (!hasTimeBasisOffsetMs && !hasBeatGridMapPayload && !hasBeatGridQualityPayload) return null
  const nextBeatGridMap = normalizeSongBeatGridMapV2(payload?.beatGridMap, {
    allowSingleClip: true
  })
  return {
    eventFilePath: filePath,
    normalizedTargetPath: normalizePath(filePath),
    timeBasisOffsetMs: payload?.timeBasisOffsetMs,
    hasTimeBasisOffsetMs,
    hasBeatGridMapPayload,
    nextBeatGridMap,
    shouldClearBeatGridMap: hasBeatGridMapPayload && payload?.beatGridMap === null,
    hasBeatGridQualityPayload,
    nextBeatGridQuality: normalizeSongBeatGridQuality(payload?.beatGridQuality)
  }
}
