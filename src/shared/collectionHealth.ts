import type { CueSet } from './duplicateCueMerge'
import type { ISongInfo } from '../types/globals'
import type { TrackMetadataRevision } from './trackMetadataEdit'

export type CollectionHealthCorruptReason =
  'unreadable' | 'empty' | 'badHeader' | 'decodeFailed' | 'truncated' | 'checksumFailed'

export type CollectionHealthCheck =
  | 'lowBitrate'
  | 'corrupt'
  | 'noCover'
  | 'albumTags'
  | 'incompleteAlbums'
  | 'genreTags'
  | 'duplicates'

export const COLLECTION_HEALTH_CHECKS: CollectionHealthCheck[] = [
  'lowBitrate',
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
  /** 组内可解析时长的极差（秒）。有曲目缺时长时为 null，并降为 likely。 */
  durationSpreadSeconds: number | null
}

export type CollectionHealthCheckResult = {
  status: CollectionHealthCheckStatus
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
