import {
  fileNameFromPath,
  normalizeHistoryBpm,
  reliableCalendarDate,
  type ParsedHistorySession,
  type PlayHistoryTrack
} from '../../../shared/playHistory'

export type RekordboxHistoryRow = {
  id?: unknown
  name?: unknown
  attribute?: unknown
  dateCreated?: unknown
  seq?: unknown
}

export type RekordboxHistoryTrackRow = {
  historyId?: unknown
  trackNo?: unknown
  title?: unknown
  artist?: unknown
  album?: unknown
  filePath?: unknown
  fileName?: unknown
  durationSec?: unknown
  bpm?: unknown
}

const text = (value: unknown) => String(value ?? '').trim()

/**
 * 把 rekordbox djmdHistory / djmdSongHistory 的行变成演出快照。
 * 标题和艺人取自读取当时的内容行，之后曲库标签再改也不会回到这里。
 */
export const parseRekordboxHistoryRows = (
  histories: RekordboxHistoryRow[],
  tracks: RekordboxHistoryTrackRow[]
): ParsedHistorySession[] => {
  const tracksByHistory = new Map<string, RekordboxHistoryTrackRow[]>()
  for (const track of tracks) {
    const historyId = text(track.historyId)
    if (!historyId) continue
    const list = tracksByHistory.get(historyId) || []
    list.push(track)
    tracksByHistory.set(historyId, list)
  }

  return histories
    .map((history, index) => ({ history, index }))
    .filter(({ history }) => text(history.id) && Number(history.attribute) !== 1)
    .sort((left, right) => {
      const leftDate = reliableCalendarDate(left.history.dateCreated) || ''
      const rightDate = reliableCalendarDate(right.history.dateCreated) || ''
      if (leftDate && rightDate && leftDate !== rightDate) return rightDate.localeCompare(leftDate)
      if (leftDate && !rightDate) return -1
      if (!leftDate && rightDate) return 1
      const seq = Number(right.history.seq) - Number(left.history.seq)
      return seq || left.index - right.index
    })
    .map(({ history }) => {
      const id = text(history.id)
      const ordered = [...(tracksByHistory.get(id) || [])].sort((left, right) => {
        const delta = Number(left.trackNo) - Number(right.trackNo)
        return Number.isFinite(delta) ? delta : 0
      })
      const sessionTracks: PlayHistoryTrack[] = ordered.map((track, index) => {
        const filePath = text(track.filePath)
        const bpm = normalizeHistoryBpm(track.bpm)
        const duration = Number(track.durationSec)
        return {
          position: index + 1,
          title: text(track.title),
          artist: text(track.artist),
          album: text(track.album),
          genre: '',
          filePath,
          fileName: text(track.fileName) || fileNameFromPath(filePath),
          durationSec: Number.isFinite(duration) && duration > 0 ? duration : 0,
          ...(bpm !== undefined ? { bpm } : {})
        }
      })
      return {
        sessionId: id,
        name: text(history.name),
        playedOn: reliableCalendarDate(history.dateCreated) || reliableCalendarDate(history.name),
        tracks: sessionTracks
      }
    })
}
