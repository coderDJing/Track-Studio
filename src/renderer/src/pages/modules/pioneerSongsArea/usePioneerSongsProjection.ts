import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import { onScopeDispose, watch, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import { compareTrackAttributeForSort } from '@shared/trackAttributes'
import {
  patchPioneerTrackWithAttributeUpdate,
  subscribeTrackAttributesUpdated
} from '@renderer/utils/trackAttributesEdit'
import { useTagFilterMembership } from '@renderer/composables/useTagFilterMembership'
import { getKeySortText, isHarmonicMixCompatible } from '@shared/keyDisplay'
import { filterSongsByPlaylistSearch } from '@renderer/utils/playlistSongSearch'
import { normalizeAddedAtMs } from '@shared/songAddedAt'
import { planSongListMerge } from '@shared/playlistViewMerge'
import { createSongListItemComparator } from '@shared/songListItemCompare'
import { isWindowsPathPlatform } from '@shared/filePathComparison'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import { getPioneerHistoryId } from '@shared/pioneerUsbHistory'
import { isPlayHistorySessionNodeId } from '@shared/playHistory'
import { getSongListFieldRawValue } from '@renderer/utils/songListFieldDisplay'
import { filterSongColumns, filterSongsBySavedFilter } from '@renderer/utils/songListColumnFilters'
import { sortSongColumns } from '@renderer/utils/songListColumnSort'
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
  rating?: number
  colorId?: number
  colorName?: string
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
    ...(track.rating ? { rating: track.rating } : {}),
    ...(track.colorId ? { colorId: track.colorId } : {}),
    ...(track.colorName ? { colorName: track.colorName } : {}),
    genre: track.genre || undefined,
    label: track.label || undefined,
    bitrate: track.bitrate,
    container: track.container || undefined,
    key: track.key,
    bpm: track.bpm,
    beatGridMap: track.beatGridMap,
    rekordboxGridEntries: track.rekordboxGridEntries?.map((entry) => ({ ...entry })),
    beatGridSource: track.beatGridMap?.source,
    ...(track.frkbAnalysis
      ? {
          frkbAnalysis: track.frkbAnalysis,
          energyScore: track.energyScore,
          energyAlgorithmVersion: track.energyAlgorithmVersion,
          energyAnalysis: track.energyAnalysis,
          energySourceGridSignature: track.energySourceGridSignature,
          songStructure: track.songStructure,
          structureAttempt: track.structureAttempt
        }
      : {}),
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
      ...(song.rating ? { rating: song.rating } : {}),
      ...(song.colorId ? { colorId: song.colorId } : {}),
      ...(song.colorName ? { colorName: song.colorName } : {}),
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
    filtered = filterSongColumns(filtered, params.columnData.value, {
      keyStyle: params.getKeyDisplayStyle() === 'Camelot' ? 'Camelot' : 'Classic',
      tagMembership: tagMembership.value,
      curatedArtists: runtime.curatedArtistFavorites
    })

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
      } else if (sortedCol.key === 'duration') {
        filtered = sortSongColumns(filtered, [sortedCol])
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
      } else if (sortedCol.key === 'rating' || sortedCol.key === 'color') {
        const direction = sortedCol.order === 'desc' ? 'desc' : 'asc'
        const kind = sortedCol.key === 'rating' ? 'rating' : 'color'
        filtered = [...filtered].sort((a, b) =>
          compareTrackAttributeForSort(
            kind === 'rating' ? a.rating : a.colorId,
            kind === 'rating' ? b.rating : b.colorId,
            direction,
            kind
          )
        )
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

  const unsubscribeTrackAttributes = subscribeTrackAttributesUpdated((updates) => {
    const rootPath = params.selectedSourceRootPath.value
    if (!rootPath || !params.originalTracks.value.length) return
    let changed = false
    const nextTracks = params.originalTracks.value.map((track) => {
      let current = track
      for (const update of updates) {
        current = patchPioneerTrackWithAttributeUpdate(current, rootPath, update)
      }
      if (current !== track) changed = true
      return current
    })
    if (!changed) return
    params.originalTracks.value = nextTracks
    void applyFiltersAndSortingMerged(nextTracks).then((mergedChanged) => {
      if (!mergedChanged) return
      const visible = new Set(params.visibleSongs.value.map(resolveTrackKey))
      if (params.selectedRowKeys.value.some((key) => !visible.has(key))) {
        params.selectedRowKeys.value = params.selectedRowKeys.value.filter((key) =>
          visible.has(key)
        )
      }
    })
  })
  onScopeDispose(unsubscribeTrackAttributes)

  return {
    toSongInfo,
    applyFiltersAndSorting,
    applyFiltersAndSortingMerged,
    buildSongSnapshot,
    normalizePath,
    resolveSelectedTracks,
    resolveSelectedTracksByKeys,
    resolveTrackKey
  }
}
