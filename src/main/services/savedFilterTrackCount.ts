import type { ISongInfo, ISongsAreaColumn } from '../../types/globals'
import {
  countSongsByColumnGroupsShared,
  type SharedSongColumnFilterOptions,
  type TagMembership
} from '../../shared/songListColumnFilterMatch'
import { arrangementKey, isTrackPitch } from '../../shared/mixtapeTrackPitch'
import { normalizeTrackCuts } from '../../shared/mixtapeTrackCuts'
import { normalizeAddedAtMs } from '../../shared/songAddedAt'
import {
  normalizeSongBeatGridMapV2,
  projectSongBeatGridMapV2ToFixedGrid
} from '../../shared/songBeatGridMapV2'
import { mainFilePathKey } from '../filePathComparison'
import store from '../store'
import { resolveLibraryPath } from '../utils'
import { getCuratedArtistLibrarySnapshot } from '../curatedArtistLibrary'
import { listMixtapeItems, type MixtapeItemRecord } from '../mixtapeDb'
import { loadSetPlaylistSongs } from '../ipc/setListHandlers'
import globalSongSearchEngine from './globalSongSearch'
import { openPlaylistViewFast } from './playlistViewSnapshotService'
import { readPlayerTagFields } from './playerTags'
import { scanSongListOffMainThread } from './songListScanWorker'
import { readQualitySummaries } from './audioQualityDetection/cache'

export type LocalSavedFilterLibraryKind =
  'FilterLibrary' | 'CuratedLibrary' | 'SetLibrary' | 'MixtapeLibrary'

export type SavedFilterBatchCountSource = {
  uuid: string
  path: string
  displayPath?: string
  projectLabel?: string
  expectedTrackCount?: number
}

export type SavedFilterBatchCountItem = {
  id: string
  sourceUuids: string[]
  groupColumns: ISongsAreaColumn[][]
}

export type SavedFilterBatchCountPayload = {
  sourceLibrary: LocalSavedFilterLibraryKind
  sources: SavedFilterBatchCountSource[]
  items: SavedFilterBatchCountItem[]
  keyStyle?: 'Camelot' | 'Classic'
}

export type SavedFilterBatchCountResult = {
  counts: Record<string, number>
}

const isReusableTrack = (song: ISongInfo) =>
  Boolean(song?.filePath) && !song.fileMissing && !song.neteasePendingDownload

const resolveFileNameAndFormat = (filePath: string) => {
  const baseName =
    String(filePath || '')
      .split(/[/\\]/)
      .pop() || ''
  const parts = baseName.split('.')
  const ext = parts.length > 1 ? parts.pop() || '' : ''
  return { fileName: baseName, fileFormat: ext ? ext.toUpperCase() : '' }
}

const mapMixtapeItemToSongInfo = (
  item: MixtapeItemRecord,
  projectLabel?: string
): ISongInfo | null => {
  let info: (Partial<ISongInfo> & Record<string, unknown>) | null = null
  if (item.infoJson) {
    try {
      info = JSON.parse(item.infoJson) as Partial<ISongInfo> & Record<string, unknown>
    } catch {}
  }
  const filePath = String(item.filePath || info?.filePath || '')
  if (!filePath) return null
  const meta = resolveFileNameAndFormat(filePath)
  const beatGridMap = normalizeSongBeatGridMapV2(info?.beatGridMap, { allowSingleClip: true })
  const beatGridProjection = projectSongBeatGridMapV2ToFixedGrid(beatGridMap)
  const addedAtMs = normalizeAddedAtMs(info?.addedAtMs) ?? normalizeAddedAtMs(item.createdAtMs)
  return {
    filePath,
    fileName: (typeof info?.fileName === 'string' && info.fileName) || meta.fileName,
    fileFormat: (typeof info?.fileFormat === 'string' && info.fileFormat) || meta.fileFormat,
    cover: null,
    title: typeof info?.title === 'string' ? info.title : meta.fileName,
    artist: typeof info?.artist === 'string' ? info.artist : undefined,
    album: typeof info?.album === 'string' ? info.album : undefined,
    duration: typeof info?.duration === 'string' ? info.duration : '',
    comment: typeof info?.comment === 'string' ? info.comment : undefined,
    genre: typeof info?.genre === 'string' ? info.genre : undefined,
    label: typeof info?.label === 'string' ? info.label : undefined,
    bitrate: typeof info?.bitrate === 'number' ? info.bitrate : undefined,
    container: typeof info?.container === 'string' ? info.container : undefined,
    key: typeof info?.key === 'string' ? info.key : undefined,
    bpm: typeof info?.bpm === 'number' ? info.bpm : beatGridProjection?.bpm,
    beatGridMap: beatGridMap ?? undefined,
    firstBeatMs:
      typeof info?.firstBeatMs === 'number' ? info.firstBeatMs : beatGridProjection?.firstBeatMs,
    energyScore: typeof info?.energyScore === 'number' ? info.energyScore : undefined,
    energyAlgorithmVersion:
      typeof info?.energyAlgorithmVersion === 'number' ? info.energyAlgorithmVersion : undefined,
    energySourceGridSignature:
      typeof info?.energySourceGridSignature === 'string'
        ? info.energySourceGridSignature
        : undefined,
    energyAnalysis: info?.energyAnalysis,
    rating: typeof info?.rating === 'number' ? info.rating : undefined,
    colorId: typeof info?.colorId === 'number' ? info.colorId : undefined,
    addedAtMs,
    mixtapeItemId: item.id,
    mixtapeCutCount: normalizeTrackCuts(info?.studioCuts).length || undefined,
    mixtapeMixOutSec:
      typeof info?.mixOutSec === 'number' && info.mixOutSec > 0 ? info.mixOutSec : undefined,
    mixtapeProjectKey: info
      ? arrangementKey({
          key: typeof info.key === 'string' ? info.key : undefined,
          originalKey: typeof info.originalKey === 'string' ? info.originalKey : undefined,
          pitchSemitones: isTrackPitch(info.pitchSemitones) ? info.pitchSemitones : undefined
        })
      : undefined,
    originalPlaylistPath: projectLabel ?? item.originPathSnapshot ?? undefined
  }
}

async function loadLocalPlaylistSongsFast(
  source: SavedFilterBatchCountSource,
  requireVerified: boolean
): Promise<ISongInfo[]> {
  try {
    const fastOpen = openPlaylistViewFast({
      songListUUID: source.uuid,
      songListPath: source.path,
      expectedTrackCount: source.expectedTrackCount,
      requireVerified
    })
    const countMatches =
      typeof source.expectedTrackCount !== 'number' ||
      (Array.isArray(fastOpen?.items) && fastOpen.items.length === source.expectedTrackCount)
    if (fastOpen?.hit && Array.isArray(fastOpen.items) && countMatches) {
      return fastOpen.items
    }
  } catch {}

  try {
    const fastLoad = await globalSongSearchEngine.getPlaylistFastLoad(source.uuid)
    if (fastLoad?.hit && Array.isArray(fastLoad.items)) {
      return fastLoad.items
    }
  } catch {}

  if (!source.path) return []
  try {
    const scanPath = resolveLibraryPath(source.path).absPath
    const result = await scanSongListOffMainThread({
      scanPath,
      audioExt: store.settingConfig.audioExt,
      songListUUID: source.uuid,
      databaseDir: store.databaseDir,
      deferCacheWrite: true,
      deferWaveformAvailability: true
    })
    return Array.isArray(result?.scanData) ? result.scanData : []
  } catch {
    return []
  }
}

async function loadSourceSongs(
  source: SavedFilterBatchCountSource,
  sourceLibrary: LocalSavedFilterLibraryKind,
  requireVerified: boolean
): Promise<ISongInfo[]> {
  if (sourceLibrary === 'SetLibrary') {
    const { scanData } = await loadSetPlaylistSongs(source.uuid, false)
    return (scanData || [])
      .filter((song) => isReusableTrack(song) && Boolean(song.setItemId))
      .map((song) => ({
        ...song,
        originalPlaylistPath: source.displayPath ?? song.originalPlaylistPath
      }))
  }
  if (sourceLibrary === 'MixtapeLibrary') {
    const records = listMixtapeItems(source.uuid)
    const songs: ISongInfo[] = []
    for (const record of records) {
      const mapped = mapMixtapeItemToSongInfo(record, source.projectLabel ?? source.displayPath)
      if (mapped && isReusableTrack(mapped)) songs.push(mapped)
    }
    return songs
  }
  const rows = await loadLocalPlaylistSongsFast(source, requireVerified)
  return rows.filter(isReusableTrack).map((song) => ({
    ...song,
    originalPlaylistPath: source.displayPath ?? song.originalPlaylistPath
  }))
}

export function computeSavedFilterCountsFromSourceMap(
  items: readonly SavedFilterBatchCountItem[],
  songsBySourceUuid: ReadonlyMap<string, readonly ISongInfo[]>,
  options: {
    isSetOrMixtape: boolean
    keyStyle?: 'Camelot' | 'Classic'
    curatedArtists?: Array<{ name: string }>
    tagMembership?: TagMembership
    qualityForPath?: SharedSongColumnFilterOptions['qualityForPath']
    nowMs?: number
  }
): Record<string, number> {
  const counts: Record<string, number> = {}
  const { isSetOrMixtape, keyStyle, curatedArtists, tagMembership, nowMs } = options

  for (const item of items) {
    if (!item?.id) continue
    let songs: ISongInfo[]
    if (isSetOrMixtape) {
      songs = []
      for (const uuid of item.sourceUuids) {
        const list = songsBySourceUuid.get(uuid)
        if (list?.length) songs.push(...list)
      }
    } else {
      const seenPaths = new Set<string>()
      songs = []
      for (const uuid of item.sourceUuids) {
        const list = songsBySourceUuid.get(uuid)
        if (!list?.length) continue
        for (const song of list) {
          const key = mainFilePathKey(song.filePath)
          if (seenPaths.has(key)) continue
          seenPaths.add(key)
          songs.push(song)
        }
      }
    }
    counts[item.id] = countSongsByColumnGroupsShared(songs, item.groupColumns || [], {
      keyStyle,
      curatedArtists,
      tagMembership,
      qualityForPath: options.qualityForPath,
      nowMs
    })
  }
  return counts
}

export async function batchCountSavedFilters(
  payload: SavedFilterBatchCountPayload
): Promise<SavedFilterBatchCountResult> {
  const items = Array.isArray(payload?.items) ? payload.items : []
  const sources = Array.isArray(payload?.sources) ? payload.sources : []
  if (!items.length) return { counts: {} }

  const neededSourceUuids = new Set<string>()
  // 打点写入会使该歌单的快照失效，后台核对完成前不能用旧点位计算数量。
  const cueSourceUuids = new Set<string>()
  for (const item of items) {
    const needsCues = (item.groupColumns || []).some((group) =>
      group.some((col) => col.filterActive && col.filterType === 'noCues')
    )
    for (const uuid of item.sourceUuids || []) {
      if (!uuid) continue
      neededSourceUuids.add(uuid)
      if (needsCues) cueSourceUuids.add(uuid)
    }
  }

  const uniqueSources: SavedFilterBatchCountSource[] = []
  const seenSourceUuids = new Set<string>()
  for (const source of sources) {
    if (!source?.uuid || !neededSourceUuids.has(source.uuid) || seenSourceUuids.has(source.uuid))
      continue
    seenSourceUuids.add(source.uuid)
    uniqueSources.push(source)
  }

  const songsBySourceUuid = new Map<string, ISongInfo[]>()
  let cursor = 0
  const concurrency = Math.min(4, Math.max(1, uniqueSources.length))
  const worker = async () => {
    while (cursor < uniqueSources.length) {
      const source = uniqueSources[cursor++]
      const songs = await loadSourceSongs(
        source,
        payload.sourceLibrary,
        cueSourceUuids.has(source.uuid)
      )
      songsBySourceUuid.set(source.uuid, songs)
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))

  const needsTags = items.some((item) =>
    (item.groupColumns || []).some((group) =>
      group.some((col) => col.filterActive && col.filterType === 'tags')
    )
  )
  const needsCuratedArtists = items.some((item) =>
    (item.groupColumns || []).some((group) =>
      group.some((col) => col.filterActive && col.filterCuratedOnly)
    )
  )

  let tagMembership: TagMembership | undefined
  if (needsTags) {
    const allPaths = new Set<string>()
    for (const list of songsBySourceUuid.values()) {
      for (const song of list) {
        if (song.filePath) allPaths.add(song.filePath)
      }
    }
    const pathList = [...allPaths]
    const membership = new Map<string, string[]>()
    for (let offset = 0; offset < pathList.length; offset += 256) {
      const chunk = pathList.slice(offset, offset + 256)
      const chunkMap = await readPlayerTagFields(chunk, 'id')
      for (const [filePath, tagIds] of Object.entries(chunkMap)) {
        membership.set(filePath, tagIds)
      }
    }
    tagMembership = membership
  }

  const curatedArtists = needsCuratedArtists
    ? getCuratedArtistLibrarySnapshot().artists.map((name) => ({ name }))
    : undefined

  const isSetOrMixtape =
    payload.sourceLibrary === 'SetLibrary' || payload.sourceLibrary === 'MixtapeLibrary'

  // 只取实际使用音质条件的歌单，重复出现在多个 SET 的文件只核对一次。
  let qualityForPath: SharedSongColumnFilterOptions['qualityForPath']
  if (['FilterLibrary', 'CuratedLibrary', 'SetLibrary'].includes(payload.sourceLibrary)) {
    const qualitySources = new Set<string>()
    for (const item of items) {
      if (
        item.groupColumns?.some((group) =>
          group.some((col) => col.key === 'audioQuality' && col.filterActive && col.filterValue)
        )
      ) {
        for (const uuid of item.sourceUuids) qualitySources.add(uuid)
      }
    }
    const files = new Map<string, string>()
    for (const uuid of qualitySources) {
      for (const song of songsBySourceUuid.get(uuid) ?? []) {
        files.set(mainFilePathKey(song.filePath), song.filePath)
      }
    }
    if (files.size) {
      const measured = await readQualitySummaries([...files.values()], () => false)
      qualityForPath = (filePath) => measured.get(mainFilePathKey(filePath)) ?? null
    }
  }

  const counts = computeSavedFilterCountsFromSourceMap(items, songsBySourceUuid, {
    isSetOrMixtape,
    keyStyle: payload.keyStyle,
    curatedArtists,
    qualityForPath,
    tagMembership
  })

  return { counts }
}
