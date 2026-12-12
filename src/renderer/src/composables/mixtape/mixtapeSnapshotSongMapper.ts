import { normalizeTrackCuts } from '@shared/mixtapeTrackCuts'
import { listPositionLocks, readPositionLockIds } from '@shared/mixtapePositionLocks'
import type { ISongInfo } from '../../../../types/globals'
import { arrangementKey, isTrackPitch } from '@shared/mixtapeTrackPitch'
import { normalizeSongHotCues } from '@shared/hotCues'
import { normalizeSongMemoryCues } from '@shared/memoryCues'
import { normalizeAddedAtMs } from '@shared/songAddedAt'
import {
  normalizeSongBeatGridMapV2,
  projectSongBeatGridMapV2ToFixedGrid,
  type SongBeatGridMapV2
} from '@shared/songBeatGridMapV2'

type MixtapeSnapshotSongRaw = {
  id?: string | number | null
  filePath?: string | null
  mixOrder?: number | string | null
  originPlaylistUuid?: string | null
  originPathSnapshot?: string | null
  infoJson?: string | null
  createdAtMs?: number | string | null
  created_at_ms?: number | string | null
  canonicalGrid?: {
    beatGridMap?: SongBeatGridMapV2 | null
    timeBasisOffsetMs?: number
  }
}

type SnapshotInfo = Partial<ISongInfo> & {
  filePath?: string
  pitchSemitones?: number
  originalKey?: string
  mixOutSec?: number
  studioCuts?: unknown
  positionLockIds?: unknown
  startSec?: number
}

type SnapshotMapperOptions = {
  buildDisplayPathByUuid?: (uuid: string) => string
}

const resolveFileNameAndFormat = (filePath: string) => {
  const baseName =
    String(filePath || '')
      .split(/[/\\]/)
      .pop() || ''
  const parts = baseName.split('.')
  const ext = parts.length > 1 ? parts.pop() || '' : ''
  const fileFormat = ext ? ext.toUpperCase() : ''
  return { fileName: baseName, fileFormat }
}

const parseSnapshotInfo = (raw: MixtapeSnapshotSongRaw): SnapshotInfo | null => {
  if (!raw?.infoJson) return null
  try {
    return JSON.parse(String(raw.infoJson)) as SnapshotInfo
  } catch {
    return null
  }
}

export const mapMixtapeSnapshotToSongInfo = (
  raw: MixtapeSnapshotSongRaw,
  fallbackIndex: number,
  options: SnapshotMapperOptions = {},
  info = parseSnapshotInfo(raw)
): ISongInfo => {
  const beatGridMap = normalizeSongBeatGridMapV2(raw.canonicalGrid?.beatGridMap, {
    allowSingleClip: true
  })
  const beatGridProjection = projectSongBeatGridMapV2ToFixedGrid(beatGridMap)
  const filePath = String(raw?.filePath || info?.filePath || '')
  const meta = resolveFileNameAndFormat(filePath)
  const originUuid = String(raw?.originPlaylistUuid || '')
  const originByUuid = options.buildDisplayPathByUuid?.(originUuid) || ''
  const originPathSnapshot = String(raw?.originPathSnapshot || '')

  return {
    filePath,
    fileName: info?.fileName || meta.fileName,
    fileFormat: info?.fileFormat || meta.fileFormat,
    cover: info?.cover ?? null,
    title: info?.title ?? meta.fileName,
    artist: info?.artist,
    album: info?.album,
    duration: info?.duration ?? '',
    comment: info?.comment,
    genre: info?.genre,
    label: info?.label,
    bitrate: info?.bitrate,
    container: info?.container,
    key: info?.key,
    mixtapeMixOutSec:
      typeof info?.mixOutSec === 'number' && info.mixOutSec > 0 ? info.mixOutSec : undefined,
    mixtapeCutCount: normalizeTrackCuts(info?.studioCuts).length || undefined,
    mixtapeProjectKey: info
      ? arrangementKey({
          key: info.key,
          originalKey: info.originalKey,
          pitchSemitones: isTrackPitch(info.pitchSemitones) ? info.pitchSemitones : 0
        }) || undefined
      : undefined,
    bpm: beatGridProjection?.bpm,
    beatGridStatus: undefined,
    beatGridSource: beatGridMap?.source,
    beatGridMap: beatGridMap ?? undefined,
    beatGridAlgorithmVersion: info?.beatGridAlgorithmVersion,
    energyScore: info?.energyScore,
    energyAlgorithmVersion: info?.energyAlgorithmVersion,
    energyAnalysis: info?.energyAnalysis,
    hotCues: normalizeSongHotCues(info?.hotCues),
    memoryCues: normalizeSongMemoryCues(info?.memoryCues),
    firstBeatMs: beatGridProjection?.firstBeatMs,
    downbeatBeatOffset: beatGridProjection?.downbeatBeatOffset,
    timeBasisOffsetMs:
      typeof raw.canonicalGrid?.timeBasisOffsetMs === 'number' &&
      Number.isFinite(raw.canonicalGrid.timeBasisOffsetMs)
        ? raw.canonicalGrid.timeBasisOffsetMs
        : undefined,
    mixOrder: Number(raw?.mixOrder) || fallbackIndex + 1,
    mixtapeItemId: raw?.id ? String(raw.id) : undefined,
    mixtapeOriginPlaylistUuid: originUuid || undefined,
    mixtapeOriginPathSnapshot: originByUuid || originPathSnapshot || undefined,
    mixtapeStartSec:
      typeof info?.startSec === 'number' && Number.isFinite(info.startSec) && info.startSec >= 0
        ? info.startSec
        : undefined,
    addedAtMs: normalizeAddedAtMs(raw?.createdAtMs ?? raw?.created_at_ms),
    originalPlaylistPath: originByUuid || originPathSnapshot
  }
}

export function mapMixtapeProjectRows(
  rows: MixtapeSnapshotSongRaw[],
  options: SnapshotMapperOptions
) {
  const parsed = rows.map((raw) => ({ raw, info: parseSnapshotInfo(raw) }))
  const links = listPositionLocks(
    parsed.map(({ raw, info }) => ({
      id: String(raw.id),
      positionLockIds: readPositionLockIds(info?.positionLockIds)
    }))
  )
  const linked = new Set(links.flatMap((link) => [link.first, link.second]))
  return parsed.map(({ raw, info }, index) => ({
    ...mapMixtapeSnapshotToSongInfo(raw, index, options, info),
    mixtapeLinked: linked.has(String(raw.id)) || undefined
  }))
}
