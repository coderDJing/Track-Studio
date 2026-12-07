import { playHistorySessionKey, type PlayHistoryStoredSession } from '../../../shared/playHistory'
import { readPlayHistorySource, type PlayHistoryReadRequest } from './readSource'
import { importIntoPlayHistoryStore, readPlayHistoryStore } from './store'

export type PlayHistorySyncResult = {
  available: boolean
  reason?: string
  sourceId: string
  imported: number
  skipped: number
  sessions: Array<{
    key: string
    name: string
    playedOn: string | null
    trackCount: number
  }>
}

const summary = (session: PlayHistoryStoredSession) => ({
  key: session.key,
  name: session.name,
  playedOn: session.playedOn,
  trackCount: session.tracks.length
})

export const syncPlayHistory = async (
  request: PlayHistoryReadRequest,
  storeFile: string,
  importedAt = new Date().toISOString()
): Promise<PlayHistorySyncResult> => {
  const read = await readPlayHistorySource(request)
  const existing = await readPlayHistoryStore(storeFile)
  const sameSource = (session: PlayHistoryStoredSession) =>
    session.sourceKind === request.sourceKind && session.sourceId === read.sourceId
  if (!read.available) {
    return {
      available: false,
      reason: read.reason,
      sourceId: read.sourceId,
      imported: 0,
      skipped: 0,
      sessions: existing.filter(sameSource).map(summary)
    }
  }
  const merged = await importIntoPlayHistoryStore(storeFile, read.sessions, importedAt)
  return {
    available: true,
    sourceId: read.sourceId,
    imported: merged.imported,
    skipped: merged.skipped,
    sessions: merged.sessions.filter(sameSource).map(summary)
  }
}

export const storedPlayHistoryTracks = async (storeFile: string, key: string) => {
  const sessionKey = String(key || '')
  if (!sessionKey) return []
  const sessions = await readPlayHistoryStore(storeFile)
  return sessions.find((session) => session.key === sessionKey)?.tracks || []
}

export const playHistoryKey = playHistorySessionKey
