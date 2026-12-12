import { readVstSlots, type VstSlot } from './mixtapeVst'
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

export type MixtapeStudioMaster = {
  vst?: VstSlot[]
  tracks?: Record<string, TrackChannel>
  autoGain: boolean
  limiter: boolean
  compressor?: StudioCompressor
  limitGain?: number
  ceiling?: number
}

export const STUDIO_MASTER_DEFAULTS: Readonly<MixtapeStudioMaster> = {
  autoGain: true,
  limiter: true
}

export function normalizeStudioMaster(value: unknown): MixtapeStudioMaster {
  const data = value && typeof value === 'object' ? (value as Partial<MixtapeStudioMaster>) : {}
  const tracks = normalizeChannels(data.tracks)
  const vst = readVstSlots(data.vst)
  return {
    ...(vst.length ? { vst } : {}),
    ...(Object.keys(tracks).length ? { tracks } : {}),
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

export const STUDIO_LOUDNESS_TARGET_LUFS = -7.5

export function studioLoudnessGain(lufs: number | null | undefined) {
  if (typeof lufs !== 'number' || !Number.isFinite(lufs)) return 1
  const db = Math.min(12, Math.max(-12, STUDIO_LOUDNESS_TARGET_LUFS - lufs))
  return 10 ** (db / 20)
}
