import { isDeepStrictEqual } from 'node:util'
import {
  initialFxChoice,
  generatedFx,
  applyInitialFx,
  type InitialFxPatch
} from '../../shared/mixtapeStudioInitialFx'
import { saveTransitionMove } from '../mixtapeTransitionMoveDb'
import {
  eqMoveFields,
  validAutomation,
  type AutomationChange
} from '../../shared/mixtapeTransitionMove'
import fs from 'node:fs/promises'
import {
  isFreeTempoPair,
  readFreeTempoPairs,
  toggleFreeTempo,
  hasFreeTempo,
  type FreeTempoPair,
  arrangementLayoutKey,
  arrangementTempoKey,
  readStudioTempoPreset
} from '../../shared/mixtapeArrangement'
import { listPositionLocks, readPositionLockIds } from '../../shared/mixtapePositionLocks'
import {
  hasStudioSourceTailEdits,
  readStudioSourceWindow
} from '../../shared/mixtapeStudioSourceWindow'
import { readMixtapeSampleClips } from '../../shared/mixtapeSampleClips'
import {
  isStudioInitialEnvelopeField,
  readStudioInitialEnvelopeKeys,
  studioInitialEnvelopeKey,
  type StudioInitialAutomation
} from '../../shared/mixtapeStudioInitialAutomation'
import type { MixtapeEnvelopePoint } from '../../shared/mixtapeEnvelopeBend'
import type {
  MixtapeArrangementEntry,
  MixtapeArrangementRequest,
  MixtapeArrangementResult,
  MixtapeProjectBpmPoint
} from '../../shared/mixtapeArrangement'
import { getLibraryDb } from '../libraryDb'
import { listMixtapeItems } from '../mixtapeDb'
import { getMixtapeProjectBpmEnvelope } from '../mixtapeProjectTempoDb'
import { assertLibraryMergeMutationAllowed } from './libraryMerge/runtime'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

function readInitialFx(value: unknown): InitialFxPatch {
  if (!isRecord(value) || typeof value.incomingId !== 'string' || !value.incomingId)
    throw Error('MIXTAPE_ARRANGEMENT_INVALID')
  const read = (raw: unknown) => {
    if (raw === null) return null
    const fx = initialFxChoice(raw)
    if (!fx || !isDeepStrictEqual(raw, fx)) throw Error('MIXTAPE_ARRANGEMENT_INVALID')
    return fx
  }
  return { incomingId: value.incomingId, before: read(value.before), after: read(value.after) }
}

function readInitialAutomation(value: unknown, allowEmptyAfter = false): StudioInitialAutomation {
  if (!isRecord(value) || !Object.keys(value).length) throw Error('MIXTAPE_ARRANGEMENT_INVALID')
  const automation: StudioInitialAutomation = {}
  for (const [field, patch] of Object.entries(value)) {
    if (!isStudioInitialEnvelopeField(field) || !isRecord(patch))
      throw Error('MIXTAPE_ARRANGEMENT_INVALID')
    const validAfter =
      Array.isArray(patch.after) &&
      (patch.after.length > 0 ? validAutomation(field, patch.after) : allowEmptyAfter)
    const afterKey = patch.afterKey
    if (
      !Array.isArray(patch.before) ||
      (patch.before.length > 0 && !validAutomation(field, patch.before)) ||
      !validAfter ||
      (afterKey !== undefined && afterKey !== null && typeof afterKey !== 'string')
    )
      throw Error('MIXTAPE_ARRANGEMENT_INVALID')
    automation[field] = {
      before: patch.before as MixtapeEnvelopePoint[],
      after: patch.after as MixtapeEnvelopePoint[],
      ...(afterKey !== undefined ? { afterKey } : {})
    }
  }
  return automation
}

const parseRequest = (
  value: unknown,
  kind: 'arrangement' | 'tempoEdit'
): MixtapeArrangementRequest => {
  if (
    !isRecord(value) ||
    typeof value.playlistId !== 'string' ||
    !value.playlistId.trim() ||
    !Array.isArray(value.entries) ||
    (kind === 'arrangement' && value.entries.length < 2) ||
    !Array.isArray(value.bpmEnvelope) ||
    value.bpmEnvelope.length < 2
  ) {
    throw new Error('MIXTAPE_ARRANGEMENT_INVALID')
  }
  const entries = value.entries.map((entry): MixtapeArrangementEntry => {
    if (
      !isRecord(entry) ||
      typeof entry.itemId !== 'string' ||
      !entry.itemId ||
      typeof entry.startSec !== 'number' ||
      !Number.isFinite(entry.startSec) ||
      entry.startSec < 0
    ) {
      throw new Error('MIXTAPE_ARRANGEMENT_INVALID')
    }
    const clearingWindow = kind === 'arrangement' && entry.studioSourceWindow === null
    const studioSourceWindow = clearingWindow
      ? null
      : readStudioSourceWindow(entry.studioSourceWindow)
    const expectedStartSec = entry.expectedStartSec
    const validPlacementStart =
      expectedStartSec === null ||
      (typeof expectedStartSec === 'number' &&
        Number.isFinite(expectedStartSec) &&
        expectedStartSec >= 0)
    if (entry.studioSourceWindow !== undefined && !clearingWindow && !studioSourceWindow)
      throw Error('MIXTAPE_ARRANGEMENT_INVALID')
    const initialFx = entry.initialFx === undefined ? undefined : readInitialFx(entry.initialFx)
    const hasAutomation = entry.initialAutomation !== undefined || !!initialFx
    if (
      kind === 'tempoEdit' &&
      (((studioSourceWindow || hasAutomation) && !validPlacementStart) ||
        (hasAutomation && !studioSourceWindow && expectedStartSec !== entry.startSec))
    )
      throw Error('MIXTAPE_ARRANGEMENT_INVALID')
    const initialAutomation =
      entry.initialAutomation === undefined
        ? undefined
        : readInitialAutomation(entry.initialAutomation, kind === 'arrangement')
    return {
      itemId: entry.itemId,
      startSec: Number(entry.startSec.toFixed(4)),
      ...(studioSourceWindow !== undefined && { studioSourceWindow }),
      ...(initialAutomation && { initialAutomation }),
      ...(initialFx && { initialFx }),
      ...(kind === 'tempoEdit' &&
        (studioSourceWindow || hasAutomation) && {
          expectedStartSec:
            typeof expectedStartSec === 'number' ? Number(expectedStartSec.toFixed(4)) : null
        })
    }
  })
  const placements = new Map(entries.map((entry) => [entry.itemId, entry]))
  for (const { itemId, initialFx } of entries) {
    if (!initialFx) continue
    const next = placements.get(initialFx.incomingId)
    if (
      !next ||
      next.itemId === itemId ||
      (kind === 'tempoEdit' &&
        (initialFx.before !== null ||
          !initialFx.after ||
          next.expectedStartSec !== null ||
          !next.studioSourceWindow))
    )
      throw Error('MIXTAPE_ARRANGEMENT_INVALID')
  }
  if (placements.size !== entries.length) throw new Error('MIXTAPE_ARRANGEMENT_INVALID')
  if (
    kind === 'tempoEdit' &&
    entries.some((entry) => entry.initialAutomation || entry.initialFx) &&
    !entries.some((entry) => entry.studioSourceWindow && entry.expectedStartSec === null)
  )
    throw new Error('MIXTAPE_ARRANGEMENT_INVALID')
  const bpmEnvelope = value.bpmEnvelope.map((point): MixtapeProjectBpmPoint => {
    if (
      !isRecord(point) ||
      typeof point.sec !== 'number' ||
      !Number.isFinite(point.sec) ||
      point.sec < 0 ||
      typeof point.bpm !== 'number' ||
      !Number.isFinite(point.bpm) ||
      point.bpm <= 0 ||
      (kind === 'arrangement' && (point.bpm <= 1 || point.bpm > 999))
    ) {
      throw new Error('MIXTAPE_ARRANGEMENT_INVALID')
    }
    return {
      sec: Number(point.sec.toFixed(4)),
      bpm: Number(point.bpm.toFixed(4)),
      source: point.source === 'auto' || point.source === 'manual' ? point.source : undefined
    }
  })
  if (
    bpmEnvelope[0].sec !== 0 ||
    bpmEnvelope.some((point, i) => i > 0 && point.sec < bpmEnvelope[i - 1].sec) ||
    typeof value.bpmEnvelopeDurationSec !== 'number' ||
    !Number.isFinite(value.bpmEnvelopeDurationSec) ||
    value.bpmEnvelopeDurationSec <= 0 ||
    typeof value.gridPhaseOffsetSec !== 'number' ||
    !Number.isFinite(value.gridPhaseOffsetSec) ||
    value.gridPhaseOffsetSec < 0
  ) {
    throw new Error('MIXTAPE_ARRANGEMENT_INVALID')
  }
  const studioTempo = value.studioTempo === null ? null : readStudioTempoPreset(value.studioTempo)
  if (value.studioTempo !== undefined && studioTempo === undefined)
    throw Error('MIXTAPE_ARRANGEMENT_INVALID')
  return {
    playlistId: value.playlistId.trim(),
    entries,
    ...(typeof value.expectedLayout === 'string' ? { expectedLayout: value.expectedLayout } : {}),
    ...(typeof value.expectedTempo === 'string' ? { expectedTempo: value.expectedTempo } : {}),
    ...((kind === 'arrangement' || entries.length === 0) &&
    value.restoreGeneratedTempo === true &&
    typeof value.expectedTempo === 'string'
      ? { restoreGeneratedTempo: true }
      : {}),
    bpmEnvelope,
    bpmEnvelopeDurationSec: Number(value.bpmEnvelopeDurationSec.toFixed(4)),
    gridPhaseOffsetSec: Number(value.gridPhaseOffsetSec.toFixed(4)),
    ...(studioTempo !== undefined ? { studioTempo } : {})
  }
}

export const applyMixtapeArrangement = async (
  payload: unknown
): Promise<MixtapeArrangementResult> => {
  assertLibraryMergeMutationAllowed()
  const request = parseRequest(payload, 'arrangement')
  const items = listMixtapeItems(request.playlistId)
  const ids = new Set(items.map((item) => item.id))
  if (
    items.length !== request.entries.length ||
    request.entries.some((entry) => !ids.has(entry.itemId))
  ) {
    throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
  }
  const originalTempo = arrangementTempoKey(getMixtapeProjectBpmEnvelope(request.playlistId))
  // 写操作核对真实音频；不能用列表视图快照代替磁盘检查。
  await Promise.all(
    items.map(async (item) => {
      try {
        if (!(await fs.stat(item.filePath)).isFile()) throw new Error('not a file')
      } catch {
        throw new Error('MIXTAPE_ARRANGEMENT_MISSING_FILE')
      }
    })
  )
  assertLibraryMergeMutationAllowed()
  const db = getLibraryDb()
  if (!db) throw new Error('MIXTAPE_ARRANGEMENT_DATABASE')
  return db.transaction(() => {
    const current = listMixtapeItems(request.playlistId)
    if (
      JSON.stringify(
        current.map((item) => [item.id, item.filePath, item.mixOrder, item.infoJson])
      ) !==
      JSON.stringify(items.map((item) => [item.id, item.filePath, item.mixOrder, item.infoJson]))
    ) {
      throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
    }
    const tempo = getMixtapeProjectBpmEnvelope(request.playlistId)
    const liveTempo = arrangementTempoKey(tempo)
    const layout = current.map((item) => {
      const info: unknown = JSON.parse(item.infoJson || '{}')
      if (!isRecord(info)) throw new Error('MIXTAPE_ARRANGEMENT_DATABASE')
      return {
        id: item.id,
        mixOrder: item.mixOrder,
        startSec: Number(info.startSec) || 0,
        positionLockIds: readPositionLockIds(info.positionLockIds)
      }
    })
    if (
      originalTempo !== liveTempo ||
      (request.expectedTempo !== undefined && request.expectedTempo !== liveTempo) ||
      (request.expectedLayout !== undefined &&
        request.expectedLayout !== arrangementLayoutKey(layout))
    )
      throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
    const positions = new Map(request.entries.map((e) => [e.itemId, e.startSec]))
    const moved = new Set(
      layout.filter((t) => Math.abs(positions.get(t.id)! - t.startSec) > 0.00011).map((t) => t.id)
    )
    const lockedIds = new Set<string>()
    for (const { first, second } of listPositionLocks(layout)) {
      lockedIds.add(first)
      lockedIds.add(second)
      if (
        moved.has(first) ||
        moved.has(second) ||
        (tempo.bpmEnvelope.length && liveTempo !== arrangementTempoKey(request))
      )
        throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
    }
    if (
      request.entries.some(
        (entry) =>
          (lockedIds.has(entry.itemId) &&
            (entry.studioSourceWindow !== undefined ||
              entry.initialAutomation ||
              entry.initialFx)) ||
          (entry.initialFx && lockedIds.has(entry.initialFx.incomingId))
      )
    )
      throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
    return writeArrangement(db, request, 'arrangement')
  })()
}

function writeArrangement(
  db: NonNullable<ReturnType<typeof getLibraryDb>>,
  request: MixtapeArrangementRequest,
  kind: 'arrangement' | 'tempoEdit' = 'tempoEdit',
  pairEdit?: FreeTempoPair & { free: boolean }
): MixtapeArrangementResult {
  getMixtapeProjectBpmEnvelope(request.playlistId) // 确保工程行存在，仍在同一事务中。
  const project = db
    .prepare('SELECT info_json FROM mixtape_projects WHERE playlist_uuid = ?')
    .get(request.playlistId) as { info_json: string | null } | undefined
  if (!project) throw new Error('MIXTAPE_ARRANGEMENT_DATABASE')
  const projectInfo: unknown = project.info_json ? JSON.parse(project.info_json) : {}
  if (!isRecord(projectInfo)) throw new Error('MIXTAPE_ARRANGEMENT_DATABASE')
  Object.assign(projectInfo, {
    mixBpmEnvelope: request.restoreGeneratedTempo ? [] : request.bpmEnvelope,
    mixBpmEnvelopeDurationSec: request.restoreGeneratedTempo ? 0 : request.bpmEnvelopeDurationSec,
    mixBpmEnvelopePhaseOffsetSec: request.restoreGeneratedTempo ? 0 : request.gridPhaseOffsetSec,
    mixBpmEnvelopeUpdatedAt: Date.now()
  })
  if (pairEdit) {
    if (projectInfo.editor !== 'studio') throw Error('MIXTAPE_ARRANGEMENT_INVALID')
    const pairs = readFreeTempoPairs(projectInfo.freeTempoPairs)
    if (hasFreeTempo(pairs, pairEdit) === pairEdit.free) throw Error('MIXTAPE_ARRANGEMENT_CHANGED')
    projectInfo.freeTempoPairs = toggleFreeTempo(pairs, pairEdit)
  }
  if (request.studioTempo !== undefined) {
    if (projectInfo.editor !== 'studio') throw Error('MIXTAPE_ARRANGEMENT_INVALID')
    if (request.studioTempo) projectInfo.studioTempo = request.studioTempo
    else delete projectInfo.studioTempo
  }
  const update = db.prepare(
    'UPDATE mixtape_items SET info_json = ? WHERE id = ? AND playlist_uuid = ?'
  )
  const readItem = db.prepare(
    'SELECT info_json FROM mixtape_items WHERE id = ? AND playlist_uuid = ?'
  )
  const sampleSources =
    kind === 'tempoEdit' &&
    request.entries.some((entry) => entry.studioSourceWindow && entry.expectedStartSec !== null)
      ? new Set(readMixtapeSampleClips(projectInfo.sampleClips).map((clip) => clip.trackId))
      : null
  for (const entry of request.entries) {
    const item = readItem.get(entry.itemId, request.playlistId) as
      { info_json: string | null } | undefined
    if (!item) throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
    const info: unknown = item.info_json ? JSON.parse(item.info_json) : {}
    if (!isRecord(info)) throw new Error('MIXTAPE_ARRANGEMENT_DATABASE')
    if (entry.studioSourceWindow !== undefined || entry.initialAutomation || entry.initialFx) {
      if (projectInfo.editor !== 'studio') {
        throw new Error(
          kind === 'arrangement' ? 'MIXTAPE_ARRANGEMENT_INVALID' : 'MIXTAPE_ARRANGEMENT_CHANGED'
        )
      }
      if (kind === 'tempoEdit') {
        const startSec =
          typeof info.startSec === 'number' && Number.isFinite(info.startSec)
            ? Number(info.startSec.toFixed(4))
            : null
        if (startSec !== entry.expectedStartSec) throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
        if (entry.studioSourceWindow) {
          const existingWindow = readStudioSourceWindow(info.studioSourceWindow)
          if (
            startSec !== null &&
            (!existingWindow ||
              existingWindow.endSec !== undefined ||
              sampleSources?.has(entry.itemId) ||
              hasStudioSourceTailEdits(info))
          )
            throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
          info.studioSourceWindow = entry.studioSourceWindow
        }
        if (entry.initialAutomation) {
          if (hasStudioSourceTailEdits(info)) throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
          const keys = readStudioInitialEnvelopeKeys(info.studioInitialEnvelopeKeys)
          for (const [field, { before, after }] of Object.entries(entry.initialAutomation)) {
            if (
              !isStudioInitialEnvelopeField(field) ||
              studioInitialEnvelopeKey(info[field]) !== studioInitialEnvelopeKey(before)
            )
              throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
            info[field] = after
            keys[field] = studioInitialEnvelopeKey(after)
            info[field + 'UpdatedAt'] = Date.now()
          }
          info.studioInitialEnvelopeKeys = keys
        }
      } else {
        if (entry.studioSourceWindow === null) delete info.studioSourceWindow
        else if (entry.studioSourceWindow) info.studioSourceWindow = entry.studioSourceWindow
        if (entry.initialAutomation) {
          const keys = readStudioInitialEnvelopeKeys(info.studioInitialEnvelopeKeys)
          for (const [field, patch] of Object.entries(entry.initialAutomation)) {
            if (
              !isStudioInitialEnvelopeField(field) ||
              !patch ||
              studioInitialEnvelopeKey(info[field]) !== studioInitialEnvelopeKey(patch.before)
            )
              throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
            if (patch.after.length > 0) info[field] = patch.after
            else delete info[field]
            if (patch.afterKey === null) delete keys[field]
            else if (typeof patch.afterKey === 'string') keys[field] = patch.afterKey
            else if (patch.after.length > 0) keys[field] = studioInitialEnvelopeKey(patch.after)
            else delete keys[field]
            info[field + 'UpdatedAt'] = Date.now()
          }
          if (Object.keys(keys).length > 0) info.studioInitialEnvelopeKeys = keys
          else delete info.studioInitialEnvelopeKeys
        }
      }
      if (entry.initialFx) {
        const { incomingId, before } = entry.initialFx
        if (
          readPositionLockIds(info.positionLockIds).length ||
          !isDeepStrictEqual(generatedFx(info, incomingId), before)
        )
          throw Error('MIXTAPE_ARRANGEMENT_CHANGED')
        applyInitialFx(info, entry.initialFx)
      }
    }
    info.startSec = entry.startSec
    info.startSecUpdatedAt = Date.now()
    if (update.run(JSON.stringify(info), entry.itemId, request.playlistId).changes !== 1) {
      throw new Error('MIXTAPE_ARRANGEMENT_DATABASE')
    }
  }
  if (
    db
      .prepare(
        'UPDATE mixtape_projects SET info_json = ?, updated_at_ms = ? WHERE playlist_uuid = ?'
      )
      .run(JSON.stringify(projectInfo), Date.now(), request.playlistId).changes !== 1
  ) {
    throw new Error('MIXTAPE_ARRANGEMENT_DATABASE')
  }
  const { entries, bpmEnvelope, bpmEnvelopeDurationSec, gridPhaseOffsetSec } = request
  const snapshot = {
    entries,
    bpmEnvelope,
    bpmEnvelopeDurationSec,
    gridPhaseOffsetSec,
    ...(request.studioTempo !== undefined ? { studioTempo: request.studioTempo } : {})
  }
  return { updated: request.entries.length, snapshot }
}

function tempoAutomation(value: unknown): AutomationChange[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 8) throw Error('MIXTAPE_ARRANGEMENT_INVALID')
  return value.map((raw) => {
    if (!isRecord(raw) || typeof raw.id !== 'string') throw Error('MIXTAPE_ARRANGEMENT_INVALID')
    const field = (['volumeEnvelope', ...eqMoveFields] as const).find((f) => f === raw.field)
    if (!field) throw Error('MIXTAPE_ARRANGEMENT_INVALID')
    function points(list: unknown) {
      if (Array.isArray(list) && !list.length) return []
      if (!validAutomation(field!, list)) throw Error('MIXTAPE_ARRANGEMENT_INVALID')
      return list
    }
    return { id: raw.id, field, before: points(raw.before), after: points(raw.after) }
  })
}
export function saveMixtapeTempoEdit(payload: unknown) {
  assertLibraryMergeMutationAllowed()
  const request = parseRequest(payload, 'tempoEdit')
  const edit = isRecord(payload) ? payload.tempoPairEdit : undefined
  const pairEdit =
    isFreeTempoPair(edit) && 'free' in edit && typeof edit.free === 'boolean'
      ? { outgoing: edit.outgoing, incoming: edit.incoming, free: edit.free }
      : undefined
  if (edit !== undefined && !pairEdit) throw Error('MIXTAPE_ARRANGEMENT_INVALID')
  const changes = tempoAutomation(isRecord(payload) ? payload.handoffAutomation : undefined)
  if (
    (changes.length || pairEdit) &&
    (request.entries.length || !request.expectedLayout || !request.expectedTempo)
  )
    throw Error('MIXTAPE_ARRANGEMENT_INVALID')
  const db = getLibraryDb()
  if (!db) throw new Error('MIXTAPE_ARRANGEMENT_DATABASE')
  return db.transaction(() => {
    if (
      request.expectedTempo !== undefined &&
      request.expectedTempo !==
        arrangementTempoKey(getMixtapeProjectBpmEnvelope(request.playlistId))
    ) {
      throw Error('MIXTAPE_ARRANGEMENT_CHANGED')
    }
    if (
      request.expectedLayout !== undefined &&
      request.expectedLayout !==
        arrangementLayoutKey(
          listMixtapeItems(request.playlistId).map((item) => {
            const info: unknown = JSON.parse(item.infoJson || '{}')
            return {
              id: item.id,
              mixOrder: item.mixOrder,
              startSec: isRecord(info) ? Number(info.startSec) : 0,
              positionLockIds: isRecord(info) ? readPositionLockIds(info.positionLockIds) : []
            }
          })
        )
    )
      throw Error('MIXTAPE_ARRANGEMENT_CHANGED')
    if (pairEdit) {
      const exists = db.prepare('SELECT 1 FROM mixtape_items WHERE id = ? AND playlist_uuid = ?')
      if (
        !exists.get(pairEdit.outgoing, request.playlistId) ||
        !exists.get(pairEdit.incoming, request.playlistId)
      )
        throw Error('MIXTAPE_ARRANGEMENT_CHANGED')
    }
    if (changes.length) saveTransitionMove({ playlistId: request.playlistId, changes })
    return writeArrangement(db, request, 'tempoEdit', pairEdit)
  })()
}
