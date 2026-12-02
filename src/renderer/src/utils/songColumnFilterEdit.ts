import type { ISongsAreaColumn } from 'src/types/globals'
import { getKeyDisplayText, KEY_FILTER_PREFIX, parseSelectedKeyFilter } from '@shared/keyDisplay'
import { parseTagFilter, type FilterTag } from './tagFilter'
import { t } from '@renderer/utils/translate'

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
  numberTitle?: string
  numberPlaceholder?: string
  showCuratedOnly?: boolean
  initCuratedOnly?: boolean
}

export type ColumnFilterPayload =
  | { type: 'text'; text: string; excludeText: string; curatedOnly: boolean }
  | { type: 'duration'; op: FilterOp; duration: string; durationTo?: string }
  | { type: 'bpm' | 'number'; op: FilterOp; value: string; valueTo?: string }
  | { type: 'date'; op: FilterOp; date: string; dateTo?: string }
  | { type: 'keys'; keys: string[] }
  | { type: 'tags'; tags: FilterTag[] }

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
    numberTitle: numeric
      ? t(type === 'bpm' ? 'filters.filterByBpm' : `filters.filterBy.${column.key}`)
      : undefined,
    numberPlaceholder: numeric
      ? t(type === 'bpm' ? 'filters.bpmPlaceholder' : `filters.placeholder.${column.key}`)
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
    filterDateTo: undefined
  }
}

export function applyColumnFilter(
  column: ISongsAreaColumn,
  payload: ColumnFilterPayload
): ISongsAreaColumn {
  const next = clearColumnFilter(column)
  switch (payload.type) {
    case 'tags':
      next.filterActive = payload.tags.length > 0
      next.filterValue = next.filterActive ? JSON.stringify(payload.tags) : undefined
      break
    case 'keys':
      next.filterValue = payload.keys.length
        ? KEY_FILTER_PREFIX + payload.keys.join(',')
        : undefined
      next.filterActive = payload.keys.length > 0
      break
    case 'text':
      next.filterValue = payload.text || undefined
      next.filterExcludeValue = parseExcludeKeywords(payload.excludeText).length
        ? payload.excludeText
        : undefined
      next.filterCuratedOnly = payload.curatedOnly || undefined
      next.filterActive = Boolean(
        next.filterValue || next.filterExcludeValue || next.filterCuratedOnly
      )
      break
    case 'duration':
      next.filterOp = payload.op
      next.filterDuration = payload.duration || undefined
      next.filterDurationTo = payload.durationTo || undefined
      next.filterActive = Boolean(payload.duration || payload.durationTo)
      break
    case 'date':
      next.filterOp = payload.op
      next.filterDate = payload.date || undefined
      next.filterDateTo = payload.dateTo || undefined
      next.filterActive = Boolean(payload.date || payload.dateTo)
      break
    default:
      next.filterOp = payload.op
      next.filterNumber = payload.value || undefined
      next.filterNumberTo = payload.valueTo || undefined
      next.filterActive = Boolean(payload.value || payload.valueTo)
      break
  }
  return next
}

export function describeColumnFilter(column: ISongsAreaColumn, style: 'Classic' | 'Camelot') {
  if (column.filterType === 'tags')
    return parseTagFilter(column.filterValue)
      .map((tag) => tag.name)
      .join(' + ')
  const keys = column.key === 'key' ? parseSelectedKeyFilter(column.filterValue || '') : null
  if (keys) {
    return keys.map((key) => getKeyDisplayText(key, style)).join(', ')
  }
  const from = column.filterNumber || column.filterDuration || column.filterDate
  const to = column.filterNumberTo || column.filterDurationTo || column.filterDateTo
  if (from || to) {
    const op = column.filterOp
    return op === 'between' && from && to
      ? `${from}–${to}`
      : `${op === 'gte' || (!to && op === 'between') ? '≥ ' : op === 'lte' || !from ? '≤ ' : ''}${from || to}`
  }
  const parts = [column.filterValue, column.filterExcludeValue && `−${column.filterExcludeValue}`]
  if (column.filterCuratedOnly) parts.push(t('filters.onlyCuratedArtists'))
  return parts.filter(Boolean).join(' ')
}
