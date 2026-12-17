import type { ISongInfo } from '../types/globals'

export type QqPlaylist = {
  id: string
  name: string
  kind: 'liked' | 'created' | 'favorite' | 'album' | 'downloaded'
  count: number
}

export type QqTrack = {
  mid: string
  albumMid?: string
  title: string
  artist: string
  album: string
  seconds: number
  playlistTrackNumber?: number
  downloaded?: boolean
  downloadedAtMs?: number
  localAudio?: QqLocalAudio
  localFilePath?: string
  localBytes?: number
  estimatedBytes?: number
  localAnalysis?: Partial<ISongInfo>
  waveformListRoot?: string
  canDownload: boolean
}

export type QqLocalAudio = { format: 'flac' | 'mp3'; bitrate?: 128 | 320 }
export type QqDownloadIssue = 'unavailable' | 'login' | 'failed'
export type QqDownloadFailure = { mid: string; title: string; issue: QqDownloadIssue }
export type QqDownloadResult = {
  saved: { mid: string; audio: QqLocalAudio }[]
  failures: QqDownloadFailure[]
}
export type QqSetAppendResult = { added: number; missing: number; addedMids?: string[] }

export function qqCoverPath(origin?: { mid: string; albumMid?: string }) {
  if (!origin) return undefined
  return origin.albumMid
    ? 'qqmusic-album-cover:' + origin.albumMid
    : 'qqmusic-song-cover:' + origin.mid
}

export const isQqPlaybackUrl = (url?: string | null): boolean =>
  Boolean(url?.startsWith('frkb-preview://qqmusic/'))

export const isQqOnlineTrackPath = (value?: string | null): boolean =>
  Boolean(value?.startsWith('qqmusic-track:'))

export const qqOnlineTrackPath = (id: string, mid: string) => `qqmusic-track:${id}/${mid}`

export const isQqPlaylistUuid = (value?: string | null): boolean =>
  Boolean(value?.startsWith('qqmusic:pl:'))

export const qqPlaylistUuid = (id: string): string => 'qqmusic:pl:' + id
export const isQqDownloadsPlayback = (uuid: string | undefined, song?: ISongInfo | null) =>
  uuid === qqPlaylistUuid('downloaded') && song?.qqMusicOrigin?.id === 'downloaded'
export const getQqPlaylistId = (uuid: string): string =>
  isQqPlaylistUuid(uuid) ? uuid.slice('qqmusic:pl:'.length) : ''

export type QqChannel = 'qq' | 'wechat' | 'qqmusic'
export type QqSelection = { playlistId: string; mids: string[] }

export const isQqPendingPath = (value?: string | null) =>
  typeof value === 'string' &&
  /^qqmusic-pending:(?:liked|downloaded|album-[a-zA-Z0-9]{1,64}|\d+):[a-zA-Z0-9]{14}$/.test(value)

export const isQqVirtualTrackPath = (value?: string | null) =>
  isQqOnlineTrackPath(value) || isQqPendingPath(value) || isQqPlaybackUrl(value)
