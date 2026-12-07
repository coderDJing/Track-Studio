import type { IPioneerPlaylistTrack } from '../../../../types/globals'
import {
  isPlayHistoryNodeId,
  isPlayHistorySessionNodeId,
  playHistoryDurationLabel,
  presentPlayHistoryTrack,
  type PlayHistoryTrack
} from '@shared/playHistory'
import { playHistorySessionKeyFor } from './playHistoryCatalog'

export const playHistoryTracksToPlaylistTracks = (
  playlistId: number,
  tracks: PlayHistoryTrack[]
): IPioneerPlaylistTrack[] =>
  tracks.map((track) => {
    const shown = presentPlayHistoryTrack(track)
    return {
      rowKey: `play-history:${playlistId}:${shown.position}`,
      playlistId,
      playlistName: '',
      trackId: shown.position,
      entryIndex: shown.position,
      title: shown.title,
      artist: shown.artist,
      album: shown.album,
      label: '',
      genre: shown.genre,
      filePath: shown.filePath,
      fileName: shown.fileName,
      fileFormat: '',
      container: '',
      duration: playHistoryDurationLabel(shown.durationSec),
      durationSec: shown.durationSec,
      ...(shown.bpm !== undefined ? { bpm: shown.bpm } : {}),
      ...(shown.key ? { key: shown.key } : {}),
      comment: '',
      fileMissing: !shown.filePath
    }
  })

/** 不是演出历史节点时返回 null，调用方继续走原来的歌单加载。 */
export const loadPlayHistoryPlaylistTracks = async (
  sourceCacheKey: string,
  playlistId: number
): Promise<IPioneerPlaylistTrack[] | null> => {
  if (!isPlayHistoryNodeId(playlistId)) return null
  if (!isPlayHistorySessionNodeId(playlistId)) return []
  const key = playHistorySessionKeyFor(sourceCacheKey, playlistId)
  if (!key) return []
  const result = (await window.electron.ipcRenderer.invoke('play-history:tracks', { key })) as {
    tracks?: PlayHistoryTrack[]
  }
  return playHistoryTracksToPlaylistTracks(
    playlistId,
    Array.isArray(result?.tracks) ? result.tracks : []
  )
}
