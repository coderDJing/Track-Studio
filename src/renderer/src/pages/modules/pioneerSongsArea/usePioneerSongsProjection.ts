import { normalizeCamelotKey, parseSelectedKeyFilter } from '@shared/keyDisplay'
import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import { watch, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import { useTagFilterMembership } from '@renderer/composables/useTagFilterMembership'
import { normalizeBpmDisplayScaled } from '@renderer/utils/bpm'
import { getKeyDisplayText, getKeySortText, isHarmonicMixCompatible } from '@shared/keyDisplay'
import { filterSongsByPlaylistSearch } from '@renderer/utils/playlistSongSearch'
import { normalizeAddedAtMs, matchTimestampByDateFilter } from '@shared/songAddedAt'
import { matchComparableByFilter } from '@shared/filterCompare'
import { planSongListMerge } from '@shared/playlistViewMerge'
import { createSongListItemComparator } from '@shared/songListItemCompare'
import { isWindowsPathPlatform } from '@shared/filePathComparison'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import { getPioneerHistoryId } from '@shared/pioneerUsbHistory'
import { isPlayHistorySessionNodeId } from '@shared/playHistory'
import { getSongListFieldRawValue } from '@renderer/utils/songListFieldDisplay'
import { filterSongColumns, filterSongsBySavedFilter } from '@renderer/utils/songListColumnFilters'
import { clearColumnFilter } from '@renderer/utils/songColumnFilterEdit'
import type { SavedSongFilter } from '@renderer/stores/savedSongFilters'
import type { RekordboxSourceKind } from '@shared/rekordboxSources'
import type { ExternalLibraryKind } from '@shared/externalLibrary'
import type {
  IPioneerPlaylistTrack,
  IRekordboxSourceKind,
  ISongInfo,
  ISongMemoryCue,
  ISongHotCue,
  ISongsAreaColumn
} from '../../../../../types/globals'

export type PioneerSongSnapshot = {
  filePath: string
  fileName: string
  fileFormat: string
  cover: null
  title: string | undefined
  artist: string | undefined
  album: string | undefined
  duration: string
  comment?: string
  genre: string | undefined
  label: string | undefined
  bitrate: number | undefined
  container: string | undefined
  key: string | undefined
  originalKey: string | undefined
  originalBpm: number | undefined
  energyScore: number | undefined
  energyAlgorithmVersion: number | undefined
  energyAnalysis: ISongInfo['energyAnalysis']
  hotCues: ISongHotCue[]
  memoryCues: ISongMemoryCue[]
}

type UsePioneerSongsProjectionParams = {
  originalTracks: ShallowRef<IPioneerPlaylistTrack[]>
  visibleSongs: Ref<ISongInfo[]>
  columnData: Ref<ISongsAreaColumn[]>
  savedFilterColumns?: ComputedRef<ISongsAreaColumn[] | undefined>
  savedFilterQuery?: ComputedRef<SavedSongFilter | undefined>
  getSavedPlaylistPath?: (id: number) => string | undefined
  setSavedFilterCount?: (count: number) => void
  selectedRowKeys: Ref<string[]>
  selectedSourceRootPath: ComputedRef<string>
  selectedSourceName: ComputedRef<string>
  selectedSourceKind: ComputedRef<IRekordboxSourceKind | ''>
  selectedLibraryType: ComputedRef<string>
  selectedExternalKind: ComputedRef<ExternalLibraryKind | null>
  isExternalSource: ComputedRef<boolean>
  getKeyDisplayStyle: () => string
  getSearchQuery?: () => string
  getCompatibleKey?: () => string | null
  getCurrentPlaybackListKey: () => string
  getPlayingSongListUUID: () => string
  setPlayingSongListData: (songs: ISongInfo[]) => void
  emitPioneerSongsAreaLog: (event: string, payload?: Record<string, unknown>) => void
}

const getSongField = (song: ISongInfo, key: string): unknown => getSongListFieldRawValue(song, key)

const normalizePath = (value: string) => rendererFilePathKey(String(value || ''))

const resolveFileNameAndFormat = (filePath: string) => {
  const baseName =
    String(filePath || '')
      .split(/[/\\]/)
      .pop() || ''
  const parts = baseName.split('.')
  const ext = parts.length > 1 ? parts.pop() || '' : ''
  return {
    fileName: baseName,
    fileFormat: ext ? ext.toUpperCase() : ''
  }
}

const zhCnNumericCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

const sortArrayByProperty = <T extends object>(
  array: T[],
  property: keyof T,
  order: 'asc' | 'desc'
) => {
  return [...array].sort((a, b) => {
    const valueA = String(a[property] || '')
    const valueB = String(b[property] || '')
    return order === 'asc'
      ? zhCnNumericCollator.compare(valueA, valueB)
      : zhCnNumericCollator.compare(valueB, valueA)
  })
}

const parseDurationToSeconds = (mmss: string): number => {
  if (!mmss || typeof mmss !== 'string') return NaN
  const parts = mmss.split(':')
  if (parts.length !== 2) return NaN
  const minutes = Number(parts[0])
  const seconds = Number(parts[1])
  if (Number.isNaN(minutes) || Number.isNaN(seconds)) return NaN
  return minutes * 60 + seconds
}

const parseNumberInput = (input: unknown): number => {
  if (input === null || input === undefined) return NaN
  if (typeof input === 'number') return Number.isFinite(input) ? input : NaN
  const raw = String(input || '').trim()
  if (!raw) return NaN
  const cleaned = raw.replace(/[^0-9.]/g, '')
  if (!cleaned) return NaN
  const parts = cleaned.split('.')
  const normalized = parts.length > 1 ? `${parts[0]}.${parts.slice(1).join('')}` : parts[0]
  const value = Number(normalized)
  return Number.isFinite(value) ? value : NaN
}

const parseComparableBpm = (input: unknown): number | null => {
  const numeric = parseNumberInput(input)
  if (Number.isNaN(numeric)) return null
  return normalizeBpmDisplayScaled(numeric)
}

const parseComparableNumber = (input: unknown): number | null => {
  const numeric = parseNumberInput(input)
  return Number.isNaN(numeric) ? null : numeric
}

const parseExcludeKeywords = (input: unknown): string[] => {
  if (input === null || input === undefined) return []
  const raw = String(input)
  if (!raw.trim()) return []
  return raw
    .split(/[,\n;\r，；、|]+/g)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
}

export const usePioneerSongsProjection = (params: UsePioneerSongsProjectionParams) => {
  const runtime = useRuntimeStore()
  const caseInsensitiveFilePath = isWindowsPathPlatform(
    runtime.setting.platform || runtime.platform
  )
  const comparator = createSongListItemComparator({
    caseInsensitiveFileName: caseInsensitiveFilePath,
    caseInsensitiveFilePath
  })
  const toSongInfo = (track: IPioneerPlaylistTrack, index: number): ISongInfo => ({
    filePath: track.filePath,
    fileName: track.fileName,
    fileFormat: track.fileFormat,
    cover: null,
    title:
      track.title ||
      (isPlayHistorySessionNodeId(track.playlistId) ||
      getPioneerHistoryId(track.playlistId) !== null
        ? track.fileName || t('pioneer.historyUnknownTrack')
        : track.title),
    artist: track.artist || undefined,
    album: track.album || undefined,
    duration: track.duration,
    comment: track.comment,
    genre: track.genre || undefined,
    label: track.label || undefined,
    bitrate: track.bitrate,
    container: track.container || undefined,
    key: track.key,
    bpm: track.bpm,
    beatGridMap: track.beatGridMap,
    rekordboxGridEntries: track.rekordboxGridEntries?.map((entry) => ({ ...entry })),
    beatGridSource: track.beatGridMap?.source,
    externalSourceName: params.selectedSourceName.value,
    timeBasisOffsetMs: track.timeBasisOffsetMs,
    hotCues: Array.isArray(track.hotCues) ? track.hotCues.map((cue) => ({ ...cue })) : [],
    memoryCues: Array.isArray(track.memoryCues) ? track.memoryCues.map((cue) => ({ ...cue })) : [],
    // External playlist entries do not receive Rekordbox's runtime track number.
    // Keep the display number one-based so the first entry does not collide with
    // the second entry's zero-based `entryIndex`.
    mixOrder: params.savedFilterColumns?.value
      ? index + 1
      : isPlayHistorySessionNodeId(track.playlistId)
        ? track.entryIndex
        : params.isExternalSource.value
          ? track.entryIndex + 1
          : track.entryIndex,
    ...(track.coverPath ? { pioneerCoverPath: track.coverPath } : {}),
    ...(params.isExternalSource.value
      ? {
          externalLibraryKind: params.selectedExternalKind.value || null,
          externalWaveformRootPath: params.selectedSourceRootPath.value || null
        }
      : {
          externalAnalyzePath: track.analyzePath || null,
          externalWaveformRootPath: params.selectedSourceRootPath.value || null,
          externalSourceKind: (params.selectedSourceKind.value || 'usb') as RekordboxSourceKind,
          pioneerCoverPath: track.coverPath || null,
          pioneerAnalyzePath:
            params.selectedSourceKind.value === 'usb' ? track.analyzePath || null : null,
          pioneerDeviceRootPath:
            params.selectedSourceKind.value === 'usb'
              ? params.selectedSourceRootPath.value || null
              : null,
          pioneerUsbSource:
            params.selectedSourceKind.value === 'usb' &&
            getPioneerHistoryId(track.playlistId) === null &&
            (params.selectedLibraryType.value === 'deviceLibrary' ||
              params.selectedLibraryType.value === 'oneLibrary' ||
              params.selectedLibraryType.value === 'engineLibrary')
              ? {
                  rootPath: params.selectedSourceRootPath.value,
                  libraryType: params.selectedLibraryType.value,
                  usbUuid:
                    params.selectedLibraryType.value === 'engineLibrary'
                      ? track.rowKey.split(':')[1]
                      : undefined,
                  trackId: track.trackId
                }
              : undefined
        }),
    mixtapeItemId: track.rowKey,
    originalPlaylistPath: params.getSavedPlaylistPath?.(track.playlistId),
    addedAtMs: normalizeAddedAtMs(track.dateAdded),
    fileMissing: track.fileMissing ?? false
  })

  const resolveTrackKey = (song: ISongInfo) => song.mixtapeItemId || song.filePath

  const resolveSelectedTracksByKeys = (keys: string[]) => {
    if (!keys.length) return []
    const selectedKeySet = new Set(keys)
    return params.visibleSongs.value.filter((song) => selectedKeySet.has(resolveTrackKey(song)))
  }

  const resolveSelectedTracks = (fallback?: ISongInfo) => {
    const selectedKeys = params.selectedRowKeys.value.length
      ? [...params.selectedRowKeys.value]
      : fallback
        ? [resolveTrackKey(fallback)]
        : []
    if (!selectedKeys.length) return []
    const tracks = resolveSelectedTracksByKeys(selectedKeys)
    if (tracks.length > 0) return tracks
    return fallback ? [fallback] : []
  }

  const buildSongSnapshot = (filePath: string, song: ISongInfo): PioneerSongSnapshot => {
    const meta = resolveFileNameAndFormat(filePath)
    return {
      filePath,
      fileName: meta.fileName,
      fileFormat: song.fileFormat || meta.fileFormat,
      cover: null,
      title: song.title ?? meta.fileName,
      artist: song.artist,
      album: song.album,
      duration: song.duration ?? '',
      comment: song.comment,
      genre: song.genre,
      label: song.label,
      bitrate: song.bitrate,
      container: song.container,
      key: song.key,
      originalKey: song.key,
      originalBpm: song.bpm,
      energyScore: song.energyScore,
      energyAlgorithmVersion: song.energyAlgorithmVersion,
      energyAnalysis: song.energyAnalysis,
      hotCues: Array.isArray(song.hotCues) ? song.hotCues.map((cue) => ({ ...cue })) : [],
      memoryCues: Array.isArray(song.memoryCues) ? song.memoryCues.map((cue) => ({ ...cue })) : []
    }
  }

  const tagMembership = useTagFilterMembership(
    () => params.originalTracks.value,
    () => [...params.columnData.value, ...(params.savedFilterColumns?.value ?? [])],
    () => runtime.libraryTree.uuid
  )
  let projectionRevision = 0

  const buildProjectedSongs = (tracks: IPioneerPlaylistTrack[]) => {
    let filtered = tracks.map(toSongInfo)
    const firstLayer = params.savedFilterColumns?.value
    const filterOptions = {
      keyStyle: (params.getKeyDisplayStyle() === 'Camelot' ? 'Camelot' : 'Classic') as
        'Camelot' | 'Classic',
      tagMembership: tagMembership.value,
      curatedArtists: runtime.curatedArtistFavorites
    }
    if (params.savedFilterQuery?.value && firstLayer) {
      filtered = filterSongsBySavedFilter(
        filtered,
        params.savedFilterQuery.value,
        firstLayer.map((column) => clearColumnFilter({ ...column })),
        filterOptions
      )
      params.setSavedFilterCount?.(filtered.length)
    } else if (firstLayer) {
      filtered = filterSongColumns(filtered, firstLayer, filterOptions)
      params.setSavedFilterCount?.(filtered.length)
    }
    filtered = filterSongsByPlaylistSearch(
      filtered,
      params.getSearchQuery?.() || '',
      params.columnData.value.map((col) => col.key),
      {
        keyDisplayStyle: params.getKeyDisplayStyle() === 'Camelot' ? 'Camelot' : 'Classic',
        isDesktopRekordboxSong: params.selectedSourceKind.value === 'desktop'
      }
    )
    const compatibleKey = params.getCompatibleKey?.()
    if (compatibleKey !== null && compatibleKey !== undefined) {
      filtered = filtered.filter((song) =>
        isHarmonicMixCompatible(compatibleKey, String(song.key || ''))
      )
    }
    if (firstLayer) {
      filtered = filterSongColumns(filtered, params.columnData.value, {
        keyStyle: params.getKeyDisplayStyle() === 'Camelot' ? 'Camelot' : 'Classic',
        tagMembership: tagMembership.value,
        curatedArtists: runtime.curatedArtistFavorites
      })
    }
    for (const col of firstLayer ? [] : params.columnData.value) {
      if (!col.filterActive) continue
      if (col.filterType === 'tags') {
        filtered = filterSongColumns(filtered, [col], { tagMembership: tagMembership.value })
        continue
      }
      const selectedKeys = col.key === 'key' ? parseSelectedKeyFilter(col.filterValue || '') : null
      if (selectedKeys !== null) {
        const selected = new Set(selectedKeys)
        filtered = filtered.filter((song) =>
          selected.has(normalizeCamelotKey(String(song.key || '')))
        )
        continue
      }
      if (col.filterType === 'text' && col.key) {
        const keyword = String(col.filterValue || '').toLowerCase()
        const excludeKeywords = parseExcludeKeywords(col.filterExcludeValue)
        const hasInclude = keyword.trim().length > 0
        const hasExclude = excludeKeywords.length > 0
        if (!hasInclude && !hasExclude) continue
        const isKeyColumn = col.key === 'key'
        const keyStyle = params.getKeyDisplayStyle() === 'Camelot' ? 'Camelot' : 'Classic'
        filtered = filtered.filter((song) => {
          const rawValue = String(getSongField(song, col.key) ?? '')
          const displayValue = isKeyColumn ? getKeyDisplayText(rawValue, keyStyle) : rawValue
          const value = displayValue.toLowerCase()
          if (hasInclude && !value.includes(keyword)) return false
          if (hasExclude && excludeKeywords.some((item) => value.includes(item))) return false
          return true
        })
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
        filtered = filtered.filter((song) => {
          const duration = parseDurationToSeconds(String(song.duration ?? ''))
          if (Number.isNaN(duration)) return false
          return matchComparableByFilter(
            duration,
            col.filterOp,
            target !== null && Number.isNaN(target) ? null : target,
            targetTo !== null && Number.isNaN(targetTo) ? null : targetTo
          )
        })
      } else if (
        col.filterType === 'bpm' &&
        col.filterOp &&
        (col.filterOp === 'between'
          ? Boolean(col.filterNumber || col.filterNumberTo)
          : Boolean(col.filterNumber))
      ) {
        const target = parseComparableBpm(col.filterNumber)
        const targetTo = col.filterOp === 'between' ? parseComparableBpm(col.filterNumberTo) : null
        filtered = filtered.filter((song) => {
          const bpm = parseComparableBpm(song.bpm)
          if (bpm === null) return false
          return matchComparableByFilter(bpm, col.filterOp, target, targetTo)
        })
      } else if (
        col.filterType === 'number' &&
        col.filterOp &&
        (col.filterOp === 'between'
          ? Boolean(col.filterNumber || col.filterNumberTo)
          : Boolean(col.filterNumber))
      ) {
        const target = parseComparableNumber(col.filterNumber)
        const targetTo =
          col.filterOp === 'between' ? parseComparableNumber(col.filterNumberTo) : null
        filtered = filtered.filter((song) => {
          const value = parseComparableNumber(getSongField(song, col.key))
          if (value === null) return false
          return matchComparableByFilter(value, col.filterOp, target, targetTo)
        })
      } else if (
        col.filterType === 'date' &&
        col.filterOp &&
        (col.filterOp === 'between'
          ? Boolean(col.filterDate || col.filterDateTo)
          : Boolean(col.filterDate))
      ) {
        filtered = filtered.filter((song) =>
          matchTimestampByDateFilter(song.addedAtMs, col.filterOp, col.filterDate, col.filterDateTo)
        )
      }
    }

    const sortedCol = params.columnData.value.find((col) => col.order)
    if (sortedCol?.order) {
      if (sortedCol.key === 'index') {
        filtered = [...filtered].sort((a, b) => {
          const valueA = Number(a.mixOrder) || 0
          const valueB = Number(b.mixOrder) || 0
          return sortedCol.order === 'asc' ? valueA - valueB : valueB - valueA
        })
      } else if (sortedCol.key === 'key') {
        const style = params.getKeyDisplayStyle() === 'Camelot' ? 'Camelot' : 'Classic'
        const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
        filtered = [...filtered].sort((a, b) => {
          const valueA = getKeySortText(String(a.key || ''), style)
          const valueB = getKeySortText(String(b.key || ''), style)
          return sortedCol.order === 'asc'
            ? collator.compare(valueA, valueB)
            : collator.compare(valueB, valueA)
        })
      } else if (sortedCol.key === 'addedAtMs') {
        filtered = [...filtered].sort((a, b) => {
          const valueA = Number(a.addedAtMs)
          const valueB = Number(b.addedAtMs)
          const validA = Number.isFinite(valueA)
          const validB = Number.isFinite(valueB)
          if (!validA && !validB) return 0
          if (!validA) return 1
          if (!validB) return -1
          return sortedCol.order === 'asc' ? valueA - valueB : valueB - valueA
        })
      } else if (sortedCol.filterType === 'number') {
        filtered = [...filtered].sort((a, b) => {
          const valueA = Number(getSongField(a, sortedCol.key))
          const valueB = Number(getSongField(b, sortedCol.key))
          const validA = Number.isFinite(valueA)
          const validB = Number.isFinite(valueB)
          if (!validA && !validB) return 0
          if (!validA) return 1
          if (!validB) return -1
          return sortedCol.order === 'asc' ? valueA - valueB : valueB - valueA
        })
      } else {
        filtered = sortArrayByProperty(filtered, sortedCol.key as keyof ISongInfo, sortedCol.order)
      }
    }

    return filtered
  }

  const applyFiltersAndSortingMerged = async (tracks: IPioneerPlaylistTrack[]) => {
    const revision = ++projectionRevision
    const playbackListKey = params.getCurrentPlaybackListKey()
    const filtered = buildProjectedSongs(tracks)
    const merged = await planSongListMerge({
      current: params.visibleSongs.value,
      next: filtered,
      comparator
    })
    if (
      revision !== projectionRevision ||
      playbackListKey !== params.getCurrentPlaybackListKey() ||
      !merged.changed
    )
      return false
    params.visibleSongs.value = merged.items
    if (
      params.getCurrentPlaybackListKey() &&
      params.getPlayingSongListUUID() === params.getCurrentPlaybackListKey()
    ) {
      params.setPlayingSongListData([...merged.items])
    }
    return true
  }

  const applyFiltersAndSorting = async (reason = 'unspecified') => {
    const changed = await applyFiltersAndSortingMerged(params.originalTracks.value)
    if (!changed) return
    const filtered = params.visibleSongs.value
    const beforeCount = params.originalTracks.value.length

    params.emitPioneerSongsAreaLog('apply-filters-and-sorting', {
      reason,
      beforeCount,
      afterCount: filtered.length,
      selectedRowCount: params.selectedRowKeys.value.length,
      filters: params.columnData.value
        .filter((col) => !!col.filterActive)
        .map((col) => ({
          key: col.key,
          filterType: col.filterType || '',
          filterOp: col.filterOp || '',
          filterValue: col.filterValue || '',
          filterExcludeValue: col.filterExcludeValue || '',
          filterDuration: col.filterDuration || '',
          filterDurationTo: col.filterDurationTo || '',
          filterNumber: col.filterNumber || '',
          filterNumberTo: col.filterNumberTo || '',
          filterDate: col.filterDate || '',
          filterDateTo: col.filterDateTo || ''
        })),
      firstOriginalTracks: params.originalTracks.value.slice(0, 5).map((track) => ({
        rowKey: track.rowKey,
        title: track.title,
        filePath: track.filePath
      })),
      firstVisibleSongs: filtered.slice(0, 5).map((song) => ({
        rowKey: song.mixtapeItemId || song.filePath,
        title: song.title,
        filePath: song.filePath
      }))
    })
  }

  watch(tagMembership, async () => {
    if (await applyFiltersAndSortingMerged(params.originalTracks.value)) {
      const visible = new Set(params.visibleSongs.value.map(resolveTrackKey))
      if (params.selectedRowKeys.value.some((key) => !visible.has(key)))
        params.selectedRowKeys.value = params.selectedRowKeys.value.filter((key) =>
          visible.has(key)
        )
    }
  })

  return {
    applyFiltersAndSorting,
    applyFiltersAndSortingMerged,
    buildSongSnapshot,
    normalizePath,
    resolveSelectedTracks,
    resolveSelectedTracksByKeys,
    resolveTrackKey
  }
}
