export type MixtapeStudioMaster = { autoGain: boolean; limiter: boolean }

export const STUDIO_MASTER_DEFAULTS: Readonly<MixtapeStudioMaster> = {
  autoGain: true,
  limiter: true
}

export function normalizeStudioMaster(value: unknown): MixtapeStudioMaster {
  const data = value && typeof value === 'object' ? (value as Partial<MixtapeStudioMaster>) : {}
  return {
    autoGain: typeof data.autoGain === 'boolean' ? data.autoGain : STUDIO_MASTER_DEFAULTS.autoGain,
    limiter: typeof data.limiter === 'boolean' ? data.limiter : STUDIO_MASTER_DEFAULTS.limiter
  }
}

export const STUDIO_LOUDNESS_TARGET_LUFS = -7.5

export function studioLoudnessGain(lufs: number | null | undefined) {
  if (typeof lufs !== 'number' || !Number.isFinite(lufs)) return 1
  const db = Math.min(12, Math.max(-12, STUDIO_LOUDNESS_TARGET_LUFS - lufs))
  return 10 ** (db / 20)
}
