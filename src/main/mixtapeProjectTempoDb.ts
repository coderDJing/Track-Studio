import {
  readFreeTempoPairs,
  type FreeTempoPair,
  readStudioTempoPreset,
  type MixtapeProjectBpmPoint,
  type StudioTempoPreset
} from '../shared/mixtapeArrangement'
import { isDeepStrictEqual } from 'node:util'
import { readVstSlots, type VstSlot } from '../shared/mixtapeVst'
import { normalizeStudioMaster, type MixtapeStudioMaster } from '../shared/mixtapeStudioMaster'
import {
  isStudioAudioLane,
  readMixtapeSampleClips,
  type MixtapeSampleClip,
  type ArrangementChanges,
  type ArrangementPositionChange
} from '../shared/mixtapeSampleClips'
import { writeMashupTrack } from './mixtapeMashupTrackDb'
import { writeMixtapeOrder } from './mixtapeOrderDb'
import {
  editStudioMarkers,
  isStudioMarker,
  type StudioMarkerEdit
} from '../shared/mixtapeStudioMarkers'
import { applyMixtapeStudioEdit } from './mixtapeStudioEditsDb'
import { getLibraryDb } from './libraryDb'
import { saveTransitionMove } from './mixtapeTransitionMoveDb'
import { listPositionLocks, readPositionLockIds } from '../shared/mixtapePositionLocks'
import { log } from './log'

const PROJECT_TABLE = 'mixtape_projects'
const DEFAULT_PROJECT_MIX_MODE = 'stem'
const DEFAULT_PROJECT_STEM_MODE = '4stems'
const DEFAULT_PROJECT_STEM_PROFILE = 'quality'
const SAME_SEC_EPSILON = 0.0001

export const DEFAULT_MIXTAPE_PROJECT_LANE_COUNT = 2
export const MAX_MIXTAPE_PROJECT_LANE_COUNT = 4

// 时间线泳道数只允许 2 或 4；其余取值一律回落到默认的双轨。
export const normalizeMixtapeProjectLaneCount = (value: unknown): number => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return DEFAULT_MIXTAPE_PROJECT_LANE_COUNT
  return Math.floor(numeric) >= MAX_MIXTAPE_PROJECT_LANE_COUNT
    ? MAX_MIXTAPE_PROJECT_LANE_COUNT
    : DEFAULT_MIXTAPE_PROJECT_LANE_COUNT
}

export type MixtapeProjectBpmEnvelopeSnapshot = {
  bpmEnvelope: MixtapeProjectBpmPoint[]
  bpmEnvelopeDurationSec: number
  gridPhaseOffsetSec?: number
  studioTempo?: StudioTempoPreset | null
  freeTempoPairs?: FreeTempoPair[]
}

type ProjectInfoJson = Record<string, unknown>

const isProjectInfoJson = (value: unknown): value is ProjectInfoJson =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const parseProjectInfoJson = (raw: unknown): ProjectInfoJson => {
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return isProjectInfoJson(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

export function isMixtapeStudioProject(playlistUuid: string): boolean {
  if (!playlistUuid) return false
  const row = getLibraryDb()
    ?.prepare('SELECT info_json FROM mixtape_projects WHERE playlist_uuid = ?')
    .get(playlistUuid)
  return parseProjectInfoJson(row?.info_json).editor === 'studio'
}

export function accessStudioMarkers(playlistId: string, edit?: StudioMarkerEdit) {
  const db = getLibraryDb()
  if (!db || !playlistId) throw Error('MIXTAPE_MARKER_PROJECT_UNAVAILABLE')
  return db.transaction(() => {
    const row = ensureProjectRow(playlistId)
    if (!row) throw Error('MIXTAPE_MARKER_PROJECT_UNAVAILABLE')
    const info = parseProjectInfoJson(row.info_json)
    const current = info.studioMarkers ?? []
    if (!Array.isArray(current) || !current.every(isStudioMarker))
      throw Error('MIXTAPE_MARKER_INVALID')
    if (!edit) return current
    const next = editStudioMarkers(current, edit)
    db.prepare(
      "UPDATE mixtape_projects SET info_json=json_set(COALESCE(NULLIF(info_json,''),'{}'),'$.studioMarkers',json(?)), updated_at_ms=? WHERE playlist_uuid=?"
    ).run(JSON.stringify(next), Date.now(), playlistId)
    return next
  })()
}

export function accessMixtapeStudioMaster(
  playlistId: string,
  change?: Partial<MixtapeStudioMaster> & { beforeVst?: VstSlot[] }
): MixtapeStudioMaster {
  const db = getLibraryDb()
  const row = db
    ?.prepare('SELECT info_json FROM mixtape_projects WHERE playlist_uuid = ?')
    .get(playlistId)
  const info = parseProjectInfoJson(row?.info_json)
  if (!db || info.editor !== 'studio') throw new Error('MIXTAPE_STUDIO_PROJECT_UNAVAILABLE')
  const current = normalizeStudioMaster(info.studioMaster)
  if (!change) return current
  if (
    change.vst !== undefined &&
    (!isDeepStrictEqual(current.vst ?? [], change.beforeVst) ||
      !isDeepStrictEqual(readVstSlots(change.vst), change.vst))
  )
    throw Error('MIXTAPE_MASTER_VST_CONFLICT')
  const next = normalizeStudioMaster({
    ...current,
    ...(change.vst !== undefined ? { vst: change.vst } : {}),
    ...(typeof change.autoGain === 'boolean' ? { autoGain: change.autoGain } : {}),
    ...(Number.isFinite(change.targetLufs) ? { targetLufs: change.targetLufs } : {}),
    ...(typeof change.limiter === 'boolean' ? { limiter: change.limiter } : {}),
    ...(Number.isFinite(change.limitGain) ? { limitGain: change.limitGain } : {}),
    ...(Number.isFinite(change.ceiling) ? { ceiling: change.ceiling } : {}),
    ...(change.tracks ? { tracks: { ...current.tracks, ...change.tracks } } : {}),
    ...(change.compressor ? { compressor: change.compressor } : {})
  })
  if (JSON.stringify(next) === JSON.stringify(current)) return current
  info.studioMaster = next
  db.prepare(
    'UPDATE mixtape_projects SET info_json = ?, updated_at_ms = ? WHERE playlist_uuid = ?'
  ).run(JSON.stringify(info), Date.now(), playlistId)
  return next
}

export function accessMixtapeStudioSampleMutes(
  playlistId: string,
  change?: { lane: number; muted: boolean }
): number[] {
  const db = getLibraryDb()
  const row = db
    ?.prepare('SELECT info_json FROM mixtape_projects WHERE playlist_uuid = ?')
    .get(playlistId)
  const info = parseProjectInfoJson(row?.info_json)
  if (!db || info.editor !== 'studio') throw new Error('MIXTAPE_SAMPLE_PROJECT_UNAVAILABLE')
  const current = Array.isArray(info.sampleMutedLanes) ? info.sampleMutedLanes : []
  const muted = new Set<number>(current.filter(isStudioAudioLane))
  if (!change) return [...muted]
  if (!isStudioAudioLane(change.lane) || typeof change.muted !== 'boolean')
    throw new Error('MIXTAPE_SAMPLE_LANE_INVALID')
  if (change.muted) muted.add(change.lane)
  else muted.delete(change.lane)
  info.sampleMutedLanes = [...muted].sort((a, b) => a - b)
  db.prepare(
    'UPDATE mixtape_projects SET info_json = ?, updated_at_ms = ? WHERE playlist_uuid = ?'
  ).run(JSON.stringify(info), Date.now(), playlistId)
  return [...muted]
}

const normalizeProjectBpmEnvelope = (raw: unknown): MixtapeProjectBpmPoint[] => {
  const points = Array.isArray(raw)
    ? raw
        .map((item) => {
          const entry = isProjectInfoJson(item) ? item : null
          const sec = Number(entry?.sec)
          const bpm = Number(entry?.bpm)
          if (!Number.isFinite(sec) || sec < 0) return null
          if (!Number.isFinite(bpm) || bpm <= 0) return null
          return {
            sec: Number(sec.toFixed(4)),
            bpm: Number(bpm.toFixed(4)),
            source:
              entry?.source === 'auto' || entry?.source === 'manual' ? entry.source : undefined
          } satisfies MixtapeProjectBpmPoint
        })
        .filter((item) => item !== null)
    : []
  if (!points.length) return []
  // 同一时刻的两个控制点分别代表跳变前后的 BPM，必须保留原始顺序。
  return points.sort((left, right) => left.sec - right.sec)
}

const normalizeDurationSec = (value: unknown) => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric <= 0) return 0
  return Number(numeric.toFixed(4))
}

const normalizePhaseOffsetSec = (value: unknown) => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric < 0) return 0
  return Number(numeric.toFixed(4))
}

const ensureProjectRow = (playlistUuid: string) => {
  const db = getLibraryDb()
  if (!db) return null
  const normalizedPlaylistUuid = typeof playlistUuid === 'string' ? playlistUuid.trim() : ''
  if (!normalizedPlaylistUuid) return null
  try {
    const row = db
      .prepare(
        `SELECT playlist_uuid, mix_mode, stem_mode, stem_profile, info_json
         FROM ${PROJECT_TABLE}
         WHERE playlist_uuid = ?`
      )
      .get(normalizedPlaylistUuid) as
      | {
          playlist_uuid: string
          mix_mode?: string | null
          stem_mode?: string | null
          stem_profile?: string | null
          info_json?: string | null
        }
      | undefined
    if (row) return row
    const now = Date.now()
    db.prepare(
      `INSERT INTO ${PROJECT_TABLE} (
         playlist_uuid,
         mix_mode,
         stem_mode,
         stem_profile,
         created_at_ms,
         updated_at_ms,
         info_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      normalizedPlaylistUuid,
      DEFAULT_PROJECT_MIX_MODE,
      DEFAULT_PROJECT_STEM_MODE,
      DEFAULT_PROJECT_STEM_PROFILE,
      now,
      now,
      null
    )
    return {
      playlist_uuid: normalizedPlaylistUuid,
      mix_mode: DEFAULT_PROJECT_MIX_MODE,
      stem_mode: DEFAULT_PROJECT_STEM_MODE,
      stem_profile: DEFAULT_PROJECT_STEM_PROFILE,
      info_json: null
    }
  } catch (error) {
    log.error('[sqlite] ensure mixtape project row failed', {
      playlistUuid: normalizedPlaylistUuid,
      error
    })
    return null
  }
}

export function getMixtapeProjectBpmEnvelope(
  playlistUuid: string
): MixtapeProjectBpmEnvelopeSnapshot {
  const row = ensureProjectRow(playlistUuid)
  if (!row) {
    return {
      bpmEnvelope: [],
      bpmEnvelopeDurationSec: 0
    }
  }
  const info = parseProjectInfoJson(row.info_json)
  const bpmEnvelope = normalizeProjectBpmEnvelope(info.mixBpmEnvelope)
  const explicitDurationSec = normalizeDurationSec(info.mixBpmEnvelopeDurationSec)
  const inferredDurationSec = bpmEnvelope.reduce(
    (result, point) => (point.sec > result ? point.sec : result),
    0
  )
  return {
    bpmEnvelope,
    bpmEnvelopeDurationSec: explicitDurationSec || inferredDurationSec,
    gridPhaseOffsetSec: normalizePhaseOffsetSec(info.mixBpmEnvelopePhaseOffsetSec),
    ...(info.editor === 'studio'
      ? {
          studioTempo: readStudioTempoPreset(info.studioTempo),
          ...(Array.isArray(info.freeTempoPairs)
            ? { freeTempoPairs: readFreeTempoPairs(info.freeTempoPairs) }
            : {})
        }
      : {})
  }
}

export function upsertMixtapeProjectBpmEnvelope(
  playlistUuid: string,
  nextSnapshot: MixtapeProjectBpmEnvelopeSnapshot
): { updated: number } {
  const db = getLibraryDb()
  if (!db) return { updated: 0 }
  const row = ensureProjectRow(playlistUuid)
  if (!row) return { updated: 0 }
  const nextEnvelope = normalizeProjectBpmEnvelope(nextSnapshot?.bpmEnvelope)
  const nextDurationSec = normalizeDurationSec(nextSnapshot?.bpmEnvelopeDurationSec)
  const nextPhaseOffsetSec = normalizePhaseOffsetSec(nextSnapshot?.gridPhaseOffsetSec)
  try {
    const info = parseProjectInfoJson(row.info_json)
    const currentEnvelope = normalizeProjectBpmEnvelope(info.mixBpmEnvelope)
    const currentDurationSec = normalizeDurationSec(info.mixBpmEnvelopeDurationSec)
    const currentPhaseOffsetSec = normalizePhaseOffsetSec(info.mixBpmEnvelopePhaseOffsetSec)
    const sameEnvelope = JSON.stringify(currentEnvelope) === JSON.stringify(nextEnvelope)
    const sameDuration = Math.abs(currentDurationSec - nextDurationSec) <= SAME_SEC_EPSILON
    const samePhaseOffset = Math.abs(currentPhaseOffsetSec - nextPhaseOffsetSec) <= SAME_SEC_EPSILON
    if (sameEnvelope && sameDuration && samePhaseOffset) return { updated: 0 }
    if (nextEnvelope.length >= 2 && nextDurationSec > 0) {
      info.mixBpmEnvelope = nextEnvelope
      info.mixBpmEnvelopeDurationSec = nextDurationSec
      info.mixBpmEnvelopePhaseOffsetSec = nextPhaseOffsetSec
    } else {
      delete info.mixBpmEnvelope
      delete info.mixBpmEnvelopeDurationSec
      delete info.mixBpmEnvelopePhaseOffsetSec
    }
    info.mixBpmEnvelopeUpdatedAt = Date.now()
    const updatedAtMs = Date.now()
    const update = db
      .prepare(
        `UPDATE ${PROJECT_TABLE} SET info_json = ?, updated_at_ms = ? WHERE playlist_uuid = ?`
      )
      .run(JSON.stringify(info), updatedAtMs, row.playlist_uuid)
    return {
      updated: Number(update?.changes || 0)
    }
  } catch (error) {
    log.error('[sqlite] mixtape project bpm envelope upsert failed', {
      playlistUuid,
      error
    })
    return { updated: 0 }
  }
}

export function getMixtapeProjectLaneCount(playlistUuid: string): number {
  const row = ensureProjectRow(playlistUuid)
  if (!row) return DEFAULT_MIXTAPE_PROJECT_LANE_COUNT
  const info = parseProjectInfoJson(row.info_json)
  return normalizeMixtapeProjectLaneCount(info.laneCount)
}

export function upsertMixtapeProjectLaneCount(
  playlistUuid: string,
  laneCount: unknown
): { updated: number; laneCount: number } {
  const resolvedLaneCount = normalizeMixtapeProjectLaneCount(laneCount)
  const db = getLibraryDb()
  if (!db) return { updated: 0, laneCount: resolvedLaneCount }
  const row = ensureProjectRow(playlistUuid)
  if (!row) return { updated: 0, laneCount: resolvedLaneCount }
  try {
    const info = parseProjectInfoJson(row.info_json)
    if (normalizeMixtapeProjectLaneCount(info.laneCount) === resolvedLaneCount) {
      return { updated: 0, laneCount: resolvedLaneCount }
    }
    if (resolvedLaneCount === DEFAULT_MIXTAPE_PROJECT_LANE_COUNT) {
      delete info.laneCount
    } else {
      info.laneCount = resolvedLaneCount
    }
    info.laneCountUpdatedAt = Date.now()
    const update = db
      .prepare(
        `UPDATE ${PROJECT_TABLE} SET info_json = ?, updated_at_ms = ? WHERE playlist_uuid = ?`
      )
      .run(JSON.stringify(info), Date.now(), row.playlist_uuid)
    return {
      updated: Number(update?.changes || 0),
      laneCount: resolvedLaneCount
    }
  } catch (error) {
    log.error('[sqlite] mixtape project lane count upsert failed', {
      playlistUuid,
      error
    })
    return { updated: 0, laneCount: resolvedLaneCount }
  }
}

export function accessMixtapeSampleClips(
  payload: {
    playlistId?: string
    before?: unknown
    after?: unknown
    positions?: ArrangementPositionChange[]
    transition?: ArrangementChanges['transition']
    order?: ArrangementChanges['order']
    orderClock?: ArrangementChanges['orderClock']
    tempoPairs?: ArrangementChanges['tempoPairs']
    mashupTrack?: ArrangementChanges['mashupTrack']
    timeMarkers?: ArrangementChanges['timeMarkers']
    timeCuts?: ArrangementChanges['timeCuts']
    mixOut?: ArrangementChanges['mixOut']
  },
  importedAssets: string[] = []
): MixtapeSampleClip[] {
  const db = getLibraryDb()
  const playlistId = typeof payload?.playlistId === 'string' ? payload.playlistId.trim() : ''
  if (!db || !playlistId) throw new Error('MIXTAPE_SAMPLE_PROJECT_UNAVAILABLE')
  return db.transaction(() => {
    const row = ensureProjectRow(playlistId)
    if (!row) throw new Error('MIXTAPE_SAMPLE_PROJECT_UNAVAILABLE')
    const info = parseProjectInfoJson(row.info_json)
    const items = db.prepare('SELECT id FROM mixtape_items WHERE playlist_uuid = ?').all(playlistId)
    const trackIds = new Set(items.map((item) => (item as { id: string }).id))
    const hasSource = (clip: MixtapeSampleClip, ids: Set<string>) =>
      clip.trackId ? ids.has(clip.trackId) : !!clip.externalSource
    const current = readMixtapeSampleClips(info.sampleClips).filter((clip) =>
      hasSource(clip, trackIds)
    )
    if (!Object.hasOwn(payload, 'after')) return current
    if (JSON.stringify(readMixtapeSampleClips(payload.before)) !== JSON.stringify(current))
      throw new Error('MIXTAPE_SAMPLE_CLIPS_CHANGED')
    const targetIds = new Set(trackIds)
    if (payload.mashupTrack?.insert) targetIds.add(payload.mashupTrack.id)
    else if (payload.mashupTrack) targetIds.delete(payload.mashupTrack.id)
    const next = readMixtapeSampleClips(payload.after).filter((clip) => hasSource(clip, targetIds))
    if (!Array.isArray(payload.after) || next.length !== payload.after.length)
      throw new Error('MIXTAPE_SAMPLE_CLIPS_INVALID')
    if (payload.transition) {
      const { layout, automation } = payload.transition
      const observed = new Map(layout.map((item) => [item.id, item]))
      if (layout.length !== trackIds.size || observed.size !== trackIds.size)
        throw new Error('MIXTAPE_TRANSITION_CHANGED')
      const stored = db
        .prepare<{ id: string; info_json: string }>(
          'SELECT id, info_json FROM mixtape_items WHERE playlist_uuid=?'
        )
        .all(playlistId)
      for (const item of stored) {
        const expected = observed.get(item.id)
        const data = parseProjectInfoJson(item.info_json)
        if (
          !expected ||
          !Number.isFinite(expected.startSec) ||
          (expected.implicitStart
            ? data.startSec !== undefined
            : typeof data.startSec !== 'number' ||
              Math.abs(data.startSec - expected.startSec) > 0.00011) ||
          JSON.stringify(readPositionLockIds(data.positionLockIds)) !==
            JSON.stringify(expected.locks)
        )
          throw new Error('MIXTAPE_TRANSITION_CHANGED')
      }
      if (automation.length) saveTransitionMove({ playlistId, changes: automation })
    }
    if (payload.timeMarkers) {
      const markers = info.studioMarkers ?? []
      if (
        !payload.transition ||
        !Array.isArray(payload.timeMarkers) ||
        !Array.isArray(markers) ||
        !markers.every(isStudioMarker)
      )
        throw Error('MIXTAPE_MARKER_INVALID')
      let updated = markers
      for (const edit of payload.timeMarkers) {
        if (
          !edit.before ||
          !edit.after ||
          edit.before.name !== edit.after.name ||
          edit.before.color !== edit.after.color
        )
          throw Error('MIXTAPE_MARKER_INVALID')
        updated = editStudioMarkers(updated, edit)
      }
      info.studioMarkers = updated
    }
    if (payload.timeCuts) {
      const edits = payload.timeCuts
      if (
        !payload.transition ||
        !Array.isArray(edits) ||
        !edits.length ||
        new Set(edits.map((edit) => edit.id)).size !== edits.length ||
        edits.some((edit) => edit.kind !== 'cut' || !trackIds.has(edit.id))
      )
        throw Error('MIXTAPE_EDIT_CHANGED')
      for (const edit of edits) applyMixtapeStudioEdit(playlistId, edit)
    }
    if (payload.mixOut) {
      const cut = payload.mixOut
      if (
        !payload.transition ||
        !trackIds.has(cut.id) ||
        (cut.after !== null && !(Number.isFinite(cut.after) && cut.after > 0))
      )
        throw Error('MIXTAPE_INVALID_MIX_OUT')
      const moves = new Map((payload.positions ?? []).map((p) => [p.id, p.after - p.before]))
      const locks = listPositionLocks(
        payload.transition.layout.map((r) => ({
          id: r.id,
          positionLockIds: r.locks
        }))
      )
      if (
        locks.some(
          ({ first, second }) =>
            Math.abs((moves.get(first) ?? 0) - (moves.get(second) ?? 0)) > SAME_SEC_EPSILON
        )
      )
        throw Error('MIXTAPE_TRANSITION_CHANGED')
      const item = db
        .prepare<{ info_json: string }>(
          'SELECT info_json FROM mixtape_items WHERE playlist_uuid=? AND id=?'
        )
        .get(playlistId, cut.id)
      const data = parseProjectInfoJson(item?.info_json)
      if ((data.mixOutSec ?? null) !== cut.before) throw Error('MIXTAPE_MIX_OUT_CHANGED')
      if (cut.after === null) delete data.mixOutSec
      else data.mixOutSec = cut.after
      db.prepare('UPDATE mixtape_items SET info_json=? WHERE playlist_uuid=? AND id=?').run(
        JSON.stringify(data),
        playlistId,
        cut.id
      )
    }
    if (payload.tempoPairs !== undefined) {
      const edit = payload.tempoPairs
      const previous = readFreeTempoPairs(info.freeTempoPairs)
      const target = readFreeTempoPairs(edit?.after)
      if (
        info.editor !== 'studio' ||
        !payload.order ||
        !payload.transition ||
        !edit ||
        !isDeepStrictEqual(previous, edit.before) ||
        !isDeepStrictEqual(target, edit.after)
      )
        throw Error('MIXTAPE_ORDER_CHANGED')
      const locked = new Set(
        payload.transition.layout.filter((t) => t.locks.length).map((t) => t.id)
      )
      const key = (pair: FreeTempoPair) => JSON.stringify([pair.outgoing, pair.incoming])
      const oldKeys = new Set(previous.map(key)),
        newKeys = new Set(target.map(key))
      if (newKeys.size !== target.length) throw Error('MIXTAPE_ORDER_CHANGED')
      for (const pair of [...previous, ...target]) {
        if (oldKeys.has(key(pair)) === newKeys.has(key(pair))) continue
        if ([pair.outgoing, pair.incoming].some((id) => !trackIds.has(id) || locked.has(id)))
          throw Error('MIXTAPE_ORDER_CHANGED')
      }
      if (target.length) info.freeTempoPairs = target
      else delete info.freeTempoPairs
    }
    if (payload.order || payload.orderClock) {
      if (!payload.transition) throw new Error('MIXTAPE_ORDER_CHANGED')
      const clock = payload.orderClock
      if (!clock) throw new Error('MIXTAPE_ORDER_CHANGED')
      const normalized = (value: MixtapeProjectBpmEnvelopeSnapshot) =>
        JSON.stringify([
          normalizeProjectBpmEnvelope(value.bpmEnvelope),
          normalizeDurationSec(value.bpmEnvelopeDurationSec),
          normalizePhaseOffsetSec(value.gridPhaseOffsetSec)
        ])
      if (normalized(getMixtapeProjectBpmEnvelope(playlistId)) !== normalized(clock.before))
        throw new Error('MIXTAPE_ORDER_CHANGED')
      if (normalized(clock.before) !== normalized(clock.after)) {
        const nextClock = clock.after
        if (nextClock.bpmEnvelope.length) {
          info.mixBpmEnvelope = normalizeProjectBpmEnvelope(nextClock.bpmEnvelope)
          info.mixBpmEnvelopeDurationSec = normalizeDurationSec(nextClock.bpmEnvelopeDurationSec)
          info.mixBpmEnvelopePhaseOffsetSec = normalizePhaseOffsetSec(nextClock.gridPhaseOffsetSec)
        } else {
          delete info.mixBpmEnvelope
          delete info.mixBpmEnvelopeDurationSec
          delete info.mixBpmEnvelopePhaseOffsetSec
        }
        info.mixBpmEnvelopeUpdatedAt = Date.now()
      }
      if (payload.order)
        writeMixtapeOrder(
          db,
          playlistId,
          payload.order,
          payload.positions ?? [],
          info.editor === 'studio'
            ? {
                sampleTracks: new Set(
                  [...current, ...next].flatMap((c) => (c.trackId ? [c.trackId] : []))
                )
              }
            : undefined
        )
    }
    if (payload.positions !== undefined) {
      if (!Array.isArray(payload.positions)) throw new Error('MIXTAPE_POSITIONS_INVALID')
      const select = db.prepare(
        'SELECT info_json FROM mixtape_items WHERE playlist_uuid = ? AND id = ?'
      )
      const write = db.prepare(
        'UPDATE mixtape_items SET info_json = ? WHERE playlist_uuid = ? AND id = ?'
      )
      for (const move of payload.positions) {
        if (
          !trackIds.has(move?.id) ||
          !Number.isFinite(move.before) ||
          !Number.isFinite(move.after)
        )
          throw new Error('MIXTAPE_POSITIONS_INVALID')
        const item = select.get(playlistId, move.id) as { info_json: string }
        const data = parseProjectInfoJson(item.info_json)
        if (
          move.beforeImplicit && payload.transition
            ? data.startSec !== undefined
            : typeof data.startSec !== 'number' || Math.abs(data.startSec - move.before) > 0.00011
        )
          throw new Error('MIXTAPE_POSITIONS_CHANGED')
        if (move.afterImplicit && payload.transition) delete data.startSec
        else data.startSec = move.after
        data.startSecUpdatedAt = Date.now()
        write.run(JSON.stringify(data), playlistId, move.id)
      }
    }
    if (payload.mashupTrack) {
      if (
        !payload.mixOut ||
        !payload.transition ||
        payload.mashupTrack.afterId !== payload.mixOut.id
      )
        throw Error('MIXTAPE_INVALID_MATCH')
      writeMashupTrack(db, playlistId, payload.mashupTrack)
    }
    if (next.length) info.sampleClips = next
    else delete info.sampleClips
    if (importedAssets.length) {
      const previous: unknown[] = Array.isArray(info.studioSampleAssets)
        ? info.studioSampleAssets
        : []
      // Keep the imported files available for undo, redo and the sample clipboard.
      info.studioSampleAssets = [...new Set([...previous, ...importedAssets])]
    }
    db.prepare(
      `UPDATE ${PROJECT_TABLE} SET info_json = ?, updated_at_ms = ? WHERE playlist_uuid = ?`
    ).run(JSON.stringify(info), Date.now(), row.playlist_uuid)
    return next
  })()
}
