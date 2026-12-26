import type { ISongsAreaColumn } from 'src/types/globals'
import { getKeyDisplayText, KEY_FILTER_PREFIX, parseSelectedKeyFilter } from '@shared/keyDisplay'
import { parseTagFilter, type FilterTag } from './tagFilter'
import { t } from '@renderer/utils/translate'
import { qualityConditionLabel } from './songAudioQuality'
import {
  getTrackColorDefinition,
  parseTrackColorFilter,
  serializeTrackColorFilter
} from '@shared/trackAttributes'

type FilterOp = NonNullable<ISongsAreaColumn['filterOp']>

export type ColumnFilterFieldsProps = {
  type: NonNullable<ISongsAreaColumn['filterType']>
  initText?: string
  initExcludeText?: string
  initOp?: FilterOp
  initDuration?: string
  initDurationTo?: string
  initNumber?: string
  initNumberTo?: string
  initDate?: string
  initDateTo?: string
  initRelativeDays?: number
  initNegated?: boolean
  numberTitle?: string
  numberPlaceholder?: string
  showCuratedOnly?: boolean
  initCuratedOnly?: boolean
}

export type ColumnFilterPayload =
  | { type: 'noCues'; negated?: boolean }
  | { type: 'text'; text: string; excludeText: string; curatedOnly: boolean; negated?: boolean }
  | { type: 'duration'; op: FilterOp; duration: string; durationTo?: string; negated?: boolean }
  | {
      type: 'bpm' | 'number' | 'rating'
      op: FilterOp
      value: string
      valueTo?: string
      negated?: boolean
    }
  | {
      type: 'date'
      op: FilterOp
      date: string
      dateTo?: string
      relativeDays?: number
      negated?: boolean
    }
  | { type: 'keys'; keys: string[]; negated?: boolean }
  | { type: 'tags'; tags: FilterTag[]; negated?: boolean }
  | { type: 'quality'; value: string; negated?: boolean }
  | { type: 'color'; colors: number[]; negated?: boolean }

export function resolveNumberColumnFilterTitle(key: string): string {
  const specificKey = `filters.filterBy.${key}`
  const translated = t(specificKey)
  return translated === specificKey ? t('filters.filterByNumber') : translated
}

export function resolveNumberColumnFilterPlaceholder(key: string): string {
  const specificKey = `filters.placeholder.${key}`
  const translated = t(specificKey)
  return translated === specificKey ? t('filters.numberPlaceholder') : translated
}

export function getColumnFilterFields(column: ISongsAreaColumn): ColumnFilterFieldsProps {
  const type = column.filterType || 'text'
  const numeric = type === 'bpm' || type === 'number'
  return {
    type,
    initText: column.filterValue,
    initExcludeText: column.filterExcludeValue,
    initCuratedOnly: column.filterCuratedOnly,
    initOp: column.filterOp,
    initDuration: column.filterDuration,
    initDurationTo: column.filterDurationTo,
    initNumber: column.filterNumber,
    initNumberTo: column.filterNumberTo,
    initDate: column.filterDate,
    initDateTo: column.filterDateTo,
    initRelativeDays: column.filterDateRelativeDays,
    initNegated: column.filterNegated,
    numberTitle: numeric
      ? type === 'bpm'
        ? t('filters.filterByBpm')
        : resolveNumberColumnFilterTitle(column.key)
      : undefined,
    numberPlaceholder: numeric
      ? type === 'bpm'
        ? t('filters.bpmPlaceholder')
        : resolveNumberColumnFilterPlaceholder(column.key)
      : undefined,
    showCuratedOnly: column.key === 'artist'
  }
}

export function parseExcludeKeywords(input: string): string[] {
  return input
    .split(/[,\n;\r，；、|]+/g)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function clearColumnFilter(column: ISongsAreaColumn): ISongsAreaColumn {
  return {
    ...column,
    filterActive: false,
    filterValue: undefined,
    filterExcludeValue: undefined,
    filterCuratedOnly: undefined,
    filterOp: undefined,
    filterDuration: undefined,
    filterDurationTo: undefined,
    filterNumber: undefined,
    filterNumberTo: undefined,
    filterDate: undefined,
    filterDateTo: undefined,
    filterDateRelativeDays: undefined,
    filterNegated: undefined
  }
}

export function applyColumnFilter(
  column: ISongsAreaColumn,
  payload: ColumnFilterPayload
): ISongsAreaColumn {
  const next = clearColumnFilter(column)
  const negated = payload.negated || undefined
  switch (payload.type) {
    case 'noCues':
      next.filterActive = true
      next.filterNegated = negated
      break
    case 'tags':
      next.filterActive = payload.tags.length > 0
      next.filterValue = next.filterActive ? JSON.stringify(payload.tags) : undefined
      next.filterNegated = next.filterActive ? negated : undefined
      break
    case 'quality':
      next.filterActive = Boolean(payload.value)
      next.filterValue = payload.value || undefined
      next.filterNegated = next.filterActive ? negated : undefined
      break
    case 'color': {
      const serialized = serializeTrackColorFilter(payload.colors)
      next.filterActive = serialized.length > 0
      next.filterValue = next.filterActive ? serialized : undefined
      next.filterNegated = next.filterActive ? negated : undefined
      break
    }
    case 'keys':
      next.filterValue = payload.keys.length
        ? KEY_FILTER_PREFIX + payload.keys.join(',')
        : undefined
      next.filterActive = payload.keys.length > 0
      next.filterNegated = next.filterActive ? negated : undefined
      break
    case 'text': {
      const keyword = payload.text.trim()
      // 新交互：包含/不含共用一个关键词；不含走 filterNegated。
      // excludeText 仅兼容旧数据回写。
      const legacyExclude = parseExcludeKeywords(payload.excludeText).length
        ? payload.excludeText
        : undefined
      if (negated) {
        next.filterValue = keyword || undefined
        next.filterExcludeValue = undefined
      } else {
        next.filterValue = keyword || undefined
        next.filterExcludeValue = keyword ? undefined : legacyExclude
      }
      next.filterCuratedOnly = payload.curatedOnly || undefined
      next.filterActive = Boolean(
        next.filterValue || next.filterExcludeValue || next.filterCuratedOnly
      )
      next.filterNegated = next.filterActive ? negated : undefined
      break
    }
    case 'duration':
      next.filterOp = payload.op
      next.filterDuration = payload.duration || undefined
      next.filterDurationTo = payload.durationTo || undefined
      next.filterActive = Boolean(payload.duration || payload.durationTo)
      next.filterNegated = next.filterActive ? negated : undefined
      break
    case 'date': {
      const relativeDays =
        typeof payload.relativeDays === 'number' &&
        Number.isFinite(payload.relativeDays) &&
        payload.relativeDays > 0
          ? Math.floor(payload.relativeDays)
          : undefined
      next.filterOp = relativeDays ? 'gte' : payload.op
      next.filterDate = relativeDays ? undefined : payload.date || undefined
      next.filterDateTo = relativeDays ? undefined : payload.dateTo || undefined
      next.filterDateRelativeDays = relativeDays
      next.filterActive = Boolean(relativeDays || payload.date || payload.dateTo)
      next.filterNegated = next.filterActive ? negated : undefined
      break
    }
    default:
      next.filterOp = payload.op
      next.filterNumber = payload.value || undefined
      next.filterNumberTo = payload.valueTo || undefined
      next.filterActive = Boolean(payload.value || payload.valueTo)
      next.filterNegated = next.filterActive ? negated : undefined
      break
  }
  return next
}

function polarityPrefix(column: ISongsAreaColumn) {
  if (!column.filterNegated) return ''
  if (column.filterType === 'quality') return t('collectionHealth.quality.exclude') + ' '
  if (column.filterType === 'text') return `${t('filters.polarityDoesNotContain')} `
  if (column.filterType === 'tags') return `${t('filters.polarityDoesNotHave')} `
  if (column.filterType === 'color') return `${t('filters.polarityColorIsNot')} `
  if (column.key === 'key') return `${t('filters.polarityKeyIsNot')} `
  if (column.filterType === 'date') return `${t('filters.polarityIsNotPeriod')} `
  if (
    column.filterType === 'bpm' ||
    column.filterType === 'number' ||
    column.filterType === 'rating' ||
    column.filterType === 'duration'
  ) {
    return `${t('filters.polarityNotInRange')} `
  }
  return `${t('filters.excludeConditionShort')} `
}

export function describeColumnFilter(column: ISongsAreaColumn, style: 'Classic' | 'Camelot') {
  if (column.filterType === 'noCues') {
    return t(column.filterNegated ? 'savedFilters.hasCues' : 'savedFilters.noCues')
  }
  const prefix = polarityPrefix(column)
  if (column.filterType === 'quality')
    return prefix + qualityConditionLabel(column.filterValue || '')
  if (column.filterType === 'tags') {
    const tags = parseTagFilter(column.filterValue)
      .map((tag) => tag.name)
      .join(' + ')
    return prefix + tags
  }
  if (column.filterType === 'color') {
    const colors = parseTrackColorFilter(column.filterValue)
    if (!colors.length) return ''
    const labels = colors.map((id) => {
      const def = getTrackColorDefinition(id)
      return def ? t(def.i18nKey) : t('trackAttributes.colors.none')
    })
    return prefix + labels.join(', ')
  }
  if (column.filterType === 'rating') {
    const formatRatingToken = (raw?: string) => {
      if (!raw || !raw.trim()) return ''
      const num = Number(raw)
      if (!Number.isFinite(num)) return ''
      const rounded = Math.max(0, Math.min(5, Math.round(num)))
      return rounded === 0 ? t('trackAttributes.unrated') : `${rounded}★`
    }
    const from = formatRatingToken(column.filterNumber)
    const to = formatRatingToken(column.filterNumberTo)
    if (!from && !to) return ''
    const op = column.filterOp
    const body =
      op === 'between' && from && to
        ? `${from}–${to}`
        : `${op === 'gte' || (!to && op === 'between') ? '≥ ' : op === 'lte' || !from ? '≤ ' : ''}${from || to}`
    return prefix + body
  }
  const keys = column.key === 'key' ? parseSelectedKeyFilter(column.filterValue || '') : null
  if (keys) {
    return prefix + keys.map((key) => getKeyDisplayText(key, style)).join(', ')
  }
  const relativeDays = Number(column.filterDateRelativeDays)
  if (column.filterType === 'date' && Number.isFinite(relativeDays) && relativeDays > 0) {
    return (
      prefix +
      t('filters.lastDays', {
        days: Math.floor(relativeDays)
      })
    )
  }
  const from = column.filterNumber || column.filterDuration || column.filterDate
  const to = column.filterNumberTo || column.filterDurationTo || column.filterDateTo
  if (from || to) {
    const op = column.filterOp
    const body =
      op === 'between' && from && to
        ? `${from}–${to}`
        : `${op === 'gte' || (!to && op === 'between') ? '≥ ' : op === 'lte' || !from ? '≤ ' : ''}${from || to}`
    return prefix + body
  }
  // Text: single keyword path. Legacy exclude-only rows still show as 不含.
  if (column.filterType === 'text') {
    const keyword = column.filterValue || column.filterExcludeValue
    const parts = [keyword]
    if (column.filterCuratedOnly) parts.push(t('filters.onlyCuratedArtists'))
    if (!column.filterNegated && column.filterExcludeValue && column.filterValue) {
      parts.push(`−${column.filterExcludeValue}`)
    }
    return prefix + parts.filter(Boolean).join(' ')
  }
  const parts = [column.filterValue, column.filterExcludeValue && `−${column.filterExcludeValue}`]
  if (column.filterCuratedOnly) parts.push(t('filters.onlyCuratedArtists'))
  return prefix + parts.filter(Boolean).join(' ')
}

const columnDataSignature = (col: ISongsAreaColumn) =>
  JSON.stringify([
    col.key,
    Boolean(col.show),
    col.order ?? '',
    Boolean(col.filterActive),
    col.filterValue ?? '',
    col.filterExcludeValue ?? '',
    col.filterOp ?? '',
    col.filterDuration ?? '',
    col.filterDurationTo ?? '',
    col.filterNumber ?? '',
    col.filterNumberTo ?? '',
    col.filterDate ?? '',
    col.filterDateTo ?? '',
    col.filterDateRelativeDays ?? '',
    Boolean(col.filterCuratedOnly),
    Boolean(col.filterNegated)
  ])

export function isLayoutOnlyColumnUpdate(
  previous: ISongsAreaColumn[],
  next: ISongsAreaColumn[]
): boolean {
  if (previous.length !== next.length) return false
  const prevMap = new Map(previous.map((col) => [col.key, columnDataSignature(col)]))
  if (prevMap.size !== next.length) return false
  for (const col of next) {
    if (prevMap.get(col.key) !== columnDataSignature(col)) return false
  }
  return true
}
