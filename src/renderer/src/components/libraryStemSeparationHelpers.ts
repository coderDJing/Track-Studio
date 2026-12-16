import type { StemProfile } from '@renderer/composables/useDemucsUltraModel'

export type StemId = 'vocal' | 'inst' | 'bass' | 'drums'
export type StemStatus = 'idle' | 'pending' | 'running' | 'ready' | 'failed'
export type StemProgressStage = 'separating' | 'rendering' | 'validating' | 'saving' | 'cleaning'
export type LibraryStemStatusSnapshot = {
  filePath: string
  model: string
  status: StemStatus
  errorMessage: string | null
  vocalPath: string | null
  instPath: string | null
  bassPath: string | null
  drumsPath: string | null
  percent: number | null
  activityConfirmedAt: number | null
  device: string | null
  stage: StemProgressStage | null
  stageCompleted: number | null
  stageTotal: number | null
}

export const STEM_MODEL_BY_PROFILE: Record<StemProfile, string> = {
  quality: 'htdemucs@quality',
  ultra: 'htdemucs_ft@ultra'
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

export const normalizeStatus = (value: unknown): StemStatus => {
  if (value === 'pending' || value === 'running' || value === 'ready' || value === 'failed') {
    return value
  }
  return 'idle'
}

export const normalizeOptionalText = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : null

export const normalizeStemModel = (value: unknown) => {
  if (typeof value !== 'string') return STEM_MODEL_BY_PROFILE.quality
  const normalized = value.trim()
  return normalized === STEM_MODEL_BY_PROFILE.ultra
    ? STEM_MODEL_BY_PROFILE.ultra
    : STEM_MODEL_BY_PROFILE.quality
}

export const resolveStemProfile = (model: string): StemProfile =>
  model === STEM_MODEL_BY_PROFILE.ultra ? 'ultra' : 'quality'

export const normalizeOptionalNumber = (value: unknown) => {
  const numberValue = Number(value)
  return Number.isFinite(numberValue) ? numberValue : null
}

export const normalizeProgressStage = (value: unknown): StemProgressStage | null => {
  if (
    value === 'separating' ||
    value === 'rendering' ||
    value === 'validating' ||
    value === 'saving' ||
    value === 'cleaning'
  ) {
    return value
  }
  return null
}

export const parseLibraryStemSnapshot = (value: unknown): LibraryStemStatusSnapshot | null => {
  if (!isRecord(value)) return null
  const filePath = normalizeOptionalText(value.filePath)
  if (!filePath) return null
  return {
    filePath,
    model: normalizeStemModel(value.model),
    status: normalizeStatus(value.status),
    errorMessage: normalizeOptionalText(value.errorMessage),
    vocalPath: normalizeOptionalText(value.vocalPath),
    instPath: normalizeOptionalText(value.instPath),
    bassPath: normalizeOptionalText(value.bassPath),
    drumsPath: normalizeOptionalText(value.drumsPath),
    percent: normalizeOptionalNumber(value.percent),
    activityConfirmedAt: normalizeOptionalNumber(value.activityConfirmedAt),
    device: normalizeOptionalText(value.device),
    stage: normalizeProgressStage(value.stage),
    stageCompleted: normalizeOptionalNumber(value.stageCompleted),
    stageTotal: normalizeOptionalNumber(value.stageTotal)
  }
}

export const createIdleStemSnapshot = (
  filePath: string,
  model: string
): LibraryStemStatusSnapshot => ({
  filePath,
  model,
  status: 'idle',
  errorMessage: null,
  vocalPath: null,
  instPath: null,
  bassPath: null,
  drumsPath: null,
  percent: null,
  activityConfirmedAt: null,
  device: null,
  stage: null,
  stageCompleted: null,
  stageTotal: null
})
