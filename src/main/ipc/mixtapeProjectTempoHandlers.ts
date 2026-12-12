import { notifyMixtapeProjectRows } from './mixtapeProjectRows'
import type { MixtapeProjectBpmPoint } from '../../shared/mixtapeArrangement'
import { setMixtapeTrackPitch } from '../mixtapeDbInfoJson'
import { ipcMain } from 'electron'
import {
  getMixtapeProjectBpmEnvelope,
  upsertMixtapeProjectBpmEnvelope
} from '../mixtapeProjectTempoDb'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import { applyMixtapeArrangement, saveMixtapeTempoEdit } from '../services/mixtapeArrangement'

export function registerMixtapeProjectTempoHandlers() {
  ipcMain.handle('mixtape:project:save-tempo-edit', (_e, payload: { playlistId: string }) => {
    const result = saveMixtapeTempoEdit(payload)
    if (result.updated) notifyMixtapeProjectRows(payload.playlistId, _e.sender)
    return result
  })
  ipcMain.handle(
    'mixtape:project:set-track-pitch',
    (_e, input: Parameters<typeof setMixtapeTrackPitch>[0]) => {
      assertLibraryMergeMutationAllowed()
      const saved = setMixtapeTrackPitch(input)
      if (saved) notifyMixtapeProjectRows(input.playlistId, _e.sender)
      return saved
    }
  )
  ipcMain.handle(
    'mixtape:project:apply-arrangement',
    async (_e, payload: { playlistId: string }) => {
      const result = await applyMixtapeArrangement(payload)
      if (result.updated) notifyMixtapeProjectRows(payload.playlistId, _e.sender)
      return result
    }
  )
  ipcMain.handle(
    'mixtape:project:get-bpm-envelope',
    async (_e, payload?: { playlistId?: string }) => {
      const playlistId = typeof payload?.playlistId === 'string' ? payload.playlistId : ''
      return getMixtapeProjectBpmEnvelope(playlistId)
    }
  )

  ipcMain.handle(
    'mixtape:project:set-bpm-envelope',
    async (
      _e,
      payload?: {
        playlistId?: string
        bpmEnvelope?: MixtapeProjectBpmPoint[]
        bpmEnvelopeDurationSec?: number
        gridPhaseOffsetSec?: number
      }
    ) => {
      assertLibraryMergeMutationAllowed()
      const playlistId = typeof payload?.playlistId === 'string' ? payload.playlistId : ''
      return upsertMixtapeProjectBpmEnvelope(playlistId, {
        bpmEnvelope: Array.isArray(payload?.bpmEnvelope) ? payload.bpmEnvelope : [],
        bpmEnvelopeDurationSec: Number(payload?.bpmEnvelopeDurationSec),
        gridPhaseOffsetSec: Number(payload?.gridPhaseOffsetSec)
      })
    }
  )
}
