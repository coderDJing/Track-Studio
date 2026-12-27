import fs from 'node:fs/promises'
import path from 'node:path'
import type { EventEmitter } from 'node:events'
import type { SongBeatGridMapV2 } from '../../../shared/songBeatGridMapV2'
import { resolveCompletedStructureAnalysis } from '../../../shared/songStructure'
import { sameStructureInput } from '../../../shared/songStructureEngine/resultValidation'
import { hasUsableSongEnergyAnalysis } from '../../../shared/songEnergy'
import {
  hasUsableKeyAnalysis,
  resolveCanonicalSongBeatGridV2
} from '../../../shared/songAnalysisCompleteness'
import * as LibraryCacheDb from '../../libraryCacheDb'
import { findSongListRoot } from '../cacheMaintenance'
import {
  BEAT_GRID_STATUS_NO_BPM,
  normalizeBeatGridAlgorithmVersion
} from '../beatGridAlgorithmVersion'
import { normalizeKeyAnalysisAlgorithmVersion } from '../keyAnalysisAlgorithmVersion'
import { getBeatThisRuntimeAvailabilitySnapshot } from '../../workers/beatThisRuntime'
import {
  resolveInitialAnalysisNeeds,
  shouldSkipEnergyWithoutPreparedGrid,
  shouldSkipStructureWithoutPreparedGrid
} from './analysisTargets'
import { structureSourceParameters } from './structureInputs'
import { structureIdentity } from '../../../shared/songStructureEngine/projection'
import { isCachedEnergyGridCurrent, resolveUsableSongEnergy } from './energyCachePolicy'
import type { KeyAnalysisJob, DoneEntry } from './types'

const buildPrepareDetails = (params: {
  listRootResolved: boolean
  externalCacheResolved?: boolean
  doneEntryHit: boolean
  songCacheHit: boolean
  waveformCacheHit: boolean
  energyCacheHit: boolean
  needsKey: boolean
  needsBpm: boolean
  needsWaveform: boolean
  needsEnergy: boolean
  needsStructure: boolean
}) => ({
  ...params,
  externalCacheResolved: params.externalCacheResolved === true
})

export function createPrepareJob(deps: {
  doneByPath: Map<string, DoneEntry>
  events: EventEmitter
  handleMissingFile: (filePath: string) => Promise<void>
}) {
  return async (job: KeyAnalysisJob): Promise<boolean> => {
    const filePath = job.filePath
    const initialNeeds = resolveInitialAnalysisNeeds(job)
    const forceKey = initialNeeds.forceKey
    const forceBpm = initialNeeds.forceBpm
    const forceWaveform = initialNeeds.forceWaveform
    const forceEnergy = initialNeeds.forceEnergy
    const forceStructure = initialNeeds.forceStructure
    job.cachedBeatGridMap = undefined
    job.cachedBpm = undefined
    let stat: { size: number; mtimeMs: number }
    let listRootResolved = false
    let externalCacheResolved = false
    let doneEntryHit = false
    let songCacheHit = false
    let waveformCacheHit = false
    let energyCacheHit = false
    let needsKey = false
    let needsBpm = false
    let needsWaveform = false
    let needsEnergy = false
    let needsStructure = false
    const buildCurrentPrepareDetails = () =>
      buildPrepareDetails({
        listRootResolved,
        externalCacheResolved,
        doneEntryHit,
        songCacheHit,
        waveformCacheHit,
        energyCacheHit,
        needsKey,
        needsBpm,
        needsWaveform,
        needsEnergy,
        needsStructure
      })
    const applyJobNeeds = () => {
      Object.assign(job, { needsKey, needsBpm, needsWaveform, needsEnergy, needsStructure })
    }
    const resolveUsableEnergy = resolveUsableSongEnergy
    try {
      const fsStat = await fs.stat(filePath)
      stat = { size: fsStat.size, mtimeMs: fsStat.mtimeMs }
    } catch {
      job.prepareReason = 'skip-missing-file'
      applyJobNeeds()
      job.prepareDetails = buildCurrentPrepareDetails()
      await deps.handleMissingFile(job.filePath)
      return false
    }
    job.fileSize = stat.size
    job.fileMtimeMs = stat.mtimeMs

    const isComplete = async (
      map: SongBeatGridMapV2,
      carrier: Pick<DoneEntry, 'songStructure' | 'structureAttempt'> | undefined
    ) => {
      const result = resolveCompletedStructureAnalysis({ ...carrier, beatGridMap: map })
      if (!result) return false
      // 旧格式没有独立的输入信息，缓存读取已核对文件大小和修改时间，段落已核对拍网格。
      if (!('input' in result)) return true
      const source = await structureSourceParameters(filePath, stat, map.clips.length > 1)
      return sameStructureInput(
        result.input,
        structureIdentity(stat, map, source.timeBasisOffsetMs, source.trackBpm)
      )
    }
    needsKey = initialNeeds.needsKey
    needsBpm = initialNeeds.needsBpm
    needsWaveform = initialNeeds.needsWaveform
    needsEnergy = initialNeeds.needsEnergy
    needsStructure = initialNeeds.needsStructure
    const done = deps.doneByPath.get(job.normalizedPath)
    // 文件身份不变也可能已清除某项缓存，或手动换过网格。分项手动补缺需以当前持久化结果为准。
    const verifyStoredTargets =
      job.category === 'manual-batch' && job.analysisTargets && !job.forceAnalysis
    if (
      !needsStructure &&
      !verifyStoredTargets &&
      done &&
      done.size === stat.size &&
      Math.abs(done.mtimeMs - stat.mtimeMs) < 1
    ) {
      doneEntryHit = true
      const doneGrid = resolveCanonicalSongBeatGridV2(done)
      const hasDoneNoBpm = doneGrid.kind === 'no-bpm'
      const hasDoneCompleteGrid = doneGrid.kind === 'grid'
      if (!forceKey && hasUsableKeyAnalysis({ key: done.keyText })) {
        needsKey = false
      }
      if (hasDoneCompleteGrid) {
        job.cachedBpm = doneGrid.bpm
        job.cachedBeatGridMap = doneGrid.beatGridMap
        if (!forceBpm) needsBpm = false
      } else if (!forceBpm && hasDoneNoBpm) {
        needsBpm = false
        needsStructure = false
      }
      if (!forceWaveform && done.hasWaveform) {
        needsWaveform = false
      }
      if (
        !forceEnergy &&
        hasUsableSongEnergyAnalysis(done) &&
        isCachedEnergyGridCurrent(done, doneGrid.kind === 'grid' ? doneGrid.beatGridMap : null)
      ) {
        energyCacheHit = true
        needsEnergy = false
      }
      if (!needsKey && !needsBpm && !needsWaveform && !needsEnergy && !needsStructure) {
        applyJobNeeds()
        job.prepareReason = 'skip-done-cache-complete'
        job.prepareDetails = buildCurrentPrepareDetails()
        return false
      }
    }

    const listRoot = await findSongListRoot(path.dirname(filePath))
    if (listRoot) {
      listRootResolved = true
      const cached = await LibraryCacheDb.loadSongCacheEntry(listRoot, filePath)
      if (cached && cached.size === stat.size && Math.abs(cached.mtimeMs - stat.mtimeMs) < 1) {
        songCacheHit = true
        const cachedKey = cached.info?.key
        const cachedBeatGridAlgorithmVersion = normalizeBeatGridAlgorithmVersion(
          cached.info?.beatGridAlgorithmVersion
        )
        const cachedKeyAnalysisAlgorithmVersion = normalizeKeyAnalysisAlgorithmVersion(
          cached.info?.keyAnalysisAlgorithmVersion
        )
        const hasKey = hasUsableKeyAnalysis(cached.info)
        const cachedGrid = resolveCanonicalSongBeatGridV2(cached.info)
        const hasNoBpm = cachedGrid.kind === 'no-bpm'
        const hasCompleteGrid = cachedGrid.kind === 'grid'
        const cachedEnergy = resolveUsableEnergy(cached.info)
        if (
          !forceEnergy &&
          cachedEnergy &&
          isCachedEnergyGridCurrent(
            cached.info,
            cachedGrid.kind === 'grid' ? cachedGrid.beatGridMap : null
          )
        ) {
          energyCacheHit = true
          needsEnergy = false
        } else if (!forceEnergy && cachedEnergy && initialNeeds.needsEnergy) {
          // 源网格已变化（例如后续 clip 调整）时旧能量结果视为待更新。
          needsEnergy = true
        }
        if (hasKey || hasCompleteGrid || hasNoBpm || cachedEnergy) {
          deps.doneByPath.set(job.normalizedPath, {
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            keyText: hasKey ? cachedKey : undefined,
            keyAnalysisAlgorithmVersion: hasKey ? cachedKeyAnalysisAlgorithmVersion : undefined,
            beatGridAlgorithmVersion: hasCompleteGrid
              ? cachedBeatGridAlgorithmVersion
              : hasNoBpm
                ? cachedBeatGridAlgorithmVersion
                : undefined,
            beatGridStatus: hasNoBpm ? BEAT_GRID_STATUS_NO_BPM : undefined,
            beatGridMap: hasCompleteGrid ? cachedGrid.beatGridMap : undefined,
            energyScore: cachedEnergy?.energyScore,
            energyAlgorithmVersion: cachedEnergy?.energyAlgorithmVersion,
            energyAnalysis: cachedEnergy?.energyAnalysis,
            energySourceGridSignature: cachedEnergy?.energySourceGridSignature,
            songStructure: cached.info?.songStructure,
            structureAttempt: cached.info?.structureAttempt,
            hasWaveform: false
          })
        }
        if (!forceKey && needsKey && hasKey) {
          needsKey = false
        }
        if (hasCompleteGrid) {
          job.cachedBpm = cachedGrid.bpm
          job.cachedBeatGridMap = cachedGrid.beatGridMap
          if (!forceBpm) needsBpm = false
        } else if (!forceBpm && needsBpm && hasNoBpm) {
          needsBpm = false
          needsStructure = false
        }
        if (
          needsStructure &&
          !forceStructure &&
          !needsBpm &&
          hasCompleteGrid &&
          (await isComplete(cachedGrid.beatGridMap, cached.info))
        ) {
          needsStructure = false
        }
        if (needsStructure && !needsBpm && !hasCompleteGrid) {
          needsStructure = false
        }
        const hasWaveform = await LibraryCacheDb.hasWaveformSurfaceCacheEntryByMeta(
          listRoot,
          filePath,
          stat.size,
          stat.mtimeMs
        )
        if (hasWaveform) {
          waveformCacheHit = true
          const existingDone = deps.doneByPath.get(job.normalizedPath)
          deps.doneByPath.set(job.normalizedPath, {
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            keyText: existingDone?.keyText,
            keyAnalysisAlgorithmVersion: existingDone?.keyAnalysisAlgorithmVersion,
            beatGridAlgorithmVersion: existingDone?.beatGridAlgorithmVersion,
            beatGridStatus: existingDone?.beatGridStatus,
            beatGridMap: existingDone?.beatGridMap,
            energyScore: existingDone?.energyScore,
            energyAlgorithmVersion: existingDone?.energyAlgorithmVersion,
            energyAnalysis: existingDone?.energyAnalysis,
            energySourceGridSignature: existingDone?.energySourceGridSignature,
            songStructure: existingDone?.songStructure,
            structureAttempt: existingDone?.structureAttempt,
            hasWaveform: true
          })
          if (!forceWaveform) needsWaveform = false
        }
        if (!needsKey && !needsBpm && !needsWaveform && !needsEnergy && !needsStructure) {
          applyJobNeeds()
          job.prepareReason = 'skip-db-cache-complete'
          job.prepareDetails = buildCurrentPrepareDetails()
          return false
        }
      }
    } else {
      const externalContext = LibraryCacheDb.resolveExternalAnalysisContext(filePath)
      if (externalContext) {
        externalCacheResolved = true
        const cached = await LibraryCacheDb.loadExternalAnalysisCacheEntry(externalContext, stat)
        if (cached) {
          songCacheHit = true
          const cachedKey = cached.info?.key
          const cachedBeatGridAlgorithmVersion = normalizeBeatGridAlgorithmVersion(
            cached.info?.beatGridAlgorithmVersion
          )
          const cachedKeyAnalysisAlgorithmVersion = normalizeKeyAnalysisAlgorithmVersion(
            cached.info?.keyAnalysisAlgorithmVersion
          )
          const hasKey = hasUsableKeyAnalysis(cached.info)
          const cachedGrid = resolveCanonicalSongBeatGridV2(cached.info)
          const hasNoBpm = cachedGrid.kind === 'no-bpm'
          const hasCompleteGrid = cachedGrid.kind === 'grid'
          const cachedEnergy = resolveUsableEnergy(cached.info)
          if (
            !forceEnergy &&
            cachedEnergy &&
            isCachedEnergyGridCurrent(
              cached.info,
              cachedGrid.kind === 'grid' ? cachedGrid.beatGridMap : null
            )
          ) {
            energyCacheHit = true
            needsEnergy = false
          } else if (!forceEnergy && cachedEnergy && initialNeeds.needsEnergy) {
            needsEnergy = true
          }
          if (hasKey || hasCompleteGrid || hasNoBpm || cached.hasWaveform || cachedEnergy) {
            deps.doneByPath.set(job.normalizedPath, {
              size: stat.size,
              mtimeMs: stat.mtimeMs,
              keyText: hasKey ? cachedKey : undefined,
              keyAnalysisAlgorithmVersion: hasKey ? cachedKeyAnalysisAlgorithmVersion : undefined,
              beatGridAlgorithmVersion: hasCompleteGrid
                ? cachedBeatGridAlgorithmVersion
                : hasNoBpm
                  ? cachedBeatGridAlgorithmVersion
                  : undefined,
              beatGridStatus: hasNoBpm ? BEAT_GRID_STATUS_NO_BPM : undefined,
              beatGridMap: hasCompleteGrid ? cachedGrid.beatGridMap : undefined,
              energyScore: cachedEnergy?.energyScore,
              energyAlgorithmVersion: cachedEnergy?.energyAlgorithmVersion,
              energyAnalysis: cachedEnergy?.energyAnalysis,
              energySourceGridSignature: cachedEnergy?.energySourceGridSignature,
              songStructure: cached.info?.songStructure,
              structureAttempt: cached.info?.structureAttempt,
              hasWaveform: cached.hasWaveform
            })
          }
          if (!forceKey && needsKey && hasKey) {
            needsKey = false
          }
          if (hasCompleteGrid) {
            job.cachedBpm = cachedGrid.bpm
            job.cachedBeatGridMap = cachedGrid.beatGridMap
            if (!forceBpm) needsBpm = false
          } else if (!forceBpm && needsBpm && hasNoBpm) {
            needsBpm = false
            needsStructure = false
          }
          if (
            needsStructure &&
            !forceStructure &&
            !needsBpm &&
            hasCompleteGrid &&
            (await isComplete(cachedGrid.beatGridMap, cached.info))
          ) {
            needsStructure = false
          }
          if (needsStructure && !needsBpm && !hasCompleteGrid) {
            needsStructure = false
          }
          if (!forceWaveform && cached.hasWaveform) {
            waveformCacheHit = true
            needsWaveform = false
          }
          if (!needsKey && !needsBpm && !needsWaveform && !needsEnergy && !needsStructure) {
            applyJobNeeds()
            job.prepareReason = 'skip-external-cache-complete'
            job.prepareDetails = buildCurrentPrepareDetails()
            deps.events.emit('analysis-stage-update', {
              filePath: job.filePath,
              stage: 'job-done',
              needsKey: false,
              needsBpm: false,
              needsWaveform: false,
              needsStructure: false
            })
            return false
          }
        }
      } else {
        needsWaveform = false
        needsEnergy = false
        needsStructure = false
      }
    }

    if (job.waveformOnly) {
      needsKey = false
      needsBpm = false
      needsEnergy = false
      needsStructure = false
    }

    const applyStructureGridGuard = () => {
      if (
        shouldSkipStructureWithoutPreparedGrid(
          needsStructure,
          needsBpm,
          Boolean(job.cachedBeatGridMap)
        )
      ) {
        needsStructure = false
      }
    }

    const applyEnergyGridGuard = () => {
      if (
        shouldSkipEnergyWithoutPreparedGrid(needsEnergy, needsBpm, Boolean(job.cachedBeatGridMap))
      ) {
        needsEnergy = false
      }
    }

    applyStructureGridGuard()
    applyEnergyGridGuard()
    if (!needsKey && !needsBpm && !needsWaveform && !needsEnergy && !needsStructure) {
      applyJobNeeds()
      job.prepareReason = job.waveformOnly
        ? 'skip-waveform-cache-complete'
        : 'skip-special-grid-complete'
      job.prepareDetails = buildCurrentPrepareDetails()
      return false
    }

    // 这里绝不能在主线程里现探 Beat This runtime。
    // 同步 Python 探针会把打开歌单卡成未响应。
    const beatThisRuntimeAvailable = getBeatThisRuntimeAvailabilitySnapshot()
    if (needsBpm && beatThisRuntimeAvailable === false) {
      needsBpm = false
    }
    applyStructureGridGuard()
    applyEnergyGridGuard()
    if (!needsKey && !needsBpm && !needsWaveform && !needsEnergy && !needsStructure) {
      applyJobNeeds()
      job.prepareReason = 'skip-runtime-unavailable'
      job.prepareDetails = buildCurrentPrepareDetails()
      return false
    }

    applyJobNeeds()
    job.prepareReason = 'ready-analysis'
    job.prepareDetails = buildCurrentPrepareDetails()
    return true
  }
}
