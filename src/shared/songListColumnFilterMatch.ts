import type { ISongInfo, ISongsAreaColumn } from '../types/globals'
import type { CollectionHealthQuality } from './collectionHealth'
import { normalizeCamelotKey, parseSelectedKeyFilter, getKeyDisplayText } from './keyDisplay'
import { normalizeArtistName, splitArtistNames } from './artistNames'
import { hasSongHotCues } from './hotCues'
import { hasSongMemoryCues } from './memoryCues'
import { resolveSongBeatGridV2BpmFilterValues } from './songBeatGridMapV2'
import { matchTimestampByDateFilter, normalizeAddedAtMs } from './songAddedAt'
import { parseSongDurationSeconds } from './songDuration'
import { matchComparableByFilter } from './filterCompare'
import {
  normalizeTrackColorId,
  normalizeTrackRating,
  parseTrackColorFilter
} from './trackAttributes'
import { getSongEnergyAnalysisScore, hasUsableSongEnergyAnalysis } from './songEnergy'

export type FilterTag = { id: string; name: string }
export type TagMembership = ReadonlyMap<string, readonly string[]>

export function parseTagFilter(value?: string): FilterTag[] {
  if (!value) return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed)
      ? parsed.filter(
          (tag): tag is FilterTag => typeof tag?.id === 'string' && typeof tag.name === 'string'
        )
      : []
  } catch {
    return []
  }
}

const BPM_INTERNAL_DECIMALS = 6
const BPM_DISPLAY_DECIMALS = 2
const BPM_DISPLAY_SCALE = 10 ** BPM_DISPLAY_DECIMALS

const normalizePositiveBpm = (value: unknown): number | null => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric <= 0) return null
  return Number(numeric.toFixed(BPM_INTERNAL_DECIMALS))
}

export const normalizeBpmDisplayScaled = (value: unknown): number | null => {
  const normalized = normalizePositiveBpm(value)
  if (normalized === null) return null

  const [integerPartRaw, fractionPartRaw = ''] = normalized
    .toFixed(BPM_INTERNAL_DECIMALS)
    .split('.')
  const integerPart = Number(integerPartRaw)
  const fractionPart = fractionPartRaw.padEnd(BPM_INTERNAL_DECIMALS, '0')
  const preservedDigits = Number(fractionPart.slice(0, BPM_DISPLAY_DECIMALS) || '0')
  const thirdDigit = Number(fractionPart.charAt(BPM_DISPLAY_DECIMALS) || '0')

  let scaled = integerPart * BPM_DISPLAY_SCALE + preservedDigits
  if (thirdDigit >= 6) {
    scaled += 1
  }
  return scaled
}

export const getSongListFieldRawValue = (song: ISongInfo, colKey: string): unknown => {
  if (colKey === 'energyScore') {
    return hasUsableSongEnergyAnalysis(song) ? song.energyScore : undefined
  }
  if (colKey === 'rating') {
    return normalizeTrackRating(song.rating)
  }
  if (colKey === 'color') {
    return normalizeTrackColorId(song.colorId)
  }
  return getSongEnergyAnalysisScore(song.energyAnalysis, colKey) ?? song[colKey as keyof ISongInfo]
}

export type SharedSongColumnFilterOptions = {
  keyStyle?: 'Camelot' | 'Classic'
  curatedArtists?: Array<{ name: string }>
  tagMembership?: TagMembership
  /** null 为未检测，undefined 为尚未加载，后者也不应命中反向条件。 */
  qualityForPath?: (filePath: string) => CollectionHealthQuality | null | undefined
  /** 相对日期计算锚点；测试可注入固定时刻 */
  nowMs?: number
  getOriginalPlaylistDisplay?: (song: ISongInfo) => string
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

export const getSharedSavedFilterTrackKey = (song: ISongInfo) =>
  song.mixtapeItemId || song.setItemId || song.filePath

/**
 * 与普通歌单及智能歌单共用的列筛选匹配引擎（主进程计数与 renderer 列表共用，确保结果一致）。
 */
export function filterSongColumnsShared(
  songs: ISongInfo[],
  columns: ISongsAreaColumn[],
  options: SharedSongColumnFilterOptions = {}
): ISongInfo[] {
  let filtered = songs
  const nowMs = options.nowMs ?? Date.now()
  const resolveOriginalPlaylist =
    options.getOriginalPlaylistDisplay ??
    ((song: ISongInfo) => String(song.originalPlaylistPath || ''))

  for (const col of columns) {
    if (!col.filterActive) continue
    const before = filtered
    if (col.filterType === 'quality') {
      const value = col.filterValue
      if (!value) continue
      filtered = before.filter((song) => {
        const quality = options.qualityForPath?.(song.filePath)
        if (quality === undefined) return false
        const matches =
          quality === null
            ? value === 'unchecked'
            : quality.overall === value ||
              quality.checks.some((check) => check.verdict === 'fail' && check.kind === value)
        return col.filterNegated ? !matches : matches
      })
      continue
    }
    if (col.filterType === 'noCues') {
      filtered = before.filter((song) => {
        const hasCues = hasSongHotCues(song.hotCues) || hasSongMemoryCues(song.memoryCues)
        return col.filterNegated ? hasCues : !hasCues
      })
      continue
    }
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
            ? resolveOriginalPlaylist(song)
            : String(getSongListFieldRawValue(song, col.key) ?? '')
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
      const target = col.filterDuration ? parseSongDurationSeconds(col.filterDuration) : null
      const targetTo =
        col.filterOp === 'between' && col.filterDurationTo
          ? parseSongDurationSeconds(col.filterDurationTo)
          : null
      filtered = applyNegation(
        before,
        before.filter((song) => {
          const duration = parseSongDurationSeconds(song.duration)
          return (
            duration !== null && matchComparableByFilter(duration, col.filterOp, target, targetTo)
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
          const value = parseComparableNumber(getSongListFieldRawValue(song, col.key))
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

export function filterSongsByColumnGroupsShared(
  songs: ISongInfo[],
  groups: ISongsAreaColumn[][],
  options: SharedSongColumnFilterOptions = {},
  getTrackKey: (song: ISongInfo) => string = getSharedSavedFilterTrackKey
): ISongInfo[] {
  if (!groups.length) return songs
  if (groups.length === 1) {
    return filterSongColumnsShared(songs, groups[0], options)
  }
  const seen = new Set<string>()
  const out: ISongInfo[] = []
  for (const groupColumns of groups) {
    const matched = filterSongColumnsShared(songs, groupColumns, options)
    for (const song of matched) {
      const key = getTrackKey(song)
      if (seen.has(key)) continue
      seen.add(key)
      out.push(song)
    }
  }
  return out
}

export function countSongsByColumnGroupsShared(
  songs: ISongInfo[],
  groups: ISongsAreaColumn[][],
  options: SharedSongColumnFilterOptions = {},
  getTrackKey: (song: ISongInfo) => string = getSharedSavedFilterTrackKey
): number {
  return filterSongsByColumnGroupsShared(songs, groups, options, getTrackKey).length
}
