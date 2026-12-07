import fs from 'node:fs/promises'
import path from 'node:path'
import {
  mergePlayHistorySessions,
  type PlayHistorySessionDraft,
  type PlayHistoryStoredSession,
  type PlayHistoryTrack
} from '../../../shared/playHistory'

const isTrack = (value: unknown): value is PlayHistoryTrack => {
  if (!value || typeof value !== 'object') return false
  const track = value as PlayHistoryTrack
  return typeof track.title === 'string' && typeof track.artist === 'string'
}

const isSession = (value: unknown): value is PlayHistoryStoredSession => {
  if (!value || typeof value !== 'object') return false
  const session = value as PlayHistoryStoredSession
  return (
    typeof session.key === 'string' &&
    typeof session.sourceKind === 'string' &&
    typeof session.sourceId === 'string' &&
    typeof session.sessionId === 'string' &&
    Array.isArray(session.tracks) &&
    session.tracks.every(isTrack)
  )
}

export const readPlayHistoryStore = async (filePath: string) => {
  try {
    const parsed = JSON.parse(await fs.readFile(filePath, 'utf8')) as { sessions?: unknown }
    if (!Array.isArray(parsed.sessions)) return []
    return parsed.sessions.filter(isSession)
  } catch {
    return []
  }
}

export const writePlayHistoryStore = async (
  filePath: string,
  sessions: PlayHistoryStoredSession[]
) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const temporary = `${filePath}.${process.pid}.tmp`
  await fs.writeFile(temporary, `${JSON.stringify({ version: 1, sessions })}\n`, 'utf8')
  await fs.rename(temporary, filePath)
}

export const importIntoPlayHistoryStore = async (
  filePath: string,
  incoming: PlayHistorySessionDraft[],
  importedAt: string
) => {
  const existing = await readPlayHistoryStore(filePath)
  const merged = mergePlayHistorySessions(existing, incoming, importedAt)
  if (merged.imported > 0) await writePlayHistoryStore(filePath, merged.sessions)
  return merged
}
