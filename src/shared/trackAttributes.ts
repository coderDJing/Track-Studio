export type TrackRating = 0 | 1 | 2 | 3 | 4 | 5
export type TrackColorId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8
export type NonZeroTrackColorId = Exclude<TrackColorId, 0>

export type TrackColorKey =
  'pink' | 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple'

export interface TrackColorDefinition {
  id: NonZeroTrackColorId
  key: TrackColorKey
  stockEnglish: string
  i18nKey: `trackAttributes.colors.${TrackColorKey}`
  darkHex: string
  lightHex: string
  cssVar: `--track-color-${NonZeroTrackColorId}`
  rekordboxXmlHex: string
}

export const TRACK_RATING_MIN = 0
export const TRACK_RATING_MAX = 5
export const TRACK_COLOR_ID_MIN = 0
export const TRACK_COLOR_ID_MAX = 8

export const TRACK_STAR_COLOR_DARK = '#F5B942'
export const TRACK_STAR_COLOR_LIGHT = '#C98500'

export const TRACK_COLOR_DEFINITIONS: readonly TrackColorDefinition[] = [
  {
    id: 1,
    key: 'pink',
    stockEnglish: 'pink',
    i18nKey: 'trackAttributes.colors.pink',
    darkHex: '#FF5CA8',
    lightHex: '#E63E8D',
    cssVar: '--track-color-1',
    rekordboxXmlHex: '0xFF007F'
  },
  {
    id: 2,
    key: 'red',
    stockEnglish: 'red',
    i18nKey: 'trackAttributes.colors.red',
    darkHex: '#FF453A',
    lightHex: '#E03126',
    cssVar: '--track-color-2',
    rekordboxXmlHex: '0xFF0000'
  },
  {
    id: 3,
    key: 'orange',
    stockEnglish: 'orange',
    i18nKey: 'trackAttributes.colors.orange',
    darkHex: '#FF9F0A',
    lightHex: '#DC7F00',
    cssVar: '--track-color-3',
    rekordboxXmlHex: '0xFFA500'
  },
  {
    id: 4,
    key: 'yellow',
    stockEnglish: 'yellow',
    i18nKey: 'trackAttributes.colors.yellow',
    darkHex: '#FFD60A',
    lightHex: '#C98E00',
    cssVar: '--track-color-4',
    rekordboxXmlHex: '0xFFFF00'
  },
  {
    id: 5,
    key: 'green',
    stockEnglish: 'green',
    i18nKey: 'trackAttributes.colors.green',
    darkHex: '#32D74B',
    lightHex: '#1FA834',
    cssVar: '--track-color-5',
    rekordboxXmlHex: '0x00FF00'
  },
  {
    id: 6,
    key: 'aqua',
    stockEnglish: 'aqua',
    i18nKey: 'trackAttributes.colors.aqua',
    darkHex: '#32ADE6',
    lightHex: '#0E8CC7',
    cssVar: '--track-color-6',
    rekordboxXmlHex: '0x25FDE9'
  },
  {
    id: 7,
    key: 'blue',
    stockEnglish: 'blue',
    i18nKey: 'trackAttributes.colors.blue',
    darkHex: '#3B82F6',
    lightHex: '#2563EB',
    cssVar: '--track-color-7',
    rekordboxXmlHex: '0x0000FF'
  },
  {
    id: 8,
    key: 'purple',
    stockEnglish: 'purple',
    i18nKey: 'trackAttributes.colors.purple',
    darkHex: '#AF52DE',
    lightHex: '#9333EA',
    cssVar: '--track-color-8',
    rekordboxXmlHex: '0x660099'
  }
] as const

const TRACK_COLOR_BY_ID = new Map<number, TrackColorDefinition>(
  TRACK_COLOR_DEFINITIONS.map((item) => [item.id, item])
)

const REKORDBOX_XML_RATING_BY_STARS: Record<TrackRating, number> = {
  0: 0,
  1: 51,
  2: 102,
  3: 153,
  4: 204,
  5: 255
}

const TRAKTOR_COLOR_TO_TRACK_COLOR_ID: Record<number, TrackColorId> = {
  1: 2, // Red
  2: 3, // Orange
  3: 4, // Yellow
  4: 5, // Green
  5: 7, // Blue
  6: 8, // Violet -> Purple
  7: 1 // Magenta -> Pink
}

export const isValidTrackRating = (value: unknown): value is TrackRating =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= TRACK_RATING_MIN &&
  value <= TRACK_RATING_MAX

export const isValidTrackColorId = (value: unknown): value is TrackColorId =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= TRACK_COLOR_ID_MIN &&
  value <= TRACK_COLOR_ID_MAX

export const normalizeTrackRating = (value: unknown): TrackRating => {
  if (value === undefined || value === null || value === '') return 0
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return 0
  const rounded = Math.round(parsed)
  if (rounded <= TRACK_RATING_MIN) return 0
  if (rounded >= TRACK_RATING_MAX) return 5
  return rounded as TrackRating
}

export const toOptionalTrackRating = (value: unknown): NonNullable<TrackRating> | undefined => {
  const normalized = normalizeTrackRating(value)
  return normalized > 0 ? normalized : undefined
}

export const normalizeTrackColorId = (value: unknown): TrackColorId => {
  if (value === undefined || value === null || value === '') return 0
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return 0
  const rounded = Math.round(parsed)
  if (rounded < 1 || rounded > TRACK_COLOR_ID_MAX) return 0
  return rounded as TrackColorId
}

export const toOptionalTrackColorId = (value: unknown): NonZeroTrackColorId | undefined => {
  const normalized = normalizeTrackColorId(value)
  return normalized > 0 ? (normalized as NonZeroTrackColorId) : undefined
}

export const getTrackColorDefinition = (colorId: unknown): TrackColorDefinition | undefined =>
  TRACK_COLOR_BY_ID.get(normalizeTrackColorId(colorId))

export const getTrackColorHex = (
  colorId: unknown,
  theme: 'dark' | 'light' = 'dark'
): string | undefined => {
  const def = getTrackColorDefinition(colorId)
  if (!def) return undefined
  return theme === 'light' ? def.lightHex : def.darkHex
}

export const getTrackColorCssVar = (colorId: unknown): string | undefined => {
  const def = getTrackColorDefinition(colorId)
  return def ? `var(${def.cssVar})` : undefined
}

/**
 * 仅当自定义颜色名非空且不等于 Rekordbox 预设英文名（忽略大小写）时保留为自定义名称；
 * 否则返回 undefined，由界面回退到当前语言的本地化标准颜色名。
 */
export const normalizeCustomTrackColorName = (
  colorId: unknown,
  rawName: unknown
): string | undefined => {
  const def = getTrackColorDefinition(colorId)
  if (!def) return undefined
  const trimmed = typeof rawName === 'string' ? rawName.trim() : ''
  if (!trimmed) return undefined
  if (trimmed.toLowerCase() === def.stockEnglish) return undefined
  return trimmed
}

export const toRekordboxXmlRating = (rating: unknown): number | undefined => {
  const normalized = normalizeTrackRating(rating)
  return normalized > 0 ? REKORDBOX_XML_RATING_BY_STARS[normalized] : undefined
}

export const toRekordboxXmlColour = (colorId: unknown): string | undefined =>
  getTrackColorDefinition(colorId)?.rekordboxXmlHex

export const mapTraktorRankingToTrackRating = (ranking: unknown): TrackRating => {
  const parsed = typeof ranking === 'number' ? ranking : Number(ranking)
  if (!Number.isFinite(parsed) || parsed <= 0) return 0
  return normalizeTrackRating(Math.round(parsed / 51))
}

export const mapTraktorColorToTrackColorId = (traktorColor: unknown): TrackColorId => {
  const parsed = typeof traktorColor === 'number' ? traktorColor : Number(traktorColor)
  if (!Number.isFinite(parsed)) return 0
  return TRAKTOR_COLOR_TO_TRACK_COLOR_ID[Math.round(parsed)] ?? 0
}

export const mapEngineDjRatingToTrackRating = (engineRating: unknown): TrackRating => {
  const parsed = typeof engineRating === 'number' ? engineRating : Number(engineRating)
  if (!Number.isFinite(parsed) || parsed <= 0) return 0
  if (parsed <= 5 && Number.isInteger(parsed)) return parsed as TrackRating
  return normalizeTrackRating(Math.max(1, Math.round(parsed / 20)))
}

export const formatTrackRatingStars = (rating: unknown): string => {
  const normalized = normalizeTrackRating(rating)
  return normalized > 0 ? '★'.repeat(normalized) : ''
}

/**
 * 排序比较：无论升序还是降序，未评分（0）或无颜色（0）始终排在有值项之后。
 */
export const compareTrackAttributeForSort = (
  leftRaw: unknown,
  rightRaw: unknown,
  direction: 'asc' | 'desc',
  kind: 'rating' | 'color'
): number => {
  const left = kind === 'rating' ? normalizeTrackRating(leftRaw) : normalizeTrackColorId(leftRaw)
  const right = kind === 'rating' ? normalizeTrackRating(rightRaw) : normalizeTrackColorId(rightRaw)
  if ((left === 0) !== (right === 0)) {
    return left === 0 ? 1 : -1
  }
  const diff = left - right
  return direction === 'desc' ? -diff : diff
}

export const parseTrackColorFilter = (raw: unknown): TrackColorId[] => {
  if (typeof raw !== 'string' || !raw.trim()) return []
  const seen = new Set<TrackColorId>()
  for (const token of raw.split(/[,\s;|]+/g)) {
    const trimmed = token.trim()
    if (!trimmed) continue
    const num = Number(trimmed)
    if (isValidTrackColorId(num)) {
      seen.add(num)
    }
  }
  return [...seen].sort((a, b) => a - b)
}

export const serializeTrackColorFilter = (ids: readonly number[]): string => {
  const seen = new Set<TrackColorId>()
  for (const id of ids) {
    if (isValidTrackColorId(id)) {
      seen.add(id)
    }
  }
  return [...seen].sort((a, b) => a - b).join(',')
}
