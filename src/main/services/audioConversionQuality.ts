import { parseFile } from 'music-metadata'
import type { AudioConversionOptions } from '../../shared/audioConversion'
import {
  collectConversionQualityRisks,
  lossyByFormatHint,
  audioFormatFromPath,
  type ConversionQualityRisk
} from '../../shared/audioConversionQuality'
import { log } from '../log'

const toKbps = (bitrate: unknown): number | null => {
  const num = typeof bitrate === 'number' ? bitrate : Number(bitrate)
  if (!Number.isFinite(num) || num <= 0) return null
  return num >= 1000 ? Math.round(num / 1000) : Math.round(num)
}

const probeSource = async (
  filePath: string
): Promise<{ sourceLossy: boolean | null; sourceBitrateKbps: number | null }> => {
  const formatHint = lossyByFormatHint(audioFormatFromPath(filePath))
  try {
    const meta = await parseFile(filePath, { duration: false, skipCovers: true })
    const bitrateKbps = toKbps(meta.format?.bitrate)
    if (typeof meta.format?.lossless === 'boolean') {
      return { sourceLossy: !meta.format.lossless, sourceBitrateKbps: bitrateKbps }
    }
    const codec = String(meta.format?.codec || '').toLowerCase()
    if (/(alac|flac|pcm|ape|wavpack|tak|tta|mlp|truehd)/.test(codec)) {
      return { sourceLossy: false, sourceBitrateKbps: bitrateKbps }
    }
    if (/(mp3|aac|vorbis|opus|wma|ac-?3|dts|e-?ac-?3)/.test(codec)) {
      return { sourceLossy: true, sourceBitrateKbps: bitrateKbps }
    }
    return { sourceLossy: formatHint, sourceBitrateKbps: bitrateKbps }
  } catch (error) {
    log.error('[audio-convert] quality probe failed', {
      filePath,
      error: error instanceof Error ? error.message : String(error)
    })
    return { sourceLossy: formatHint, sourceBitrateKbps: null }
  }
}

export async function assessAudioConversionQualityRisks(
  files: string[],
  options: Pick<AudioConversionOptions, 'targetFormat' | 'bitrateKbps'>
): Promise<ConversionQualityRisk[]> {
  const list = Array.isArray(files) ? files.filter((value) => typeof value === 'string') : []
  if (!list.length || !options?.targetFormat) return []
  const probes = new Map<
    string,
    { sourceLossy?: boolean | null; sourceBitrateKbps?: number | null }
  >()
  for (const filePath of list) {
    probes.set(filePath, await probeSource(filePath))
  }
  return collectConversionQualityRisks(list, options, probes)
}
