import { readKeyChange, readKeyChanges, type KeyEdit } from '../shared/mixtapeKeyChange'
import { mainFilePathKey } from './filePathComparison'
import { saveTransitionMove } from './mixtapeTransitionMoveDb'
import {
  eqMoveFields,
  stemMoveFields,
  type AutomationChange
} from '../shared/mixtapeTransitionMove'
import { readTrackSplits } from '../shared/mixtapeTrackSplits'
import { readStudioPhrases } from '../shared/mixtapeStudioPhrases'
import { readVstSlots } from '../shared/mixtapeVst'
import { isDeepStrictEqual } from 'node:util'
import { getLibraryDb, isSqliteRow } from './libraryDb'
import { isMixtapeStudioProject } from './mixtapeProjectTempoDb'
import {
  readStudioTrackBlocks,
  readStudioFxRanges,
  readStudioTrackFxRanges,
  readStudioTransitionEffects,
  readStudioTransitionFx
} from '../shared/mixtapeStudioTransitionFx'

type SlotEdit = {
  playlistId: string
  trackId: string
  before: unknown
  after: unknown
}
export const setStudioTrackBlocks = (request: SlotEdit) =>
  setTrackValue(request, 'studioTrackBlocks', readStudioTrackBlocks)
export const setStudioVst = (request: SlotEdit) => setTrackValue(request, 'studioVst', readVstSlots)
export const setStudioTrackSplits = (request: SlotEdit & { filePath: string }) =>
  setTrackValue(request, 'studioSplitPoints', readTrackSplits)
export const setStudioPhrases = (request: SlotEdit & { filePath: string }) =>
  setTrackValue(request, 'studioPhrases', readStudioPhrases)
function setTrackValue(
  request: SlotEdit & { filePath?: string },
  field: 'studioTrackBlocks' | 'studioVst' | 'studioPhrases' | 'studioSplitPoints',
  read: (input: unknown) => unknown[] | null
) {
  const db = getLibraryDb()
  if (
    !db ||
    typeof request?.playlistId !== 'string' ||
    typeof request.trackId !== 'string' ||
    !isMixtapeStudioProject(request.playlistId)
  )
    return false
  const { playlistId, trackId, before, after } = request
  const next = read(after)
  if (!isDeepStrictEqual(next, after)) return false
  return db.transaction(() => {
    const row = db
      .prepare<{ info_json: string | null; file_path: string }>(
        'SELECT info_json, file_path FROM mixtape_items WHERE playlist_uuid = ? AND id = ?'
      )
      .get(playlistId, trackId)
    if (!row) return false
    if (field === 'studioPhrases' || field === 'studioSplitPoints') {
      if (typeof request.filePath !== 'string' || !request.filePath) return false
      if (mainFilePathKey(row.file_path) !== mainFilePathKey(request.filePath)) return false
    }
    const info: unknown = JSON.parse(row.info_json || '{}')
    if (!isSqliteRow(info) || !isDeepStrictEqual(before, read(info[field]))) return false
    if (next && (next.length || field === 'studioPhrases')) info[field] = next
    else delete info[field]
    return (
      db
        .prepare('UPDATE mixtape_items SET info_json = ? WHERE playlist_uuid = ? AND id = ?')
        .run(JSON.stringify(info), playlistId, trackId).changes === 1
    )
  })()
}

export function setStudioKeyChange(request: KeyEdit) {
  const db = getLibraryDb()
  if (!db || typeof request?.playlistId !== 'string' || !isMixtapeStudioProject(request.playlistId))
    return false
  const { playlistId, outgoingId, incomingId, before, after } = request
  if (
    typeof outgoingId !== 'string' ||
    !outgoingId ||
    typeof incomingId !== 'string' ||
    !incomingId ||
    outgoingId === incomingId ||
    !isDeepStrictEqual(after, readKeyChange(after))
  )
    return false
  const read = db.prepare<{ info_json: string | null }>(
    'SELECT info_json FROM mixtape_items WHERE playlist_uuid = ? AND id = ?'
  )
  return db.transaction(() => {
    const row = read.get(playlistId, outgoingId)
    if (!row || !read.get(playlistId, incomingId)) return false
    const info: unknown = JSON.parse(row.info_json || '{}')
    if (!isSqliteRow(info)) return false
    const changes = readKeyChanges(info.studioKeyChanges)
    if (!isDeepStrictEqual(before, Object.hasOwn(changes, incomingId) ? changes[incomingId] : null))
      return false
    if (after) info.studioKeyChanges = { ...changes, [incomingId]: after }
    else {
      delete changes[incomingId]
      if (Object.keys(changes).length) info.studioKeyChanges = changes
      else delete info.studioKeyChanges
    }
    return (
      db
        .prepare('UPDATE mixtape_items SET info_json = ? WHERE playlist_uuid = ? AND id = ?')
        .run(JSON.stringify(info), playlistId, outgoingId).changes === 1
    )
  })()
}

type StudioTransitionFxEdit = {
  beforeKey?: unknown
  afterKey?: unknown
  automation?: AutomationChange[]
  playlistId?: string
  outgoingId?: string
  incomingId?: string
  before?: unknown
  beforeRanges?: unknown
  afterRanges?: unknown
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
    if (request.beforeKey !== undefined || request.afterKey !== undefined) {
      const keys = readKeyChanges(info.studioKeyChanges)
      const afterKey = readKeyChange(request.afterKey)
      if (
        !isDeepStrictEqual(request.afterKey, afterKey) ||
        !isDeepStrictEqual(request.beforeKey, keys[incomingId] ?? null)
      )
        return false
      if (afterKey) info.studioKeyChanges = { ...keys, [incomingId]: afterKey }
      else {
        delete keys[incomingId]
        if (Object.keys(keys).length) info.studioKeyChanges = keys
        else delete info.studioKeyChanges
      }
    }
    const fx = readStudioTransitionFx(info.studioTransitionFx)
    if ((fx[incomingId] ?? []).join('|') !== previous.join('|')) return false
    const allRanges = readStudioTrackFxRanges(info.studioTransitionFxRanges)
    const currentRanges = allRanges[incomingId] ?? {}
    const ranges = readStudioFxRanges(request.afterRanges ?? currentRanges)
    if (request.beforeRanges !== undefined || request.afterRanges !== undefined) {
      if (
        !isDeepStrictEqual(request.beforeRanges, currentRanges) ||
        !isDeepStrictEqual(request.afterRanges, ranges) ||
        Object.keys(ranges).some((effect) => !next.some((key) => key === effect))
      )
        return false
    }
    for (const effect of previous) if (!next.includes(effect)) delete ranges[effect]
    if (Object.keys(ranges).length) allRanges[incomingId] = ranges
    else delete allRanges[incomingId]
    info.studioTransitionFxRanges = allRanges
    if (next.length) info.studioTransitionFx = { ...fx, [incomingId]: next }
    else {
      delete fx[incomingId]
      info.studioTransitionFx = fx
    }
    const { automation } = request
    if (
      automation !== undefined &&
      (!Array.isArray(automation) ||
        automation.length > 16 ||
        request.beforeRanges === undefined ||
        request.afterRanges === undefined ||
        automation.some(
          (change) =>
            !change ||
            (change.id !== outgoingId && change.id !== incomingId) ||
            !['volumeEnvelope', ...eqMoveFields, ...stemMoveFields].includes(change.field)
        ))
    )
      throw Error('MIXTAPE_STUDIO_TRANSITION_EFFECT_INVALID')
    if (write.run(JSON.stringify(info), playlistId, outgoingId).changes !== 1) return false
    // The inner write re-reads the outgoing row including the new effects.
    // An envelope conflict must roll back the complete transition.
    if (automation?.length) saveTransitionMove({ playlistId, changes: automation })
    return true
  })()
}
