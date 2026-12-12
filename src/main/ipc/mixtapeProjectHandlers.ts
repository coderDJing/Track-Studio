import { registerMixtapeVst } from './mixtapeVst'
import { ipcMain } from 'electron'
import type { StudioMarkerEdit } from '../../shared/mixtapeStudioMarkers'
import { getMixtapeProjectMixMode } from '../mixtapeDb'
import {
  accessMixtapeStudioSampleMutes,
  accessStudioMarkers,
  accessMixtapeStudioMaster,
  isMixtapeStudioProject,
  upsertMixtapeProjectLaneCount
} from '../mixtapeProjectTempoDb'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import type { MixtapeStudioMaster } from '../../shared/mixtapeStudioMaster'
import { measureStudioProjectLoudness } from '../services/mixtapeStudioLoudness'
import { measureCachedAudioLoudness } from '../services/audioLoudnessCache'
import { applyStudioSourceGridUpdates } from '../services/mixtapeStudioSourceGrid'
import {
  setStudioTransitionEffects,
  setStudioKeyChange,
  setStudioTrackBlocks,
  setStudioPhrases
} from '../mixtapeStudioTransitionFxDb'

export function registerMixtapeProjectHandlers() {
  registerMixtapeVst()
  ipcMain.handle(
    'mixtape:studio-markers',
    (_event, request: { playlistId: string; edit?: StudioMarkerEdit }) => {
      if (request.edit) assertLibraryMergeMutationAllowed()
      return accessStudioMarkers(request.playlistId, request.edit)
    }
  )
  ipcMain.handle(
    'mixtape:studio-phrases',
    (_event, request: Parameters<typeof setStudioPhrases>[0]) => {
      assertLibraryMergeMutationAllowed()
      return setStudioPhrases(request)
    }
  )
  ipcMain.handle(
    'mixtape:studio-track-blocks',
    (_event, request: Parameters<typeof setStudioTrackBlocks>[0]) => {
      assertLibraryMergeMutationAllowed()
      return setStudioTrackBlocks(request)
    }
  )
  ipcMain.handle(
    'mixtape:studio-key-change',
    (_event, request: Parameters<typeof setStudioKeyChange>[0]) => {
      assertLibraryMergeMutationAllowed()
      return setStudioKeyChange(request)
    }
  )
  ipcMain.handle(
    'mixtape:studio-transition-fx',
    (_event, request: Parameters<typeof setStudioTransitionEffects>[0]) => {
      assertLibraryMergeMutationAllowed()
      return setStudioTransitionEffects(request)
    }
  )
  ipcMain.handle(
    'mixtape:studio-apply-source-grids',
    async (_event, request?: { playlistId?: string; changes?: unknown[] }) => {
      assertLibraryMergeMutationAllowed()
      if (typeof request?.playlistId !== 'string' || !Array.isArray(request.changes)) return false
      const changes = request.changes.flatMap((value) =>
        value &&
        typeof value === 'object' &&
        'itemId' in value &&
        typeof value.itemId === 'string' &&
        'revision' in value &&
        typeof value.revision === 'string'
          ? [{ itemId: value.itemId, revision: value.revision }]
          : []
      )
      if (!changes.length || changes.length !== request.changes.length) return false
      return applyStudioSourceGridUpdates(request.playlistId, changes)
    }
  )
  ipcMain.handle(
    'mixtape:studio-master',
    (_event, request: { playlistId?: string; change?: Partial<MixtapeStudioMaster> }) => {
      if (request?.change) assertLibraryMergeMutationAllowed()
      return accessMixtapeStudioMaster(
        typeof request?.playlistId === 'string' ? request.playlistId : '',
        request?.change
      )
    }
  )
  ipcMain.handle(
    'mixtape:studio-loudness',
    (_event, request: { playlistId?: string; filePaths?: string[] }) =>
      measureStudioProjectLoudness(
        typeof request?.playlistId === 'string' ? request.playlistId : '',
        Array.isArray(request?.filePaths) ? request.filePaths : []
      )
  )
  ipcMain.handle('mixtape:measure-loudness', async (_event, request: { filePaths?: string[] }) => {
    const filePaths = [
      ...new Set(
        (Array.isArray(request?.filePaths) ? request.filePaths : []).filter(
          (value): value is string => typeof value === 'string' && value.trim().length > 0
        )
      )
    ]
    return Promise.all(
      filePaths.map(async (filePath) => {
        try {
          const measured = await measureCachedAudioLoudness(filePath)
          if (!measured) return { filePath, analysis: null }
          return {
            filePath,
            analysis: {
              durationSec:
                typeof measured.durationSec === 'number' && measured.durationSec > 0
                  ? measured.durationSec
                  : 0,
              integratedDb: measured.integratedLufs,
              peakDb: measured.peakDb
            }
          }
        } catch {
          return { filePath, analysis: null }
        }
      })
    )
  })
  ipcMain.handle(
    'mixtape:studio-sample-mutes',
    (_event, request: { playlistId?: string; change?: { lane: number; muted: boolean } }) => {
      if (request?.change) assertLibraryMergeMutationAllowed()
      return accessMixtapeStudioSampleMutes(
        typeof request?.playlistId === 'string' ? request.playlistId : '',
        request?.change
      )
    }
  )
  ipcMain.handle('mixtape:project:get-mix-mode', async (_e, payload?: { playlistId?: string }) => {
    const playlistId = typeof payload?.playlistId === 'string' ? payload.playlistId : ''
    return {
      mixMode: getMixtapeProjectMixMode(playlistId)
    }
  })

  ipcMain.handle('mixtape:project:set-lane-count', (_e, payload?: { playlistId?: string }) => {
    const playlistId = typeof payload?.playlistId === 'string' ? payload.playlistId : ''
    if (!isMixtapeStudioProject(playlistId)) return { updated: 0 }
    return upsertMixtapeProjectLaneCount(playlistId, 2)
  })
}
