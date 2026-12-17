import { readVstSlots, type VstSlot } from './mixtapeVst'
import { STUDIO_LIMITER_CEILING_DB } from './mixtapeStudioLimiter'
export const compressorRanges = {
  threshold: { min: -48, max: 0, step: 1, unit: 'dB', initial: -18 },
  ratio: { min: 1, max: 12, step: 0.1, unit: ':1', initial: 2 },
  attack: { min: 1, max: 100, step: 1, unit: 'ms', initial: 12 },
  release: { min: 20, max: 600, step: 5, unit: 'ms', initial: 160 },
  makeup: { min: -12, max: 12, step: 0.5, unit: 'dB', initial: 0 }
} as const
export type CompressorParam = keyof typeof compressorRanges
export type StudioCompressor = Record<CompressorParam, number> & { enabled: boolean }
export const compressorParams = Object.keys(compressorRanges) as CompressorParam[]
export function normalizeCompressor(raw: unknown): StudioCompressor {
  const input = raw && typeof raw === 'object' ? (raw as Partial<StudioCompressor>) : {}
  function read(key: CompressorParam) {
    const { min, max, initial } = compressorRanges[key]
    const value = input[key]
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.min(max, Math.max(min, value))
      : initial
  }
  return {
    enabled: input.enabled === true,
    threshold: read('threshold'),
    ratio: read('ratio'),
    attack: read('attack'),
    release: read('release'),
    makeup: read('makeup')
  }
}
export const trackChannelRanges = {
  gain: { min: -12, max: 12, step: 0.5 },
  compression: { min: 0, max: 100, step: 1 },
  balance: { min: -100, max: 100, step: 1 }
} as const
export type TrackChannel = Record<keyof typeof trackChannelRanges, number>
export const neutralChannel: TrackChannel = { gain: 0, compression: 0, balance: 0 }
function normalizeChannels(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const channels: Record<string, TrackChannel> = {}
  for (const [id, entry] of Object.entries(raw)) {
    if (!id.trim() || id in Object.prototype || !entry || typeof entry !== 'object') continue
    const value = entry as Partial<TrackChannel>
    const channel = { ...neutralChannel }
    for (const key of Object.keys(channel) as (keyof TrackChannel)[]) {
      const { min, max } = trackChannelRanges[key]
      const n = value[key]
      if (typeof n === 'number' && Number.isFinite(n))
        channel[key] = Math.min(max, Math.max(min, n))
    }
    if (channel.gain || channel.balance || channel.compression) channels[id] = channel
  }
  return channels
}

export const STUDIO_LOUDNESS_TARGET_LUFS = -7.5
export const STUDIO_TARGET_LUFS_CHOICES = [-7.5, -10.5, -14, -16] as const
export type StudioTargetLufs = (typeof STUDIO_TARGET_LUFS_CHOICES)[number]

export type MixtapeStudioMaster = {
  vst?: VstSlot[]
  tracks?: Record<string, TrackChannel>
  autoGain: boolean
  targetLufs?: number
  limiter: boolean
  compressor?: StudioCompressor
  limitGain?: number
  ceiling?: number
}

export const STUDIO_MASTER_DEFAULTS: Readonly<MixtapeStudioMaster> = {
  autoGain: true,
  limiter: true
}

export function normalizeStudioTargetLufs(value: unknown): number {
  const num = Number(value)
  if (!Number.isFinite(num)) return STUDIO_LOUDNESS_TARGET_LUFS
  return Math.max(-24, Math.min(-5, Math.round(num * 2) / 2))
}

export function normalizeStudioMaster(value: unknown): MixtapeStudioMaster {
  const data = value && typeof value === 'object' ? (value as Partial<MixtapeStudioMaster>) : {}
  const tracks = normalizeChannels(data.tracks)
  const vst = readVstSlots(data.vst)
  return {
    ...(vst.length ? { vst } : {}),
    ...(Object.keys(tracks).length ? { tracks } : {}),
    ...(Number.isFinite(data.targetLufs)
      ? { targetLufs: normalizeStudioTargetLufs(data.targetLufs) }
      : {}),
    ...(Number.isFinite(data.limitGain)
      ? { limitGain: Math.max(-12, Math.min(24, Number(data.limitGain))) }
      : {}),
    ...(Number.isFinite(data.ceiling)
      ? { ceiling: Math.max(-12, Math.min(0, Number(data.ceiling))) }
      : {}),
    ...(data.compressor ? { compressor: normalizeCompressor(data.compressor) } : {}),
    autoGain: typeof data.autoGain === 'boolean' ? data.autoGain : STUDIO_MASTER_DEFAULTS.autoGain,
    limiter: typeof data.limiter === 'boolean' ? data.limiter : STUDIO_MASTER_DEFAULTS.limiter
  }
}

export function studioLoudnessGain(
  lufs: number | null | undefined,
  targetLufs: number | null | undefined = STUDIO_LOUDNESS_TARGET_LUFS
) {
  if (typeof lufs !== 'number' || !Number.isFinite(lufs)) return 1
  const resolvedTarget =
    typeof targetLufs === 'number' && Number.isFinite(targetLufs)
      ? normalizeStudioTargetLufs(targetLufs)
      : STUDIO_LOUDNESS_TARGET_LUFS
  const db = Math.min(12, Math.max(-12, resolvedTarget - lufs))
  return 10 ** (db / 20)
}

export type StudioMasterPresetId = 'club' | 'streaming' | 'warm' | 'flat'

export type StudioMasterPresetValues = {
  autoGain: boolean
  targetLufs: StudioTargetLufs
  limiter: boolean
  limitGain: number
  ceiling: number
  compressor: StudioCompressor
}

export const STUDIO_MASTER_PRESETS: Readonly<
  Record<StudioMasterPresetId, StudioMasterPresetValues>
> = {
  club: {
    autoGain: true,
    targetLufs: -7.5,
    limiter: true,
    limitGain: 2.5,
    ceiling: -0.3,
    compressor: {
      enabled: true,
      threshold: -14,
      ratio: 3.2,
      attack: 8,
      release: 120,
      makeup: 2
    }
  },
  streaming: {
    autoGain: true,
    targetLufs: -10.5,
    limiter: true,
    limitGain: 0.5,
    ceiling: -1,
    compressor: {
      enabled: true,
      threshold: -18,
      ratio: 2.2,
      attack: 14,
      release: 180,
      makeup: 1
    }
  },
  warm: {
    autoGain: true,
    targetLufs: -10.5,
    limiter: true,
    limitGain: 0,
    ceiling: -0.5,
    compressor: {
      enabled: true,
      threshold: -22,
      ratio: 1.8,
      attack: 24,
      release: 240,
      makeup: 1.5
    }
  },
  flat: {
    autoGain: true,
    targetLufs: -7.5,
    limiter: true,
    limitGain: 0,
    ceiling: STUDIO_LIMITER_CEILING_DB,
    compressor: {
      enabled: false,
      threshold: compressorRanges.threshold.initial,
      ratio: compressorRanges.ratio.initial,
      attack: compressorRanges.attack.initial,
      release: compressorRanges.release.initial,
      makeup: compressorRanges.makeup.initial
    }
  }
}

export const studioMasterPresetIds: readonly StudioMasterPresetId[] = [
  'club',
  'streaming',
  'warm',
  'flat'
]

export function matchStudioMasterPreset(
  master: MixtapeStudioMaster | null | undefined
): StudioMasterPresetId | null {
  if (!master) return null
  const comp = normalizeCompressor(master.compressor)
  const targetLufs = normalizeStudioTargetLufs(master.targetLufs)
  const limitGain = master.limitGain ?? 0
  const ceiling = master.ceiling ?? STUDIO_LIMITER_CEILING_DB
  for (const id of studioMasterPresetIds) {
    const preset = STUDIO_MASTER_PRESETS[id]
    if (
      master.autoGain === preset.autoGain &&
      Math.abs(targetLufs - preset.targetLufs) < 0.01 &&
      master.limiter === preset.limiter &&
      Math.abs(limitGain - preset.limitGain) < 0.01 &&
      Math.abs(ceiling - preset.ceiling) < 0.01 &&
      comp.enabled === preset.compressor.enabled &&
      (!preset.compressor.enabled ||
        (Math.abs(comp.threshold - preset.compressor.threshold) < 0.01 &&
          Math.abs(comp.ratio - preset.compressor.ratio) < 0.01 &&
          Math.abs(comp.attack - preset.compressor.attack) < 0.01 &&
          Math.abs(comp.release - preset.compressor.release) < 0.01 &&
          Math.abs(comp.makeup - preset.compressor.makeup) < 0.01))
    ) {
      return id
    }
  }
  return null
}
