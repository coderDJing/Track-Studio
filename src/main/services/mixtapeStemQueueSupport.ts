import fs from 'node:fs'
import path from 'node:path'
import mixtapeWindow from '../window/mixtapeWindow'
import type { MixtapeStemMode } from '../mixtapeDb'
import { listMixtapeItems } from '../mixtapeDb'
import {
  DEFAULT_MIXTAPE_STEM_PROFILE,
  normalizeMixtapeStemProfile,
  parseMixtapeStemModel,
  resolveMixtapeStemModelByProfile,
  type MixtapeStemProfile
} from '../../shared/mixtapeStemProfiles'
import { prewarmMixtapeStemWaveformBundle } from './mixtapeStemWaveformService'
import {
  getMixtapeStemAsset,
  summarizeMixtapeStemStatusByPlaylist,
  type MixtapeStemStatus,
  upsertMixtapeItemStemStateById
} from '../mixtapeStemDb'
import { findSongListRoot } from './cacheMaintenance'
import { getLibraryRootAbs } from './libraryStemAssetStorage'
import type {
  MixtapeStemComputeDevice,
  MixtapeStemCpuFallbackReasonCode,
  MixtapeStemSeparationResult
} from './mixtapeStemSeparationShared'

export const DEFAULT_STEM_MODEL = resolveMixtapeStemModelByProfile(DEFAULT_MIXTAPE_STEM_PROFILE)
export const DEFAULT_STEM_VERSION = 'demucs-waveform-builtin-20260313-stem-v2'

export type MixtapeStemQueueTarget = {
  playlistId: string
  itemIds: string[]
}

export type MixtapeStemEnqueueSource = 'foreground' | 'background'

type StemAnalysisState = Record<string, unknown>

type ErrorWithCode = Error & {
  code?: string
}

const cpuSlowHintNotifiedPlaylistIdSet = new Set<string>()

export const normalizeText = (value: unknown, maxLen = 2000): string => {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed) return ''
  return trimmed.length <= maxLen ? trimmed : trimmed.slice(0, maxLen)
}

export const normalizeNumberOrNull = (value: unknown): number | null => {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return null
  return parsed
}

export const normalizeFilePath = (value: unknown): string => normalizeText(value, 4000)

export const normalizePlaylistId = (value: unknown): string => normalizeText(value, 80)

export const normalizeStemProfile = (
  value: unknown,
  fallback: MixtapeStemProfile = DEFAULT_MIXTAPE_STEM_PROFILE
): MixtapeStemProfile => normalizeMixtapeStemProfile(normalizeText(value, 24), fallback)

export const normalizeModel = (
  value: unknown,
  fallbackProfile: MixtapeStemProfile = DEFAULT_MIXTAPE_STEM_PROFILE
): string => {
  const parsed = parseMixtapeStemModel(normalizeText(value, 128), fallbackProfile)
  return normalizeText(parsed.requestedModel, 128) || DEFAULT_STEM_MODEL
}

export const normalizeStemVersion = (value: unknown, _model?: string): string => {
  const normalized = normalizeText(value, 128)
  if (!normalized) return DEFAULT_STEM_VERSION
  return normalized
}

export const normalizeEnqueueSource = (value: unknown): MixtapeStemEnqueueSource =>
  value === 'background' ? 'background' : 'foreground'

const isStemAnalysisState = (value: unknown): value is StemAnalysisState =>
  !!value && typeof value === 'object' && !Array.isArray(value)

export const getErrorCode = (error: unknown): string => {
  if (!error || typeof error !== 'object') return ''
  return normalizeText(Reflect.get(error, 'code'), 80)
}

export const createStemQueueError = (message: string, code: string): ErrorWithCode => {
  const error = new Error(message) as ErrorWithCode
  error.code = code
  return error
}

const hasExistingStemAnalysisState = (info: StemAnalysisState | null): boolean => {
  if (!info || typeof info !== 'object') return false
  const stemStatus = normalizeText(info?.stemStatus, 32)
  if (stemStatus === 'ready') return true
  if (normalizeText(info?.stemModel, 128)) return true
  if (normalizeText(info?.stemVocalPath, 4000)) return true
  if (normalizeText(info?.stemInstPath, 4000)) return true
  if (normalizeText(info?.stemBassPath, 4000)) return true
  if (normalizeText(info?.stemDrumsPath, 4000)) return true
  const stemReadyAt = Number(info?.stemReadyAt)
  return Number.isFinite(stemReadyAt) && stemReadyAt > 0
}

export const shouldBypassReadyCacheForLegacyStemVersion = (params: {
  playlistId: string
  itemIds: string[]
  stemVersion: string
}): boolean => {
  if (params.stemVersion !== DEFAULT_STEM_VERSION) return false
  const targetItemIdSet = new Set(
    (params.itemIds || []).map((itemId) => normalizeText(itemId, 80)).filter(Boolean)
  )
  if (!targetItemIdSet.size) return false
  try {
    const items = listMixtapeItems(params.playlistId)
    for (const item of items) {
      const itemId = normalizeText(item.id, 80)
      if (!itemId || !targetItemIdSet.has(itemId)) continue
      const infoJsonRaw = normalizeText(item.infoJson, 200_000)
      if (!infoJsonRaw) {
        continue
      }
      try {
        const info = JSON.parse(infoJsonRaw)
        if (!isStemAnalysisState(info) || !hasExistingStemAnalysisState(info)) {
          continue
        }
        const currentStemVersion = normalizeText(info?.stemVersion, 128)
        if (!currentStemVersion) {
          return true
        }
        if (currentStemVersion !== params.stemVersion) {
          return true
        }
      } catch {}
    }
  } catch {}
  return false
}

export const normalizePathKey = (value: string): string => {
  const normalized = normalizeFilePath(value)
  if (!normalized) return ''
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

export const buildJobKey = (params: {
  libraryRoot: string
  sourceSignature: string
  stemMode: MixtapeStemMode
  model: string
}) => {
  const rootKey = normalizePathKey(params.libraryRoot)
  const sourceKey = normalizeText(params.sourceSignature, 160).toLowerCase()
  return `${rootKey}::${sourceKey}::${params.stemMode}::${params.model}`
}

export const notifyStemStatusUpdated = (params: {
  playlistId: string
  itemIds: string[]
  stemStatus: MixtapeStemStatus
  filePath?: string
  errorCode?: string | null
  errorMessage?: string | null
  stemReadyAt?: number | null
  stemVocalPath?: string | null
  stemInstPath?: string | null
  stemBassPath?: string | null
  stemDrumsPath?: string | null
}) => {
  const playlistId = normalizePlaylistId(params.playlistId)
  if (!playlistId) return
  try {
    mixtapeWindow.broadcast?.('mixtape-stem-status-updated', {
      playlistId,
      itemIds: params.itemIds,
      stemStatus: params.stemStatus,
      filePath: normalizeFilePath(params.filePath),
      errorCode: normalizeText(params.errorCode, 80) || null,
      errorMessage: normalizeText(params.errorMessage, 1200) || null,
      stemReadyAt:
        typeof params.stemReadyAt === 'number' && Number.isFinite(params.stemReadyAt)
          ? params.stemReadyAt
          : null,
      stemVocalPath: normalizeFilePath(params.stemVocalPath),
      stemInstPath: normalizeFilePath(params.stemInstPath),
      stemBassPath: normalizeFilePath(params.stemBassPath),
      stemDrumsPath: normalizeFilePath(params.stemDrumsPath),
      stemSummary: summarizeMixtapeStemStatusByPlaylist(playlistId)
    })
  } catch {}
}

export const notifyStemCpuSlowHint = (params: {
  playlistId: string
  filePath?: string
  model?: string
  reasonCode?: MixtapeStemCpuFallbackReasonCode
  reasonDetail?: string
}) => {
  const playlistId = normalizePlaylistId(params.playlistId)
  if (!playlistId) return
  if (cpuSlowHintNotifiedPlaylistIdSet.has(playlistId)) return
  cpuSlowHintNotifiedPlaylistIdSet.add(playlistId)
  try {
    mixtapeWindow.broadcast?.('mixtape-stem-cpu-slow-hint', {
      playlistId,
      filePath: normalizeFilePath(params.filePath),
      model: normalizeText(params.model, 128) || null,
      reasonCode:
        params.reasonCode === 'gpu_unavailable' ||
        params.reasonCode === 'gpu_failed' ||
        params.reasonCode === 'gpu_backend_missing'
          ? params.reasonCode
          : null,
      reasonDetail: normalizeText(params.reasonDetail, 600) || null
    })
  } catch {}
}

export const notifyStemRuntimeProgress = (params: {
  playlistId: string
  itemIds: string[]
  filePath?: string
  model?: string
  device: MixtapeStemComputeDevice
  stage: 'separating' | 'rendering' | 'validating' | 'saving' | 'cleaning'
  percent: number
  activityConfirmedAt?: number | null
  stageCompleted: number | null
  stageTotal: number | null
  processedSec: number | null
  totalSec: number | null
  etaSec: number | null
}) => {
  const playlistId = normalizePlaylistId(params.playlistId)
  if (!playlistId) return
  const itemIds = Array.from(
    new Set((params.itemIds || []).map((itemId) => normalizeText(itemId, 80)).filter(Boolean))
  )
  if (!itemIds.length) return
  const percent = Math.max(0, Math.min(100, Math.round(Number(params.percent) || 0)))
  try {
    mixtapeWindow.broadcast?.('mixtape-stem-runtime-progress', {
      playlistId,
      itemIds,
      filePath: normalizeFilePath(params.filePath),
      model: normalizeText(params.model, 128) || null,
      device: params.device,
      stage: params.stage,
      percent,
      activityConfirmedAt: normalizeNumberOrNull(params.activityConfirmedAt),
      stageCompleted: normalizeNumberOrNull(params.stageCompleted),
      stageTotal: normalizeNumberOrNull(params.stageTotal),
      processedSec: normalizeNumberOrNull(params.processedSec),
      totalSec: normalizeNumberOrNull(params.totalSec),
      etaSec: normalizeNumberOrNull(params.etaSec),
      updatedAt: Date.now()
    })
  } catch {}
}

export const collectTargetsForFilePaths = (playlistId: string, filePaths: string[]) => {
  const normalizedPlaylistId = normalizePlaylistId(playlistId)
  if (!normalizedPlaylistId) return new Map<string, { filePath: string; itemIds: string[] }>()
  const requestedPathMap = new Map<string, string>()
  for (const item of filePaths) {
    const normalizedPath = normalizeFilePath(item)
    const pathKey = normalizePathKey(normalizedPath)
    if (!normalizedPath || !pathKey || requestedPathMap.has(pathKey)) continue
    requestedPathMap.set(pathKey, normalizedPath)
  }
  if (!requestedPathMap.size) return new Map<string, { filePath: string; itemIds: string[] }>()
  const matched = new Map<string, { filePath: string; itemIds: string[] }>()
  const items = listMixtapeItems(normalizedPlaylistId)
  for (const item of items) {
    const itemId = normalizeText(item?.id, 80)
    const filePath = normalizeFilePath(item?.filePath)
    const pathKey = normalizePathKey(filePath)
    if (!itemId || !filePath || !pathKey || !requestedPathMap.has(pathKey)) continue
    const existing = matched.get(pathKey)
    if (existing) {
      existing.itemIds.push(itemId)
      continue
    }
    matched.set(pathKey, {
      filePath,
      itemIds: [itemId]
    })
  }
  return matched
}

export const upsertItemStemStatus = (
  targets: MixtapeStemQueueTarget[],
  status: MixtapeStemStatus,
  extra?: {
    stemError?: string | null
    stemReadyAt?: number | null
    stemModel?: string | null
    stemVersion?: string | null
    stemVocalPath?: string | null
    stemInstPath?: string | null
    stemBassPath?: string | null
    stemDrumsPath?: string | null
    filePath?: string
    errorCode?: string | null
  }
) => {
  for (const target of targets) {
    const itemIds = Array.from(
      new Set(target.itemIds.map((itemId) => normalizeText(itemId, 80)).filter(Boolean))
    )
    if (!itemIds.length) continue
    upsertMixtapeItemStemStateById(
      itemIds.map((itemId) => ({
        itemId,
        stemStatus: status,
        stemError: Object.prototype.hasOwnProperty.call(extra || {}, 'stemError')
          ? extra?.stemError || null
          : undefined,
        stemReadyAt: Object.prototype.hasOwnProperty.call(extra || {}, 'stemReadyAt')
          ? (extra?.stemReadyAt ?? null)
          : undefined,
        stemModel: Object.prototype.hasOwnProperty.call(extra || {}, 'stemModel')
          ? extra?.stemModel || null
          : undefined,
        stemVersion: Object.prototype.hasOwnProperty.call(extra || {}, 'stemVersion')
          ? extra?.stemVersion || null
          : undefined,
        stemVocalPath: Object.prototype.hasOwnProperty.call(extra || {}, 'stemVocalPath')
          ? extra?.stemVocalPath || null
          : undefined,
        stemInstPath: Object.prototype.hasOwnProperty.call(extra || {}, 'stemInstPath')
          ? extra?.stemInstPath || null
          : undefined,
        stemBassPath: Object.prototype.hasOwnProperty.call(extra || {}, 'stemBassPath')
          ? extra?.stemBassPath || null
          : undefined,
        stemDrumsPath: Object.prototype.hasOwnProperty.call(extra || {}, 'stemDrumsPath')
          ? extra?.stemDrumsPath || null
          : undefined
      }))
    )
    notifyStemStatusUpdated({
      playlistId: target.playlistId,
      itemIds,
      stemStatus: status,
      filePath: extra?.filePath,
      errorCode: extra?.errorCode || null,
      errorMessage: extra?.stemError || null,
      stemReadyAt: extra?.stemReadyAt ?? null,
      stemVocalPath: extra?.stemVocalPath ?? null,
      stemInstPath: extra?.stemInstPath ?? null,
      stemBassPath: extra?.stemBassPath ?? null,
      stemDrumsPath: extra?.stemDrumsPath ?? null
    })
  }
}

export const resolveAssetRequiredPaths = (
  _stemMode: MixtapeStemMode,
  result: MixtapeStemSeparationResult
): string[] => {
  return [result.vocalPath, result.instPath, result.bassPath, result.drumsPath]
    .map((item) => normalizeFilePath(item))
    .filter(Boolean)
}

export const hasReadyStemAssets = (
  stemMode: MixtapeStemMode,
  asset: ReturnType<typeof getMixtapeStemAsset> | null
): boolean => {
  if (!asset) return false
  if (asset.status !== 'ready') return false
  const requiredPaths = resolveAssetRequiredPaths(stemMode, {
    vocalPath: asset.vocalPath,
    instPath: asset.instPath,
    bassPath: asset.bassPath,
    drumsPath: asset.drumsPath
  })
  if (!requiredPaths.length) return false
  return requiredPaths.every((filePath) => fs.existsSync(filePath))
}

export const prewarmStemWaveformBundleFromPaths = (params: {
  libraryRoot: string
  sourceFilePath: string
  stemMode: MixtapeStemMode
  stemModel: string
  stemVersion: string
  vocalPath?: string | null
  instPath?: string | null
  bassPath?: string | null
  drumsPath?: string | null
}) => {
  prewarmMixtapeStemWaveformBundle({
    listRoot: params.libraryRoot,
    sourceFilePath: params.sourceFilePath,
    stemMode: params.stemMode,
    stemModel: params.stemModel,
    stemVersion: params.stemVersion,
    stemPaths: {
      vocalPath: params.vocalPath || null,
      instPath: params.instPath || null,
      bassPath: params.bassPath || null,
      drumsPath: params.drumsPath || null
    }
  })
}

export const resolveLibraryRootForFile = async (filePath: string): Promise<string> => {
  const normalizedPath = normalizeFilePath(filePath)
  if (!normalizedPath) return ''
  const libraryRoot = normalizeFilePath(getLibraryRootAbs() || '')
  if (libraryRoot) return libraryRoot
  try {
    const resolved = await findSongListRoot(path.dirname(normalizedPath))
    if (resolved) return normalizeFilePath(resolved)
  } catch {}
  return normalizeFilePath(path.dirname(normalizedPath))
}
