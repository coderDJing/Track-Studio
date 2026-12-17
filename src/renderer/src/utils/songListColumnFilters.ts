import { parseTagFilter, type TagMembership } from './tagFilter'
import type { ISongInfo, ISongsAreaColumn } from 'src/types/globals'
import { normalizeCamelotKey, parseSelectedKeyFilter, getKeyDisplayText } from '@shared/keyDisplay'
import { normalizeArtistName, splitArtistNames } from '@shared/artistNames'
import { normalizeBpmDisplayScaled } from './bpm'
import { resolveSongBeatGridV2BpmFilterValues } from '@shared/songBeatGridMapV2'
import { matchTimestampByDateFilter, normalizeAddedAtMs } from '@shared/songAddedAt'
import { matchComparableByFilter } from '@shared/filterCompare'
import {
  normalizeTrackColorId,
  normalizeTrackRating,
  parseTrackColorFilter
} from '@shared/trackAttributes'
import { getOriginalPlaylistDisplay } from './recycleBinDisplay'
import { getSongListFieldRawValue as getSongField } from './songListFieldDisplay'
import {
  applySavedColumnFilters,
  getSavedFilterGroups,
  getSavedFilterTrackKey,
  type SavedFilterQuery
} from '@renderer/stores/savedSongFilters'

function parseDurationToSeconds(raw: string): number {
  if (!raw || typeof raw !== 'string') return NaN
  const parts = raw.trim().split(':')
  if (parts.length !== 2 && parts.length !== 3) return NaN
  if (parts.some((part) => !part.trim())) return NaN
  const nums = parts.map((part) => Number(part))
  if (nums.some((value) => !Number.isFinite(value) || value < 0)) return NaN
  if (nums.length === 3) {
    return nums[0] * 3600 + nums[1] * 60 + nums[2]
  }
  return nums[0] * 60 + nums[1]
}

function parseNumberInput(input: unknown): number {
  if (input === null || input === undefined) return NaN
  if (typeof input === 'number') {
    return Number.isFinite(input) ? input : NaN
  }
  const raw = String(input || '').trim()
  if (!raw) return NaN
  const cleaned = raw.replace(/[^0-9.]/g, '')
  if (!cleaned) return NaN
  const parts = cleaned.split('.')
  const normalized = parts.length > 1 ? `${parts[0]}.${parts.slice(1).join('')}` : parts[0]
  const num = Number(normalized)
  return Number.isFinite(num) ? num : NaN
}

function parseComparableBpm(input: unknown): number | null {
  const numeric = parseNumberInput(input)
  if (Number.isNaN(numeric)) return null
  return normalizeBpmDisplayScaled(numeric)
}

function parseComparableNumber(input: unknown): number | null {
  const numeric = parseNumberInput(input)
  return Number.isNaN(numeric) ? null : numeric
}

function parseExcludeKeywords(input: unknown): string[] {
  if (input === null || input === undefined) return []
  const raw = String(input)
  if (!raw.trim()) return []
  return raw
    .split(/[,\n;\r，；、|]+/g)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
}

/** The same filter engine is used by ordinary playlists and safe read-only cloud rows. */
export type SongColumnFilterOptions = {
  keyStyle?: 'Camelot' | 'Classic'
  curatedArtists?: Array<{ name: string }>
  tagMembership?: TagMembership
  /** 相对日期计算锚点；测试可注入固定时刻 */
  nowMs?: number
}

function applyNegation<T>(before: T[], matched: T[], negated?: boolean): T[] {
  if (!negated) return matched
  const pass = new Set(matched)
  return before.filter((item) => !pass.has(item))
}

function matchRelativeAddedAt(timestampMs: unknown, relativeDays: number, nowMs: number): boolean {
  if (!(relativeDays > 0)) return false
  const value = normalizeAddedAtMs(timestampMs)
  if (value === undefined) return false
  const startMs = nowMs - relativeDays * 24 * 60 * 60 * 1000
  return value >= startMs && value <= nowMs
}

export function filterSongColumns(
  songs: ISongInfo[],
  columns: ISongsAreaColumn[],
  options: SongColumnFilterOptions = {}
) {
  let filtered = songs
  const nowMs = options.nowMs ?? Date.now()
  for (const col of columns) {
    if (!col.filterActive) continue
    const before = filtered
    if (col.filterType === 'tags') {
      const required = parseTagFilter(col.filterValue)
      filtered = applyNegation(
        before,
        before.filter(
          (song) =>
            required.length > 0 &&
            required.every((tag) => options.tagMembership?.get(song.filePath)?.includes(tag.id))
        ),
        col.filterNegated
      )
      continue
    }
    if (col.filterType === 'color') {
      const selectedColors = parseTrackColorFilter(col.filterValue)
      if (!selectedColors.length) continue
      const selectedSet = new Set<number>(selectedColors)
      filtered = applyNegation(
        before,
        before.filter((song) => selectedSet.has(normalizeTrackColorId(song.colorId))),
        col.filterNegated
      )
      continue
    }
    if (
      col.filterType === 'rating' &&
      col.filterOp &&
      (col.filterOp === 'between'
        ? Boolean(col.filterNumber || col.filterNumberTo)
        : Boolean(col.filterNumber))
    ) {
      const target = parseComparableNumber(col.filterNumber)
      const targetTo = col.filterOp === 'between' ? parseComparableNumber(col.filterNumberTo) : null
      filtered = applyNegation(
        before,
        before.filter((song) =>
          matchComparableByFilter(normalizeTrackRating(song.rating), col.filterOp, target, targetTo)
        ),
        col.filterNegated
      )
      continue
    }
    const selectedKeys = col.key === 'key' ? parseSelectedKeyFilter(col.filterValue || '') : null
    if (selectedKeys !== null) {
      const selected = new Set(selectedKeys)
      filtered = applyNegation(
        before,
        before.filter((song) => selected.has(normalizeCamelotKey(String(song.key || '')))),
        col.filterNegated
      )
      continue
    }
    if (col.filterType === 'text' && col.key) {
      const keyword = String(col.filterValue || '').toLowerCase()
      const excludeKeywords = parseExcludeKeywords(col.filterExcludeValue)
      const hasInclude = keyword.trim().length > 0
      const hasExclude = excludeKeywords.length > 0
      const hasCuratedOnly = !!col.filterCuratedOnly
      if (!hasInclude && !hasExclude && !hasCuratedOnly) continue
      const isKeyColumn = col.key === 'key'
      const isOriginalPlaylist = col.key === 'originalPlaylistPath'
      const keyStyle = options.keyStyle || 'Classic'
      let nextFiltered = before
      if (hasInclude || hasExclude) {
        const textMatched = before.filter((song) => {
          const rawValue = isOriginalPlaylist
            ? getOriginalPlaylistDisplay(song)
            : String(getSongField(song, col.key) ?? '')
          const displayValue = isKeyColumn ? getKeyDisplayText(rawValue, keyStyle) : rawValue
          const value = displayValue.toLowerCase()
          if (hasInclude && !value.includes(keyword)) return false
          if (hasExclude && excludeKeywords.some((kw) => value.includes(kw))) return false
          return true
        })
        nextFiltered = applyNegation(before, textMatched, col.filterNegated)
        if (hasCuratedOnly && col.key === 'artist') {
          const curatedNames = new Set(
            (options.curatedArtists || []).map((a) => normalizeArtistName(a.name))
          )
          nextFiltered = nextFiltered.filter((song) => {
            const artistNames = splitArtistNames(song.artist)
            return artistNames.some((name) => curatedNames.has(normalizeArtistName(name)))
          })
        }
      } else if (hasCuratedOnly && col.key === 'artist') {
        const curatedNames = new Set(
          (options.curatedArtists || []).map((a) => normalizeArtistName(a.name))
        )
        const curatedMatched = before.filter((song) => {
          const artistNames = splitArtistNames(song.artist)
          return artistNames.some((name) => curatedNames.has(normalizeArtistName(name)))
        })
        nextFiltered = applyNegation(before, curatedMatched, col.filterNegated)
      }
      filtered = nextFiltered
    } else if (
      col.filterType === 'duration' &&
      col.filterOp &&
      (col.filterOp === 'between'
        ? Boolean(col.filterDuration || col.filterDurationTo)
        : Boolean(col.filterDuration))
    ) {
      const target = col.filterDuration ? parseDurationToSeconds(col.filterDuration) : null
      const targetTo =
        col.filterOp === 'between' && col.filterDurationTo
          ? parseDurationToSeconds(col.filterDurationTo)
          : null
      filtered = applyNegation(
        before,
        before.filter((song) => {
          const dur = parseDurationToSeconds(String(song.duration ?? ''))
          if (Number.isNaN(dur)) return false
          return matchComparableByFilter(
            dur,
            col.filterOp,
            target !== null && Number.isNaN(target) ? null : target,
            targetTo !== null && Number.isNaN(targetTo) ? null : targetTo
          )
        }),
        col.filterNegated
      )
    } else if (
      col.filterType === 'bpm' &&
      col.filterOp &&
      (col.filterOp === 'between'
        ? Boolean(col.filterNumber || col.filterNumberTo)
        : Boolean(col.filterNumber))
    ) {
      const target = parseComparableBpm(col.filterNumber)
      const targetTo = col.filterOp === 'between' ? parseComparableBpm(col.filterNumberTo) : null
      filtered = applyNegation(
        before,
        before.filter((song) => {
          const bpmValues = resolveSongBeatGridV2BpmFilterValues(song.beatGridMap, song.bpm)
          if (!bpmValues.length) return false
          return bpmValues.some((bpmValue) => {
            const bpm = parseComparableBpm(bpmValue)
            if (bpm === null) return false
            return matchComparableByFilter(bpm, col.filterOp, target, targetTo)
          })
        }),
        col.filterNegated
      )
    } else if (
      col.filterType === 'number' &&
      col.filterOp &&
      (col.filterOp === 'between'
        ? Boolean(col.filterNumber || col.filterNumberTo)
        : Boolean(col.filterNumber))
    ) {
      const target = parseComparableNumber(col.filterNumber)
      const targetTo = col.filterOp === 'between' ? parseComparableNumber(col.filterNumberTo) : null
      filtered = applyNegation(
        before,
        before.filter((song) => {
          const value = parseComparableNumber(getSongField(song, col.key))
          if (value === null) return false
          return matchComparableByFilter(value, col.filterOp, target, targetTo)
        }),
        col.filterNegated
      )
    } else if (col.filterType === 'date') {
      const relativeDays = Number(col.filterDateRelativeDays)
      if (Number.isFinite(relativeDays) && relativeDays > 0) {
        filtered = applyNegation(
          before,
          before.filter((song) => matchRelativeAddedAt(song.addedAtMs, relativeDays, nowMs)),
          col.filterNegated
        )
      } else if (
        col.filterOp &&
        (col.filterOp === 'between'
          ? Boolean(col.filterDate || col.filterDateTo)
          : Boolean(col.filterDate))
      ) {
        filtered = applyNegation(
          before,
          before.filter((song) =>
            matchTimestampByDateFilter(
              song.addedAtMs,
              col.filterOp,
              col.filterDate,
              col.filterDateTo
            )
          ),
          col.filterNegated
        )
      }
    }
  }

  return filtered
}

/** 智能歌单多组规则：组内 AND，组间 OR，按曲目键去重并保留首次出现顺序。 */
export function filterSongsBySavedFilter(
  songs: ISongInfo[],
  query: Pick<SavedFilterQuery, 'filters' | 'groups'> | undefined | null,
  baseColumns: ISongsAreaColumn[],
  options: SongColumnFilterOptions = {}
) {
  const groups = getSavedFilterGroups(query)
  if (!groups.length) return songs
  if (groups.length === 1) {
    return filterSongColumns(
      songs,
      applySavedColumnFilters(baseColumns, groups[0].filters, false),
      options
    )
  }
  const seen = new Set<string>()
  const out: ISongInfo[] = []
  for (const group of groups) {
    const matched = filterSongColumns(
      songs,
      applySavedColumnFilters(baseColumns, group.filters, false),
      options
    )
    for (const song of matched) {
      const key = getSavedFilterTrackKey(song)
      if (seen.has(key)) continue
      seen.add(key)
      out.push(song)
    }
  }
  return out
}
