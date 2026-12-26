import type {
  CollectionHealthDuplicateConfidence,
  CollectionHealthDuplicateTrack
} from './collectionHealth'

const LOSSLESS_EXTENSIONS = new Set([
  'flac',
  'wav',
  'aiff',
  'aif',
  'alac',
  'wv',
  'ape',
  'tta',
  'tak'
])

const CONFIDENCE_ORDER: Record<CollectionHealthDuplicateConfidence, number> = {
  sure: 0,
  likely: 1,
  versions: 2
}

/** 时长对齐的上限（秒）。缓存里的时长是四舍五入后的分:秒。 */
const SURE_SPREAD_SECONDS = 1
/** 超过这个差值就当成 Edit / Extended 这类不同版本，不参与合并。 */
const VERSION_SPREAD_SECONDS = 3

export function parseHealthDurationSeconds(value: string | undefined): number | null {
  const text = String(value || '').trim()
  if (!text) return null
  if (/^\d+(\.\d+)?$/.test(text)) {
    const seconds = Number(text)
    return Number.isFinite(seconds) ? seconds : null
  }
  const parts = text.split(':')
  if (parts.length < 2 || parts.length > 3) return null
  const numbers = parts.map((part) => Number(part))
  if (numbers.some((part) => !Number.isFinite(part) || part < 0)) return null
  if (parts.length === 2) return numbers[0] * 60 + numbers[1]
  return numbers[0] * 3600 + numbers[1] * 60 + numbers[2]
}

export function classifyDuplicateDuration(durations: Array<string | undefined>): {
  confidence: CollectionHealthDuplicateConfidence
  durationSpreadSeconds: number | null
} {
  const known = durations
    .map((value) => parseHealthDurationSeconds(value))
    .filter((value): value is number => value !== null)
  if (known.length < 2) {
    return { confidence: 'likely', durationSpreadSeconds: null }
  }
  const spread = Math.max(...known) - Math.min(...known)
  if (spread <= SURE_SPREAD_SECONDS) return { confidence: 'sure', durationSpreadSeconds: spread }
  if (spread <= VERSION_SPREAD_SECONDS) {
    return { confidence: 'likely', durationSpreadSeconds: spread }
  }
  return { confidence: 'versions', durationSpreadSeconds: spread }
}

const fileExtension = (fileName: string): string => {
  const dot = fileName.lastIndexOf('.')
  return dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : ''
}

/** 保留顺序：无损优先，其次码率，再其次文件大小。数值越大越该留下。 */
export function compareDuplicateKeep(
  left: { fileName: string; bitrate?: number | null; size: number },
  right: { fileName: string; bitrate?: number | null; size: number }
): number {
  const leftLossless = LOSSLESS_EXTENSIONS.has(fileExtension(left.fileName)) ? 1 : 0
  const rightLossless = LOSSLESS_EXTENSIONS.has(fileExtension(right.fileName)) ? 1 : 0
  return (
    rightLossless - leftLossless ||
    (right.bitrate ?? 0) - (left.bitrate ?? 0) ||
    right.size - left.size
  )
}

export function compareDuplicateGroups(
  left: { confidence: CollectionHealthDuplicateConfidence; tracks: unknown[]; groupId: string },
  right: { confidence: CollectionHealthDuplicateConfidence; tracks: unknown[]; groupId: string }
): number {
  return (
    CONFIDENCE_ORDER[left.confidence] - CONFIDENCE_ORDER[right.confidence] ||
    right.tracks.length - left.tracks.length ||
    left.groupId.localeCompare(right.groupId)
  )
}

type Copy = Pick<CollectionHealthDuplicateTrack, 'quality' | 'qualityFailed' | 'bitrate'>
export type DuplicateRecommendation =
  | { reason: 'specs' | 'lossless' | 'cleaner'; index: number }
  | { reason: 'partial' | 'failed' | 'uncertain' | 'tie' | 'suspect'; index: null }

/**
 * Keep the order of rows stable while the scan runs. Before a scan the list is
 * sorted by file specs. After a scan never break a tie using the file size.
 */
export function recommendDuplicateKeep(tracks: readonly Copy[]): DuplicateRecommendation {
  if (tracks.some((track) => track.qualityFailed)) return { reason: 'failed', index: null }
  if (tracks.length && !tracks.some((t) => t.quality)) return { reason: 'specs', index: 0 }
  if (tracks.some((t) => !t.quality)) return { reason: 'partial', index: null }
  if (tracks.some((t) => t.quality?.overall === 'inconclusive')) {
    return { reason: 'uncertain', index: null }
  }
  const clean = tracks.filter((t) => t.quality?.overall === 'looksOk')
  if (!clean.length) return { reason: 'suspect', index: null }
  // A lossless transcode of a high-bitrate source can pass both checks.
  // A "pass" describes one file, it does not prove extra detail over its peers.
  if (clean.length !== 1) return { reason: 'tie', index: null }
  if (clean[0].quality?.checks.some((c) => c.kind === 'fakeLossless' && c.verdict === 'pass')) {
    return { reason: 'lossless', index: tracks.indexOf(clean[0]) }
  }
  // A low bit rate may pass because the file makes no high-bitrate claim.
  // Likewise padded bit depth alone does not make a WAV worse than an MP3.
  if (
    (clean[0].bitrate ?? 0) >= 256 &&
    clean[0].quality?.checks.some((c) => c.kind === 'fakeHighBitrate' && c.verdict === 'pass') &&
    tracks.every(
      (track) =>
        track === clean[0] ||
        track.quality?.checks.some(
          (c) => c.verdict === 'fail' && (c.kind === 'fakeLossless' || c.kind === 'fakeHighBitrate')
        )
    )
  ) {
    return { reason: 'cleaner', index: tracks.indexOf(clean[0]) }
  }
  return { reason: 'tie', index: null }
}
