import fs from 'node:fs/promises'
import type { SongCacheWriteOptions } from '../../libraryCacheDb/songCacheWriteTypes'
import * as LibraryCacheDb from '../../libraryCacheDb'
import { stripBeatThisDebugInfo } from '../../libraryCacheDb/pathResolvers'
import { applyLiteDefaults, buildLiteSongInfo } from '../songInfoLite'
import type { ISongInfo } from '../../../types/globals'
import type { SongBeatGridMapV2 } from '../../../shared/songBeatGridMapV2'
import {
  CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
  type SongEnergyAnalysisV5
} from '../../../shared/songEnergy'
import {
  normalizeSongStructureAnalysis,
  type SongStructureAnalysis
} from '../../../shared/songStructure'
import { applyGridAnalysisMetadata } from './gridAnalysisMetadata'
import { normalizeSongBeatGridQuality } from '../../../shared/beatGridQuality'

export type EnsureSongCacheEntryPayload = {
  keyText?: string
  keyAnalysisAlgorithmVersion?: number
  beatGridAlgorithmVersion?: number | null
  beatGridStatus?: ISongInfo['beatGridStatus']
  beatGridMap?: SongBeatGridMapV2 | null
  beatGridAnalysisMode?: 'normal' | 'dynamic'
  beatGridResultShape?: 'fixed' | 'dynamic'
  beatGridPolicyVersion?: string
  /** 网格质量标记；null 表示显式清掉旧的标记。 */
  beatGridQuality?: ISongInfo['beatGridQuality'] | null
  energyScore?: number
  energyAlgorithmVersion?: number
  energyAnalysis?: SongEnergyAnalysisV5
  energySourceGridSignature?: string
  songStructure?: SongStructureAnalysis | null
  structureAttempt?: ISongInfo['structureAttempt'] | null
}

export const ensureSongCacheEntry = async (
  listRoot: string,
  filePath: string,
  payload: EnsureSongCacheEntryPayload,
  stat?: { size: number; mtimeMs: number },
  options: {
    shouldPersist?: () => boolean
    transaction?: SongCacheWriteOptions
    validateBeforeWrite?: () => boolean | Promise<boolean>
  } = {}
) => {
  const shouldPersist = () => options.shouldPersist?.() !== false
  if (!listRoot || !filePath || !shouldPersist()) return
  let fileStat = stat
  if (!fileStat) {
    try {
      const fsStat = await fs.stat(filePath)
      fileStat = { size: fsStat.size, mtimeMs: fsStat.mtimeMs }
    } catch {
      return
    }
  }
  let entry = await LibraryCacheDb.loadSongCacheEntry(listRoot, filePath)
  if (!shouldPersist()) return
  let info: ISongInfo
  if (entry && entry.info) {
    info = { ...entry.info }
  } else {
    info = buildLiteSongInfo(filePath)
  }
  info = applyLiteDefaults(info, filePath)
  stripBeatThisDebugInfo(info)
  const markAnalysisOnly = !entry || Boolean(entry.info?.analysisOnly)
  if (markAnalysisOnly) {
    info.analysisOnly = true
  }
  if (payload.keyText) {
    info.key = payload.keyText
  }
  if (payload.keyAnalysisAlgorithmVersion !== undefined) {
    info.keyAnalysisAlgorithmVersion = payload.keyAnalysisAlgorithmVersion
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'beatGridAlgorithmVersion')) {
    if (payload.beatGridAlgorithmVersion === null) {
      delete info.beatGridAlgorithmVersion
    } else {
      info.beatGridAlgorithmVersion = payload.beatGridAlgorithmVersion
    }
  }
  if (payload.beatGridStatus !== undefined) {
    info.beatGridStatus = payload.beatGridStatus
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'beatGridMap')) {
    if (payload.beatGridMap) {
      delete info.bpm
      delete info.firstBeatMs
      delete (info as unknown as Record<string, unknown>).barBeatOffset
      delete info.beatGridSource
      delete info.beatGridStatus
      info.beatGridMap = payload.beatGridMap
    } else {
      delete info.beatGridMap
    }
  }
  if (
    payload.beatGridAnalysisMode !== undefined ||
    payload.beatGridResultShape !== undefined ||
    payload.beatGridPolicyVersion !== undefined
  ) {
    applyGridAnalysisMetadata(info, {
      mode: payload.beatGridAnalysisMode,
      shape: payload.beatGridResultShape,
      policyVersion: payload.beatGridPolicyVersion
    })
  }
  // 质量标记单独处理：applyGridAnalysisMetadata 会把没传的质量标记清掉，
  // 所以这里在它之后写，避免互相覆盖。
  if (Object.prototype.hasOwnProperty.call(payload, 'beatGridQuality')) {
    const quality = normalizeSongBeatGridQuality(payload.beatGridQuality)
    if (quality) info.beatGridQuality = quality
    else delete info.beatGridQuality
  }
  if (payload.energyScore !== undefined) {
    info.energyScore = payload.energyScore
    info.energyAlgorithmVersion =
      payload.energyAlgorithmVersion ?? CURRENT_SONG_ENERGY_ALGORITHM_VERSION
    info.energyAnalysis = payload.energyAnalysis
    if (payload.energySourceGridSignature) {
      info.energySourceGridSignature = payload.energySourceGridSignature
    } else {
      delete info.energySourceGridSignature
    }
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'songStructure')) {
    const songStructure = normalizeSongStructureAnalysis(payload.songStructure)
    if (songStructure) {
      info.songStructure = songStructure
    } else {
      delete info.songStructure
    }
  }
  if ('structureAttempt' in payload) {
    if (payload.structureAttempt) info.structureAttempt = payload.structureAttempt
    else delete info.structureAttempt
  }
  const validation = options.validateBeforeWrite?.()
  if (validation instanceof Promise ? !(await validation) : validation === false) return
  if (!shouldPersist()) return
  const written = await LibraryCacheDb.upsertSongCacheEntry(
    listRoot,
    filePath,
    {
      size: fileStat.size,
      mtimeMs: fileStat.mtimeMs,
      info
    },
    undefined,
    options.transaction
  )
  if (options.transaction && !written && !options.transaction.result?.reason && shouldPersist()) {
    throw new Error('Unable to commit the song analysis cache entry')
  }
}
