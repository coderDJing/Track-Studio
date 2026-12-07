import {
  reliableCalendarDate,
  type ParsedHistorySession,
  type PlayHistoryTrack
} from '../../../shared/playHistory'

export type PioneerHistoryTrackSnapshot = {
  title?: string
  artist?: string
  album?: string
  genre?: string
  filePath?: string
  fileName?: string
  durationSec?: number
  bpm?: number
  key?: string
  entryIndex?: number
}

const text = (value: unknown) => String(value ?? '').trim()

/** 把已经从 Device Library / OneLibrary 读出的演出整理成快照。不写回 U 盘。 */
export const parsePioneerHistorySessions = (
  sessions: Array<{ id: number; name: string }>,
  tracksById: ReadonlyMap<number, PioneerHistoryTrackSnapshot[]>
): ParsedHistorySession[] =>
  sessions
    .filter((session) => Number.isInteger(session.id) && session.id > 0)
    .map((session) => {
      const ordered = [...(tracksById.get(session.id) || [])].sort(
        (left, right) => Number(left.entryIndex) - Number(right.entryIndex)
      )
      const tracks: PlayHistoryTrack[] = ordered.map((track, index) => ({
        position: index + 1,
        title: text(track.title),
        artist: text(track.artist),
        album: text(track.album),
        genre: text(track.genre),
        filePath: text(track.filePath),
        fileName: text(track.fileName),
        durationSec: Number(track.durationSec) > 0 ? Number(track.durationSec) : 0,
        ...(Number(track.bpm) > 0 ? { bpm: Number(track.bpm) } : {}),
        ...(text(track.key) ? { key: text(track.key) } : {})
      }))
      const name = text(session.name)
      return {
        sessionId: String(session.id),
        name,
        playedOn: reliableCalendarDate(name),
        tracks
      }
    })
