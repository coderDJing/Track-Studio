import fs from 'node:fs/promises'
import { statSync } from 'node:fs'
import type { SongCacheWriteOptions } from '../../libraryCacheDb/songCacheWriteTypes'
import path from 'node:path'
import type { EventEmitter } from 'node:events'
import { findSongListRoot } from '../cacheMaintenance'
import * as LibraryCacheDb from '../../libraryCacheDb'
import { stripBeatThisDebugInfo } from '../../libraryCacheDb/pathResolvers'
import { buildLiteSongInfo } from '../songInfoLite'
import type { SongStructureAnalysis } from '../../../shared/songStructure'
import {
  isProjectedStructure,
  isStructureAttempt,
  sameStructureInput
} from '../../../shared/songStructureEngine/resultValidation'
import type { StructureAttempt } from '../../../shared/songStructureEngine/projection'
import { structureSourceParameters } from './structureInputs'
import { structureIdentity } from '../../../shared/songStructureEngine/projection'
import type { ISongInfo } from '../../../types/globals'
import { loadSharedSongGridDefinition } from '../sharedSongGrid'
import { normalizePath, type DoneEntry } from './types'
import {
  normalizeSongBeatGridMapV2,
  type SongBeatGridMapV2
} from '../../../shared/songBeatGridMapV2'
import { CURRENT_BEAT_GRID_ALGORITHM_VERSION } from '../beatGridAlgorithmVersion'

type EnsureStructureSongCacheEntry = (
  listRoot: string,
  filePath: string,
  payload: {
    structureAttempt?: StructureAttempt | null
    songStructure?: SongStructureAnalysis | null
  },
  stat?: { size: number; mtimeMs: number },
  options?: {
    shouldPersist?: () => boolean
    transaction?: SongCacheWriteOptions
    validateBeforeWrite?: () => boolean | Promise<boolean>
  }
) => Promise<void>

type CreateStructurePersistenceParams = {
  doneByPath: Map<string, DoneEntry>
  events: EventEmitter
  ensureSongCacheEntry: EnsureStructureSongCacheEntry
  cleanupMissingPersistTarget: (normalizedPath: string, filePath: string) => Promise<void>
  isMissingFileError: (error: unknown) => boolean
}

export const createPersistSongStructure = (params: CreateStructurePersistenceParams) => {
  return async (
    filePath: string,
    songStructure: SongStructureAnalysis | null | undefined,
    options: {
      shouldPersist?: () => boolean
      beatGridMap?: SongBeatGridMapV2
      attempt?: StructureAttempt
    } = {}
  ) => {
    const structure = isProjectedStructure(songStructure) ? songStructure : undefined
    const attempt = isStructureAttempt(options.attempt) ? options.attempt : undefined
    const input = structure?.input ?? attempt?.input
    if (!input || Boolean(structure) === Boolean(attempt)) return
    const shouldPersist = () => options.shouldPersist?.() !== false
    if (!shouldPersist()) return
    const normalizedPath = normalizePath(filePath)
    const resultGrid = normalizeSongBeatGridMapV2(options.beatGridMap, { allowSingleClip: true })
    async function current(useWorkerGrid: boolean) {
      const currentGrid = await loadSharedSongGridDefinition(filePath)
      const map = currentGrid?.beatGridMap ?? (useWorkerGrid ? resultGrid : null)
      if (!map || !input || map.signature !== input.beatGridSignature) return false
      const stat = await fs.stat(filePath)
      if (stat.size !== input.fileSize || stat.mtimeMs !== input.fileMtimeMs) return false
      const source = await structureSourceParameters(filePath, stat, map.clips.length > 1)
      return (
        sameStructureInput(
          input,
          structureIdentity(stat, map, source.timeBasisOffsetMs, source.trackBpm)
        ) &&
        (currentGrid?.timeBasisOffsetMs === undefined ||
          currentGrid.timeBasisOffsetMs === source.timeBasisOffsetMs)
      )
    }
    const signature = JSON.stringify(structure ?? attempt)
    const confirmed = (info: Partial<ISongInfo> | undefined) =>
      JSON.stringify(structure ? info?.songStructure : info?.structureAttempt) === signature
    try {
      if (!(await current(true)) || !shouldPersist()) return
      const stat = { size: input.fileSize, mtimeMs: input.fileMtimeMs }
      const listRoot = await findSongListRoot(path.dirname(filePath))
      if (!shouldPersist()) return
      const payload = {
        ...(resultGrid
          ? {
              beatGridMap: resultGrid,
              beatGridAlgorithmVersion: CURRENT_BEAT_GRID_ALGORITHM_VERSION
            }
          : {}),
        ...(structure
          ? { songStructure: structure }
          : attempt?.status === 'omitted'
            ? { songStructure: null }
            : {}),
        structureAttempt: attempt ?? null
      }
      const decision: { reason?: string } = {}
      const transaction: SongCacheWriteOptions = {
        shouldPersist,
        result: decision,
        decide: ({ info: latest }) => {
          const disk = statSync(filePath)
          if (disk.size !== stat.size || disk.mtimeMs !== stat.mtimeMs)
            return { info: null, reason: 'file-changed' }
          const map = normalizeSongBeatGridMapV2(latest?.beatGridMap, { allowSingleClip: true })
          if (
            (map && map.signature !== input.beatGridSignature) ||
            (!map && latest?.beatGridStatus === 'no-bpm') ||
            (latest?.timeBasisOffsetMs !== undefined &&
              latest.timeBasisOffsetMs !== input.timeBasisOffsetMs)
          ) {
            return { info: null, reason: 'grid-changed' }
          }
          const info: ISongInfo = latest
            ? { ...latest }
            : { ...buildLiteSongInfo(filePath), analysisOnly: true }
          if (!map && resultGrid) {
            info.beatGridMap = resultGrid
            info.beatGridAlgorithmVersion = CURRENT_BEAT_GRID_ALGORITHM_VERSION
          }
          if (!listRoot) info.analysisOnly = true
          if (structure) info.songStructure = structure
          else if (attempt?.status === 'omitted') delete info.songStructure
          if (attempt) info.structureAttempt = attempt
          else delete info.structureAttempt
          return { info: stripBeatThisDebugInfo(info) }
        }
      }
      let verified = false
      if (listRoot) {
        await params.ensureSongCacheEntry(listRoot, filePath, payload, stat, {
          shouldPersist,
          transaction,
          validateBeforeWrite: async () => shouldPersist() && (await current(true))
        })
        verified = confirmed((await LibraryCacheDb.loadSongCacheEntry(listRoot, filePath))?.info)
      } else {
        const context = LibraryCacheDb.resolveExternalAnalysisContext(filePath)
        if (!context) return
        if (!(await current(true)) || !shouldPersist()) return
        const written = await LibraryCacheDb.upsertExternalAnalysisCacheEntry(
          context,
          stat,
          { ...buildLiteSongInfo(filePath), analysisOnly: true },
          transaction
        )
        if (!written && !decision.reason && shouldPersist())
          throw new Error('Unable to commit the external structure analysis')
        verified = confirmed(
          (await LibraryCacheDb.loadExternalAnalysisCacheEntry(context, stat))?.info
        )
      }
      if (decision.reason || !verified || !(await current(false))) return
      const existing = params.doneByPath.get(normalizedPath)
      params.doneByPath.set(normalizedPath, {
        ...existing,
        ...stat,
        songStructure:
          structure ?? (attempt?.status === 'failed' ? existing?.songStructure : undefined),
        structureAttempt: attempt
      })
      if (structure || attempt?.status === 'omitted')
        params.events.emit('structure-updated', {
          filePath,
          songStructure: structure ?? null,
          ...(attempt ? { structureAttempt: attempt } : {})
        })
    } catch (error) {
      if (params.isMissingFileError(error))
        await params.cleanupMissingPersistTarget(normalizedPath, filePath)
      else if (shouldPersist()) throw error
    }
  }
}
