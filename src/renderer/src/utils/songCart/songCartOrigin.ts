import type { ISongInfo } from 'src/types/globals'
import type { SongCartItem, SongCartOriginKind } from '@shared/songCart'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { RECORDING_LIBRARY_UUID } from '@shared/recordingLibrary'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { NETEASE_DOWNLOADED_UUID, isNeteasePlaylistUuid } from '@shared/netease'
import { isQqPlaylistUuid } from '@shared/qqMusic'
import libraryUtils from '@renderer/utils/libraryUtils'
import { isExternalDjPlaybackSource } from '@renderer/utils/externalDjPlaybackSource'
import { playbackTransferOrigin } from '@renderer/utils/libraryTransfer'
import { localizeLibraryPath, t } from '@renderer/utils/translate'

export type SongCartDraft = Omit<SongCartItem, 'id' | 'addedAtMs'>

const ORIGIN_LABEL_KEYS: Partial<Record<SongCartOriginKind, string>> = {
  recycle: 'songCart.origin.recycleBin',
  recording: 'songCart.origin.recording',
  external: 'library.externalPlaylist',
  neteaseOnline: 'songCart.origin.netease',
  neteaseDownloaded: 'songCart.origin.netease',
  qq: 'qqMusic.name',
  icloud: 'icloud.title',
  file: 'songCart.origin.file'
}

export const getSongCartOriginDisplay = (
  item: Pick<SongCartItem, 'originKind' | 'originLabel' | 'song'>
) => {
  const key = ORIGIN_LABEL_KEYS[item.originKind]
  if (key) return t(key)
  const label = item.originLabel
  if (!label) return t('songCart.origin.file')
  if (item.originKind !== 'dj') return localizeLibraryPath(label)
  if (label === 'Pioneer USB' && !item.song.externalSourceName) return t('savedFilters.pioneerUsb')
  return label
}

export type CoreLibraryName = 'FilterLibrary' | 'CuratedLibrary' | 'SetLibrary' | 'MixtapeLibrary'

const normalizeLibraryPath = (value: string) => (value || '').replace(/\\/g, '/')

export const resolveCoreLibraryNameByUuid = (uuid: string): CoreLibraryName | '' => {
  const dirPath = normalizeLibraryPath(libraryUtils.findDirPathByUuid(uuid))
  for (const name of ['FilterLibrary', 'CuratedLibrary', 'SetLibrary', 'MixtapeLibrary'] as const) {
    if (dirPath === `library/${name}` || dirPath.startsWith(`library/${name}/`)) return name
  }
  return ''
}

/** 判断一首歌的出身。智能歌单的行要先换成它背后的真实歌单再调用。 */
export const classifySongOrigin = (sourceListUuid: string, song: ISongInfo): SongCartOriginKind => {
  const uuid = String(sourceListUuid || '').trim()
  if (song.icloudOrigin) return 'icloud'
  if (isQqPlaylistUuid(uuid) && song.qqMusicOrigin) return 'qq'
  if (uuid === NETEASE_DOWNLOADED_UUID) return 'neteaseDownloaded'
  if (isNeteasePlaylistUuid(uuid)) {
    return song.neteaseDownloaded && song.neteaseLocalPath ? 'neteaseDownloaded' : 'neteaseOnline'
  }
  if (uuid === RECYCLE_BIN_UUID) return 'recycle'
  if (uuid === RECORDING_LIBRARY_UUID) return 'recording'
  if (uuid === EXTERNAL_PLAYLIST_UUID) return 'external'
  if (isExternalDjPlaybackSource(uuid, song) || song.externalLibraryKind) return 'dj'
  const node = uuid ? libraryUtils.getLibraryTreeByUUID(uuid) : null
  if (node?.type === 'setList') return 'set'
  if (node?.type === 'mixtapeList') return 'mixtape'
  if (node?.type === 'songList') {
    const libraryName = resolveCoreLibraryNameByUuid(uuid)
    if (libraryName === 'FilterLibrary' || libraryName === 'CuratedLibrary') return 'library'
  }
  return 'file'
}

const resolveSourceLibraryName = (kind: SongCartOriginKind, uuid: string) => {
  switch (kind) {
    case 'recycle':
      return 'RecycleBin'
    case 'recording':
      return 'RecordingLibrary'
    case 'external':
      return 'ExternalPlaylist'
    case 'dj':
      return 'PioneerDeviceLibrary'
    case 'neteaseOnline':
    case 'neteaseDownloaded':
      return 'NeteaseLibrary'
    case 'qq':
      return 'QqMusicLibrary'
    case 'icloud':
      return 'IcloudLibrary'
    case 'file':
      return ''
    default:
      return resolveCoreLibraryNameByUuid(uuid)
  }
}

const resolveOriginLabel = (kind: SongCartOriginKind, uuid: string, song: ISongInfo) => {
  const key = ORIGIN_LABEL_KEYS[kind]
  if (key) return t(key)
  const origin = playbackTransferOrigin(uuid, song)
  return String(origin.originPathSnapshot || '').trim()
}

/** 列表波形缓存按歌单目录存放；条目来自不同歌单，所以每首歌自带目录。 */
const resolveWaveformListRoot = (kind: SongCartOriginKind, uuid: string, song: ISongInfo) => {
  const own = String(song.waveformPreviewListRoot || '').trim()
  if (own) return own
  if (kind === 'recording') return 'library/RecordingLibrary'
  if (kind === 'library' || kind === 'recycle') return libraryUtils.findDirPathByUuid(uuid) || ''
  return ''
}

/** 落盘前去掉封面等大字段，只留展示、试听和落放需要的信息。 */
export const sanitizeSongForCart = (
  song: ISongInfo,
  kind: SongCartOriginKind,
  uuid: string
): ISongInfo => {
  const next: ISongInfo = { ...song, cover: null }
  delete next.beatGridMap
  delete next.rekordboxGridEntries
  delete next.songStructure
  delete next.qqMusicDownloadActive
  // 智能歌单行已在入车时换成真实来源，保留这个字段会让后续的路径跟踪又跳回智能歌单。
  delete next.savedFilterSourceUuid
  const listRoot = resolveWaveformListRoot(kind, uuid, song)
  if (listRoot) next.waveformPreviewListRoot = listRoot
  return next
}

export const buildSongCartDraft = (
  song: ISongInfo,
  sourceListUuid: string,
  extra?: { qqPlaylistId?: string }
): SongCartDraft | null => {
  const uuid = String(song.savedFilterSourceUuid || sourceListUuid || '').trim()
  if (!String(song.filePath || '').trim()) return null
  const originKind = classifySongOrigin(uuid, song)
  const draft: SongCartDraft = {
    originKind,
    sourceListUuid: uuid,
    sourceLibraryName: resolveSourceLibraryName(originKind, uuid),
    originLabel: resolveOriginLabel(originKind, uuid, song),
    song: sanitizeSongForCart(song, originKind, uuid)
  }
  if (extra?.qqPlaylistId) draft.qqPlaylistId = extra.qqPlaylistId
  return draft
}

/** 只有能直接读到本地文件的条目才能在购物车里试听。 */
export const canPreviewSongCartItem = (item: Pick<SongCartItem, 'originKind'>) =>
  item.originKind !== 'qq' && item.originKind !== 'icloud' && item.originKind !== 'neteaseOnline'

/** 需要在磁盘上确认存在的条目（在线曲目的存在性由各自服务判断）。 */
export const hasCheckableLocalFile = (item: Pick<SongCartItem, 'originKind'>) =>
  canPreviewSongCartItem(item)
