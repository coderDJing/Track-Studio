import { isDeepStrictEqual } from 'node:util'
import { orderMixState, applyOrderMixState } from '../shared/mixtapeOrderMix'
import {
  hasStudioSourceTailEdits,
  readStudioSourceWindow
} from '../shared/mixtapeStudioSourceWindow'
import { isStudioInitialEnvelopeField } from '../shared/mixtapeStudioInitialAutomation'
import { initialFxChoice } from '../shared/mixtapeStudioInitialFx'
import { validAutomation } from '../shared/mixtapeTransitionMove'
import { isTrackPitch } from '../shared/mixtapeTrackPitch'
import type { SqliteDatabase } from './libraryDb'
import type {
  ArrangementOrderChange,
  ArrangementPositionChange
} from '../shared/mixtapeSampleClips'
import { listPositionLocks, readPositionLockIds } from '../shared/mixtapePositionLocks'

export function writeMixtapeOrder(
  db: SqliteDatabase,
  playlistId: string,
  order: ArrangementOrderChange[],
  moves: ArrangementPositionChange[],
  studio?: { sampleTracks: ReadonlySet<string> }
) {
  const stored = db
    .prepare<{ id: string; mix_order: number; info_json: string }>(
      'SELECT id,mix_order,info_json FROM mixtape_items WHERE playlist_uuid=? ORDER BY mix_order,created_at_ms,id'
    )
    .all(playlistId)
  const byId = new Map(
    stored.map((row) => [
      row.id,
      { order: row.mix_order, info: JSON.parse(row.info_json || '{}') as Record<string, unknown> }
    ])
  )
  const fail = () => {
    throw new Error('MIXTAPE_ORDER_CHANGED')
  }
  if (
    !Array.isArray(order) ||
    order.length !== stored.length ||
    new Set(order.map((row) => row.id)).size !== stored.length
  )
    fail()
  const slots = new Set(stored.map((row) => row.mix_order))
  const delta = new Map(moves.map((move) => [move.id, move.after - move.before]))
  const after = new Map(order.map((row) => [row.id, row.after.order]))
  const links = listPositionLocks(
    stored.map((row) => ({
      id: row.id,
      positionLockIds: readPositionLockIds(byId.get(row.id)?.info.positionLockIds)
    }))
  )
  for (const { first, second } of links) {
    if (Math.abs((delta.get(first) ?? 0) - (delta.get(second) ?? 0)) > 0.00011) fail()
  }
  const write = db.prepare(
    'UPDATE mixtape_items SET mix_order=?,info_json=? WHERE playlist_uuid=? AND id=?'
  )
  if (new Set(after.values()).size !== stored.length) fail()
  for (const row of order) {
    const old = byId.get(row.id)
    if (
      !old ||
      row.before.order !== old.order ||
      (old.info.laneIndex ?? null) !== row.before.lane ||
      !slots.has(row.after.order) ||
      (row.after.lane !== null &&
        (!Number.isInteger(row.after.lane) || row.after.lane < 0 || row.after.lane > 3))
    )
      throw new Error('MIXTAPE_ORDER_CHANGED')
    if (row.before.pitch !== undefined || row.after.pitch !== undefined) {
      if (
        !isTrackPitch(row.before.pitch) ||
        !isTrackPitch(row.after.pitch) ||
        (old.info.pitchSemitones ?? 0) !== row.before.pitch
      )
        fail()
    }
    const mix = row.after.mix
    if (row.before.mix !== undefined || mix !== undefined) {
      const info = old.info
      const protectedIds = (id: string) =>
        !byId.has(id) ||
        !!readPositionLockIds(byId.get(id)?.info.positionLockIds).length ||
        !!studio?.sampleTracks.has(id)
      if (
        !studio ||
        !mix ||
        !row.before.mix ||
        protectedIds(row.id) ||
        hasStudioSourceTailEdits(info) ||
        [info.studioCuts, info.studioTrackBlocks, info.studioVst].some(
          (a) => Array.isArray(a) && a.length
        ) ||
        !isDeepStrictEqual(orderMixState(info), row.before.mix) ||
        (mix.window !== null &&
          !isDeepStrictEqual(readStudioSourceWindow(mix.window), mix.window)) ||
        (mix.fx !== null &&
          (!mix.fx ||
            mix.fx.incomingId === row.id ||
            protectedIds(mix.fx.incomingId) ||
            !mix.fx.value ||
            !isDeepStrictEqual(initialFxChoice(mix.fx.value), mix.fx.value))) ||
        !mix.curves ||
        typeof mix.curves !== 'object' ||
        Array.isArray(mix.curves) ||
        Object.entries(mix.curves).some(
          ([key, points]) =>
            !isStudioInitialEnvelopeField(key) ||
            !Array.isArray(points) ||
            !points.length ||
            !validAutomation(key, points)
        )
      )
        throw Error('MIXTAPE_ORDER_CHANGED')
      applyOrderMixState(info, mix, Date.now())
    }
    const pitchChanged = row.before.pitch !== row.after.pitch
    if (
      row.before.order === row.after.order &&
      row.before.lane === row.after.lane &&
      !pitchChanged &&
      !mix
    )
      continue
    if (pitchChanged) old.info.pitchSemitones = row.after.pitch
    if (row.after.lane === null) delete old.info.laneIndex
    else old.info.laneIndex = row.after.lane
    write.run(row.after.order, JSON.stringify(old.info), playlistId, row.id)
  }
}
