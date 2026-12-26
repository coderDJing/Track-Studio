import type { CueSet } from './duplicateCueMerge'
import type { ISongInfo } from '../types/globals'
import type { TrackMetadataRevision } from './trackMetadataEdit'
import type { AudioQualityDetectionResult } from './audioQualityDetection'

/** 体检和副本对比只传检测摘要；频谱在打开单曲时按需读取。 */
export type CollectionHealthQuality = Pick<
  AudioQualityDetectionResult,
  'overall' | 'checks' | 'cutoffHz'
>

export type AudioQualityUpdate = {
  filePath: string
  quality: CollectionHealthQuality | null
}
export const AUDIO_QUALITY_QUERY_LIMIT = 256

export type CollectionHealthQualityRequest = {
  requestId: number
  action: 'start' | 'cancel' | 'recheck' | 'snapshot'
  /** 未指定时为当前库，指定时只接受本次体检内的曲目。 */
  tracks?: CollectionHealthTrackRef[]
}

export type CollectionHealthCorruptReason =
  'unreadable' | 'empty' | 'badHeader' | 'decodeFailed' | 'truncated' | 'checksumFailed'

export type CollectionHealthCheck =
  | 'lowBitrate'
  | 'quality'
  | 'corrupt'
  | 'noCover'
  | 'albumTags'
  | 'incompleteAlbums'
  | 'genreTags'
  | 'duplicates'

export const COLLECTION_HEALTH_CHECKS: CollectionHealthCheck[] = [
  'lowBitrate',
  'quality',
  'corrupt',
  'noCover',
  'albumTags',
  'incompleteAlbums',
  'genreTags',
  'duplicates'
]

export type CollectionHealthCheckStatus = 'ready' | 'working' | 'waiting-idle' | 'error'

export type CollectionHealthTrackHit = {
  kind: 'track'
  quality?: CollectionHealthQuality
  qualityFailed?: boolean
  listRoot: string
  filePath: string
  fileName: string
  title?: string
  artist?: string
  album?: string
  duration?: string
  bitrate?: number
  /** 损坏/无法解码原因；仅 corrupt 检查会带。 */
  corruptReason?: CollectionHealthCorruptReason
  songListName: string
  /** 库根之下的完整层级（含歌单名），用于区分文件夹中的同名歌单。 */
  songListPath: string
  songListUuid: string
}

export type CollectionHealthAlbumVariant = {
  album: string
  count: number
  artists: string[]
  tracks: CollectionHealthTrackHit[]
}

export type CollectionHealthAlbumGroup = {
  kind: 'albumGroup'
  groupKey: string
  displayName: string
  trackCount: number
  variants: CollectionHealthAlbumVariant[]
}

export type CollectionHealthGenreVariant = {
  genre: string
  tracks: CollectionHealthTrackHit[]
}

export type CollectionHealthGenreGroup = {
  groupKey: string
  trackCount: number
  variants: CollectionHealthGenreVariant[]
}

/** 专辑缺轨里库中的一首。trackNo 为空表示文件没有曲号标签。 */
export type CollectionHealthIncompleteAlbumTrack = CollectionHealthTrackHit & {
  trackNo: number | null
}

/** 本地已经能确定缺的曲号。title 只在唯一发行匹配后才有。 */
export type CollectionHealthMissingTrack = {
  trackNo: number
  title?: string
}

export type CollectionHealthIncompleteAlbum = {
  kind: 'incompleteAlbum'
  groupKey: string
  album: string
  albumArtist: string
  /** 有碟号时按碟分开；整组都没有碟号则为 null。 */
  discNo: number | null
  trackCount: number
  /** 组内一致的曲目总数标签。不一致或不可信时为 null。 */
  trackTotal: number | null
  missing: CollectionHealthMissingTrack[]
  /** 有曲目缺少曲号，只能报告“总数比库里多几首”，不猜具体曲号。 */
  shortfall: number
  tracks: CollectionHealthIncompleteAlbumTrack[]
}

export type CollectionHealthUnifyGenreRequest = {
  requestId: number
  groupKey: string
  genre: string
  tracks: Array<CollectionHealthTrackRef & { expectedGenre: string }>
}

export type CollectionHealthDuplicateTrack = {
  cues: CueSet | null
  quality?: CollectionHealthQuality
  qualityFailed?: boolean
  listRoot: string
  filePath: string
  fileName: string
  title?: string
  artist?: string
  album?: string
  duration?: string
  bitrate?: number
  size: number
  songListName: string
  /** 库根之下的完整层级（含歌单名），用于区分文件夹中的同名歌单。 */
  songListPath: string
  songListUuid: string
}

/** 声纹已相同。时长对齐可直接合并；差一两秒要先听；差过 3 秒视为不同版本。 */
export type CollectionHealthDuplicateConfidence = 'sure' | 'likely' | 'versions'

export type CollectionHealthDuplicateGroup = {
  kind: 'duplicateGroup'
  groupId: string
  tracks: CollectionHealthDuplicateTrack[]
  confidence: CollectionHealthDuplicateConfidence
  fingerprintVariant?: boolean
  /** 组内可解析时长的极差（秒）。有曲目缺时长时为 null，并降为 likely。 */
  durationSpreadSeconds: number | null
}

export type CollectionHealthCheckResult = {
  status: CollectionHealthCheckStatus
  /** 本轮实际需要分析的曲目数，区别于全库已完成数量。 */
  qualityProgress?: { done: number; total: number }
  hitCount: number
  ignoredCount: number
  trackHits: CollectionHealthTrackHit[]
  ignoredTracks: CollectionHealthTrackHit[]
  albumGroups: CollectionHealthAlbumGroup[]
  genreGroups?: CollectionHealthGenreGroup[]
  incompleteAlbums?: CollectionHealthIncompleteAlbum[]
  duplicateGroups: CollectionHealthDuplicateGroup[]
  done: number
  total: number
  failed?: number
}

export type CollectionHealthSnapshot = {
  requestId: number
  clientToken?: string
  revision?: number
  libraryName: string
  lowBitrateThresholdKbps: number
  scannedAtMs: number
  checks: Record<CollectionHealthCheck, CollectionHealthCheckResult>
  /** 仅同一会话内的连续进度事件使用。首次和动作响应总是完整快照。 */
  qualityDelta?: { from: number; indices: number[] }
}

/** 体检进度频繁发布；数千条已完成的质量结果不需要随着封面/完整性进度反复跨进程复制。 */
export function compactQualitySnapshot(
  previous: CollectionHealthSnapshot | null,
  next: CollectionHealthSnapshot
): CollectionHealthSnapshot {
  const quality = next.checks.quality
  if (
    !previous ||
    previous.requestId !== next.requestId ||
    previous.revision === undefined ||
    previous.clientToken !== next.clientToken ||
    quality.trackHits.length < 100
  )
    return next
  const old = previous.checks.quality.trackHits
  if (
    old.length > quality.trackHits.length ||
    (previous.checks.quality.status === 'working' && quality.status !== 'working')
  )
    return next
  const indices: number[] = []
  const trackHits: CollectionHealthTrackHit[] = []
  if (quality.trackHits !== old) {
    for (const [index, row] of quality.trackHits.entries()) {
      if (old[index] === row) continue
      indices.push(index)
      trackHits.push(row)
    }
  }
  if (indices.length === quality.trackHits.length) return next
  return {
    ...next,
    qualityDelta: { from: previous.revision, indices },
    checks: { ...next.checks, quality: { ...quality, trackHits } }
  }
}

export function mergeQualitySnapshot(
  previous: CollectionHealthSnapshot | null,
  next: CollectionHealthSnapshot
): CollectionHealthSnapshot {
  if (!next.qualityDelta) return next
  const { qualityDelta, ...snapshot } = next
  if (
    !previous ||
    previous.requestId !== next.requestId ||
    previous.revision !== qualityDelta.from
  ) {
    throw new Error('Missing collection health snapshot')
  }
  const old = previous.checks.quality.trackHits
  const trackHits = qualityDelta.indices.length ? old.slice() : old
  const quality = next.checks.quality
  qualityDelta.indices.forEach((index, i) => {
    trackHits[index] = quality.trackHits[i]
  })
  return { ...snapshot, checks: { ...next.checks, quality: { ...quality, trackHits } } }
}

export type CollectionHealthStartRequest = {
  libraryName: string
  clientToken?: string
  lowBitrateThresholdKbps?: number
  /** 清掉损坏检测缓存并整曲重解码。 */
  forceCorruptRecheck?: boolean
}

export type CollectionHealthIgnoreRequest = {
  libraryName: string
  listRoot: string
  filePath: string
  check: CollectionHealthCheck
}

export type CollectionHealthTrackRef = {
  listRoot: string
  filePath: string
}

export type CollectionHealthIgnoreToggleRequest = CollectionHealthTrackRef & {
  requestId: number
  check: CollectionHealthCheck
  ignored: boolean
}

export type CollectionHealthMarkDuplicateFalseRequest = {
  requestId: number
  groupId: string
}

export type CollectionHealthRemoveDuplicatesRequest = {
  requestId: number
  groupId: string
  keepFilePath: string
  token: string
  choices: import('./duplicateCueMerge').CueChoices
  discard: boolean
}

export type CollectionHealthRemoveTracksRequest = {
  requestId: number
  tracks: CollectionHealthTrackRef[]
}

export type CollectionHealthUnifyAlbumRequest = {
  requestId: number
  groupKey: string
  /** 选中的原始专辑名，写回时去除首尾空白。 */
  album: string
  tracks: Array<CollectionHealthTrackRef & { expectedAlbum: string }>
}

export type CollectionHealthActionFailure = {
  filePath: string
  error: string
}

export type CollectionHealthMetadataUpdate = {
  song: Pick<ISongInfo, 'filePath'> & Partial<ISongInfo>
  oldFilePath?: string
}

export type CollectionHealthActionResponse = {
  snapshot: CollectionHealthSnapshot
  failed: CollectionHealthActionFailure[]
  libraryUpdateFailed?: string[]
  updates?: CollectionHealthMetadataUpdate[]
  /** 封面写入或撤销实际改到的曲目。 */
  applied?: CollectionHealthTrackRef[]
  coverUndo?: CollectionHealthCoverUndoRef[]
  removed?: string[]
  removedPlaylistUuids?: string[]
}

type CollectionHealthCoverWrite = CollectionHealthTrackRef & {
  coverDataUrl: string
  sourceRevision: TrackMetadataRevision
}

export type CollectionHealthCoverUndoRef = CollectionHealthTrackRef & {
  coverDigest: string
}

export type CollectionHealthCoverProposal = CollectionHealthCoverWrite & {
  absolutePath: string
  displayName: string
  artist: string
  method: 'fingerprint' | 'search'
  releaseTitle: string
}

export type CollectionHealthCoverMissReason = 'unmatched' | 'wav' | 'covered' | 'failed'

export type CollectionHealthCoverMiss = {
  listRoot: string
  filePath: string
  displayName: string
  artist: string
  reason: CollectionHealthCoverMissReason
}

export type CollectionHealthCoverPreviewRequest = {
  requestId: number
  tracks: CollectionHealthTrackRef[]
}

/** 封面查找有没有用上 AcoustID。missing 是没密钥，invalid 是密钥被拒，unavailable 是声纹组件这次起不来。 */
export type CollectionHealthAcoustIdStatus = 'ready' | 'missing' | 'invalid' | 'unavailable'

export type CollectionHealthCoverPreviewResponse = {
  cancelled: boolean
  proposals: CollectionHealthCoverProposal[]
  misses: CollectionHealthCoverMiss[]
  unmatched: number
  failed: number
  skippedWav: number
  acoustIdStatus: CollectionHealthAcoustIdStatus
}

export type CollectionHealthApplyCoversRequest = {
  requestId: number
  covers: CollectionHealthCoverWrite[]
}

export type CollectionHealthDropCoversRequest = {
  requestId: number
  tracks: CollectionHealthCoverUndoRef[]
}
