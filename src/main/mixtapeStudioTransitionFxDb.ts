import { getLibraryDb, isSqliteRow } from './libraryDb'
import { isMixtapeStudioProject } from './mixtapeProjectTempoDb'
import {
  readStudioTransitionEffects,
  readStudioTransitionFx
} from '../shared/mixtapeStudioTransitionFx'

type StudioTransitionFxEdit = {
  playlistId?: string
  outgoingId?: string
  incomingId?: string
  before?: unknown
  after?: unknown
}

export function setStudioTransitionEffects(request: StudioTransitionFxEdit = {}) {
  const { playlistId, outgoingId, incomingId, before, after } = request
  const db = getLibraryDb()
  const previous = readStudioTransitionEffects(before)
  const next = readStudioTransitionEffects(after)
  if (
    !db ||
    typeof playlistId !== 'string' ||
    !isMixtapeStudioProject(playlistId) ||
    typeof outgoingId !== 'string' ||
    typeof incomingId !== 'string' ||
    outgoingId === incomingId ||
    !Array.isArray(before) ||
    previous.length !== before.length ||
    !Array.isArray(after) ||
    next.length !== after.length
  )
    throw Error('MIXTAPE_STUDIO_TRANSITION_EFFECT_INVALID')

  const read = db.prepare<{ info_json: string | null }>(
    'SELECT info_json FROM mixtape_items WHERE playlist_uuid = ? AND id = ?'
  )
  const write = db.prepare(
    'UPDATE mixtape_items SET info_json = ? WHERE playlist_uuid = ? AND id = ?'
  )
  return db.transaction(() => {
    const outgoing = read.get(playlistId, outgoingId)
    if (!outgoing || !read.get(playlistId, incomingId)) return false
    const info: unknown = JSON.parse(outgoing.info_json || '{}')
    if (!isSqliteRow(info)) return false
    const fx = readStudioTransitionFx(info.studioTransitionFx)
    if ((fx[incomingId] ?? []).join('|') !== previous.join('|')) return false
    if (next.length) info.studioTransitionFx = { ...fx, [incomingId]: next }
    else {
      delete fx[incomingId]
      info.studioTransitionFx = fx
    }
    return write.run(JSON.stringify(info), playlistId, outgoingId).changes === 1
  })()
}
