/**
 * 批量补齐的相似度。
 * 相似度 = 1 − 归一化加权距离，界面显示为百分比。
 * 权重偏向 DJ 选曲时真正用来认歌的字段：标题、艺人、时长、声纹。
 * 年份很轻；专辑、厂牌、国家不进入距离，避免发行版差异挡住单曲补齐。
 * 只比较两边都有值的字段；本地标题或艺人为空时记一笔温和的未知距离，
 * 这样“没有标签”不会被当成完全一致，也不会被当成完全冲突。
 */

export const METADATA_FILL_WEIGHTS = {
  title: 0.3,
  artist: 0.27,
  duration: 0.24,
  fingerprint: 0.16,
  year: 0.03
} as const

/** 本地标签为空、候选有值时的距离。低于完全冲突，高于轻微拼写差。 */
export const METADATA_FILL_UNKNOWN_DISTANCE = 0.35

/** 主体一致、仅括号或附注不同时的距离。 */
export const METADATA_FILL_PAREN_DISTANCE = 0.16

export const DEFAULT_METADATA_FILL_AUTO_PERCENT = 96
export const DEFAULT_METADATA_FILL_CONFIRM_PERCENT = 60

export const METADATA_FILL_COVER_DIFF = {
  add: '__cover_add__',
  replace: '__cover_replace__',
  present: '__cover_present__'
} as const

export type MetadataFillScoreField = 'title' | 'artist' | 'duration' | 'fingerprint' | 'year'
export type MetadataFillTier = 'high' | 'medium' | 'low'
export type MetadataFillSource = 'acoustid' | 'musicbrainz' | 'discogs'
export type MetadataFillAction = 'write' | 'confirm' | 'display' | 'version-review' | 'skip'

export type MetadataFillDiffField =
  | 'title'
  | 'artist'
  | 'album'
  | 'albumArtist'
  | 'year'
  | 'genre'
  | 'label'
  | 'catalogNumber'
  | 'isrc'
  | 'trackNo'
  | 'trackTotal'
  | 'discNo'
  | 'discTotal'
  | 'cover'

export interface MetadataFillThresholds {
  autoPercent: number
  confirmPercent: number
}

export interface MetadataFillObservation {
  title?: string | null
  artist?: string | null
  album?: string | null
  albumArtist?: string | null
  year?: string | null
  genre?: string | null
  label?: string | null
  catalogNumber?: string | null
  isrc?: string | null
  trackNo?: number | null
  trackTotal?: number | null
  discNo?: number | null
  discTotal?: number | null
  durationSeconds?: number | null
  acoustIdScore?: number | null
  hasCover?: boolean
}

export interface MetadataFillScore {
  similarity: number
  percent: number
  tier: MetadataFillTier
  distance: number
  fields: Partial<Record<MetadataFillScoreField, number>>
}

export interface MetadataFillFieldDiff {
  field: MetadataFillDiffField
  before: string
  after: string
}

export interface MetadataFillConfidence extends MetadataFillScore {
  source: MetadataFillSource
  diffs: MetadataFillFieldDiff[]
}

export interface MetadataFillWritable {
  title?: string | null
  artist?: string | null
  album?: string | null
  albumArtist?: string | null
  year?: string | null
  genre?: string | null
  label?: string | null
  catalogNumber?: string | null
  isrc?: string | null
  trackNo?: number | null
  trackTotal?: number | null
  discNo?: number | null
  discTotal?: number | null
  coverDataUrl?: string | null
}

const DIFF_FIELDS = [
  'title',
  'artist',
  'album',
  'albumArtist',
  'year',
  'genre',
  'label',
  'catalogNumber',
  'isrc',
  'trackNo',
  'trackTotal',
  'discNo',
  'discTotal'
] as const satisfies readonly Exclude<MetadataFillDiffField, 'cover'>[]

const DEFAULT_THRESHOLDS: MetadataFillThresholds = {
  autoPercent: DEFAULT_METADATA_FILL_AUTO_PERCENT,
  confirmPercent: DEFAULT_METADATA_FILL_CONFIRM_PERCENT
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function clampInt(value: unknown, min: number, max: number, fallback: number) {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value)
        : Number.NaN
  if (!Number.isFinite(numeric)) return fallback
  return clamp(Math.round(numeric), min, max)
}

export function normalizeMetadataFillThresholds(
  auto?: unknown,
  confirm?: unknown
): MetadataFillThresholds {
  const autoPercent = clampInt(auto, 1, 100, DEFAULT_METADATA_FILL_AUTO_PERCENT)
  let confirmPercent = clampInt(confirm, 0, 99, DEFAULT_METADATA_FILL_CONFIRM_PERCENT)
  if (confirmPercent >= autoPercent) confirmPercent = Math.max(0, autoPercent - 1)
  return { autoPercent, confirmPercent }
}

export function normalizeMetadataFillSourcePreference(value: unknown): MetadataFillSource {
  if (value === 'musicbrainz' || value === 'discogs' || value === 'acoustid') return value
  return 'acoustid'
}

export function metadataFillSourceOrder(preference: MetadataFillSource): MetadataFillSource[] {
  const sources: MetadataFillSource[] = ['acoustid', 'musicbrainz', 'discogs']
  return [preference, ...sources.filter((source) => source !== preference)]
}

export function tierForPercent(
  percent: number,
  thresholds: MetadataFillThresholds
): MetadataFillTier {
  if (percent >= thresholds.autoPercent) return 'high'
  if (percent >= thresholds.confirmPercent) return 'medium'
  return 'low'
}

export function shouldStopMetadataFillSearch(options: {
  tried: readonly MetadataFillSource[]
  unavailable: readonly MetadataFillSource[]
  preference: MetadataFillSource
  bestPercent: number | null
  autoPercent: number
}) {
  if (options.bestPercent == null || options.bestPercent < options.autoPercent) return false
  return (
    options.tried.includes(options.preference) || options.unavailable.includes(options.preference)
  )
}

export function preferMetadataFillCandidate<
  T extends { percent: number; source: MetadataFillSource }
>(current: T | null, next: T, preference: MetadataFillSource): T {
  if (!current) return next
  const delta = next.percent - current.percent
  if (Math.abs(delta) <= 2) {
    if (next.source === preference && current.source !== preference) return next
    if (current.source === preference && next.source !== preference) return current
  }
  return delta > 0 ? next : current
}

function cleanText(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeTokenString(value: string) {
  const normalized = value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/\b(featuring|feat\.?|ft\.?)\b/gu, ' feat ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^the\s+/u, '')
  return normalized
}

function splitDecorations(value: string) {
  const extras: string[] = []
  const core = value.replace(/[(\[]([^()[\]]+)[)\]]/g, (_match, inner: string) => {
    extras.push(inner)
    return ' '
  })
  return { core, extras }
}

function levenshtein(left: string, right: string) {
  if (left === right) return 0
  if (!left.length) return right.length
  if (!right.length) return left.length
  const previous = new Array<number>(right.length + 1)
  const current = new Array<number>(right.length + 1)
  for (let column = 0; column <= right.length; column++) previous[column] = column
  for (let row = 1; row <= left.length; row++) {
    current[0] = row
    const leftChar = left[row - 1]
    for (let column = 1; column <= right.length; column++) {
      const cost = leftChar === right[column - 1] ? 0 : 1
      current[column] = Math.min(
        current[column - 1]! + 1,
        previous[column]! + 1,
        previous[column - 1]! + cost
      )
    }
    for (let column = 0; column <= right.length; column++) previous[column] = current[column]!
  }
  return previous[right.length]!
}

function featDistance(left: string, right: string) {
  const leftTokens = left.split(' ').filter(Boolean)
  const rightTokens = right.split(' ').filter(Boolean)
  if (!leftTokens.length || !rightTokens.length) return null
  const [shorter, longer] =
    leftTokens.length <= rightTokens.length ? [leftTokens, rightTokens] : [rightTokens, leftTokens]
  const featIndex = longer.indexOf('feat')
  if (featIndex <= 0) return null
  if (longer.slice(0, featIndex).join(' ') !== shorter.join(' ')) return null
  return Math.min(0.2, 0.08 * (longer.length - featIndex))
}

/** 大小写、标点和前导 The 不计距离；feat. 与括号差异只记较小距离。 */
export function metadataStringDistance(left: string, right: string) {
  const leftParts = splitDecorations(left)
  const rightParts = splitDecorations(right)
  const leftCore = normalizeTokenString(leftParts.core)
  const rightCore = normalizeTokenString(rightParts.core)
  const extrasSame =
    normalizeTokenString(leftParts.extras.join(' ')) ===
    normalizeTokenString(rightParts.extras.join(' '))
  if (leftCore === rightCore) return extrasSame ? 0 : METADATA_FILL_PAREN_DISTANCE
  const featured = featDistance(leftCore, rightCore)
  if (featured != null) return featured
  if (!leftCore || !rightCore) return 1
  const ratio = levenshtein(leftCore, rightCore) / Math.max(leftCore.length, rightCore.length)
  if (!extrasSame && ratio < 0.25) return Math.min(0.28, ratio + 0.08)
  return clamp(ratio, 0, 1)
}

function yearOf(value: string) {
  const match = value.match(/\d{4}/)
  if (!match) return null
  const year = Number(match[0])
  return year >= 1000 && year <= 9999 ? year : null
}

function yearDistance(left: string, right: string) {
  const leftYear = yearOf(left)
  const rightYear = yearOf(right)
  if (leftYear == null || rightYear == null) return metadataStringDistance(left, right)
  const diff = Math.abs(leftYear - rightYear)
  if (diff === 0) return 0
  if (diff === 1) return 0.25
  if (diff <= 3) return 0.55
  return 1
}

export function metadataDurationDistance(left?: number | null, right?: number | null) {
  if (typeof left !== 'number' || typeof right !== 'number') return null
  if (!Number.isFinite(left) || !Number.isFinite(right) || left <= 0 || right <= 0) return null
  const diff = Math.abs(left - right)
  if (diff <= 2) return 0
  if (diff <= 8) return ((diff - 2) / 6) * 0.45
  if (diff <= 20) return 0.45 + ((diff - 8) / 12) * 0.55
  return 1
}

function textFieldDistance(
  field: 'title' | 'artist' | 'year',
  local?: string | null,
  candidate?: string | null
) {
  const left = cleanText(local)
  const right = cleanText(candidate)
  if (!right) return null
  if (!left) return field === 'year' ? null : METADATA_FILL_UNKNOWN_DISTANCE
  return field === 'year' ? yearDistance(left, right) : metadataStringDistance(left, right)
}

function fingerprintDistance(score?: number | null) {
  if (typeof score !== 'number' || !Number.isFinite(score)) return null
  return 1 - clamp(score, 0, 1)
}

export function scoreMetadataFill(
  local: MetadataFillObservation,
  candidate: MetadataFillObservation,
  thresholds: MetadataFillThresholds = DEFAULT_THRESHOLDS
): MetadataFillScore {
  const fields: Partial<Record<MetadataFillScoreField, number>> = {}
  const title = textFieldDistance('title', local.title, candidate.title)
  const artist = textFieldDistance('artist', local.artist, candidate.artist)
  const duration = metadataDurationDistance(local.durationSeconds, candidate.durationSeconds)
  const fingerprint = fingerprintDistance(candidate.acoustIdScore)
  const year = textFieldDistance('year', local.year, candidate.year)
  if (title != null) fields.title = title
  if (artist != null) fields.artist = artist
  if (duration != null) fields.duration = duration
  if (fingerprint != null) fields.fingerprint = fingerprint
  if (year != null) fields.year = year

  const parts = (Object.keys(fields) as MetadataFillScoreField[]).map((field) => ({
    weight: METADATA_FILL_WEIGHTS[field],
    distance: fields[field]!
  }))
  if (!parts.length) {
    return { similarity: 0, percent: 0, tier: 'low', distance: 1, fields }
  }
  const weightSum = parts.reduce((sum, part) => sum + part.weight, 0)
  const distance = parts.reduce((sum, part) => sum + part.weight * part.distance, 0) / weightSum
  const similarity = clamp(1 - distance, 0, 1)
  const percent = Math.round(similarity * 100)
  return {
    similarity,
    percent,
    tier: tierForPercent(percent, thresholds),
    distance,
    fields
  }
}

function displayValue(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return cleanText(value)
}

export function diffMetadataFillWrite(
  local: MetadataFillObservation,
  payload: MetadataFillWritable
): MetadataFillFieldDiff[] {
  const diffs: MetadataFillFieldDiff[] = []
  for (const field of DIFF_FIELDS) {
    if (payload[field] === undefined) continue
    const before = displayValue(local[field])
    const after = displayValue(payload[field])
    if (!after || before === after) continue
    diffs.push({ field, before, after })
  }
  if (payload.coverDataUrl) {
    diffs.push({
      field: 'cover',
      before: local.hasCover ? METADATA_FILL_COVER_DIFF.present : '',
      after: local.hasCover ? METADATA_FILL_COVER_DIFF.replace : METADATA_FILL_COVER_DIFF.add
    })
  }
  return diffs
}

export function planMetadataFillAction(options: {
  tier: MetadataFillTier
  diffCount: number
  versionConflict: boolean
}): MetadataFillAction {
  if (options.diffCount <= 0) return 'skip'
  if (options.versionConflict && options.tier !== 'low') return 'version-review'
  if (options.tier === 'high') return 'write'
  if (options.tier === 'medium') return 'confirm'
  return 'display'
}
