import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import {
  createAuditionViewQueue,
  isDetachedAuditionQueue
} from '@renderer/utils/playbackQueueSnapshot'
import { useTagFilterMembership } from '@renderer/composables/useTagFilterMembership'
import { useCachedAudioQuality } from '@renderer/composables/useCachedAudioQuality'
import { qualityOutcomes } from '@renderer/utils/songAudioQuality'
import { sortSongColumns } from '@renderer/utils/songListColumnSort'
import { filterSongColumns, filterSongsBySavedFilter } from '@renderer/utils/songListColumnFilters'
import { clearColumnFilter, isLayoutOnlyColumnUpdate } from '@renderer/utils/songColumnFilterEdit'
import { computed, ref, toRaw, watch, type ComputedRef, type ShallowRef } from 'vue'
import type { ISongInfo, ISongsAreaColumn } from '../../../../../../types/globals'
import type {
  ISongsAreaPaneRuntimeState,
  SongsAreaColumnMode,
  useRuntimeStore
} from '@renderer/stores/runtime'
import { getKeySortText, isHarmonicMixCompatible } from '@shared/keyDisplay'
import { useHarmonicReferenceKey } from '@renderer/composables/useHarmonicReferenceKey'
import { getOriginalPlaylistDisplay } from '@renderer/utils/recycleBinDisplay'
import { resolveSongBeatGridV2BpmSortValue } from '@shared/songBeatGridMapV2'
import { compareTrackAttributeForSort } from '@shared/trackAttributes'
import libraryUtils from '@renderer/utils/libraryUtils'
import { getSongListFieldRawValue } from '@renderer/utils/songListFieldDisplay'
import { filterSongsByPlaylistSearch } from '@renderer/utils/playlistSongSearch'
import {
  getSavedFilterTrackKey,
  hasCueFilter,
  type SavedSongFilter
} from '@renderer/stores/savedSongFilters'
import { usePlaylistColumnSettings } from './usePlaylistColumnSettings'
import { visibleSetItems } from './setItemRemoval'
import { getNeteaseDownloadStatusRank } from '@renderer/utils/neteaseDownloadStatus'

const zhCnNumericCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
export {
  buildSongsAreaDefaultColumns,
  getSongsAreaMinWidthByKey,
  SONGS_AREA_MIXTAPE_STORAGE_KEY
} from './songColumnStorage'
import { isDefaultLikeColumnMode, resolveSongsAreaColumnMode } from './songColumnStorage'

interface UseSongsAreaColumnsParams {
  runtime: ReturnType<typeof useRuntimeStore>
  songsAreaState: ISongsAreaPaneRuntimeState
  originalSongInfoArr: ShallowRef<ISongInfo[]>
  shouldPersistToLocalStorage: () => boolean
  importSubset?: ComputedRef<ReadonlySet<string> | null>
  savedFilterQuery?: ComputedRef<SavedSongFilter | undefined>
  savedFilterColumns?: ComputedRef<ISongsAreaColumn[]>
  externalScope?: Parameters<typeof usePlaylistColumnSettings>[0]['externalScope']
  downloadStatusRank?: (song: ISongInfo) => number | null
}

export function useSongsAreaColumns(params: UseSongsAreaColumnsParams) {
  const { runtime, songsAreaState, originalSongInfoArr } = params
  const filtersByCues = computed(() => hasCueFilter(params.savedFilterQuery?.value))
  const harmonicReferenceKey = useHarmonicReferenceKey(runtime)
  const compatibleKeyFilterActive = computed(
    () => songsAreaState.compatibleKeyOnly && runtime.mainWindowBrowseMode !== 'browser'
  )

  const getSongField = (song: ISongInfo, key: string): unknown =>
    getSongListFieldRawValue(song, key)

  const isMixtapeView = computed(
    () => libraryUtils.getLibraryTreeByUUID(songsAreaState.songListUUID)?.type === 'mixtapeList'
  )
  const isSetView = computed(
    () => libraryUtils.getLibraryTreeByUUID(songsAreaState.songListUUID)?.type === 'setList'
  )
  const columnMode = computed<SongsAreaColumnMode>(() =>
    resolveSongsAreaColumnMode(
      songsAreaState.songListUUID,
      isMixtapeView.value
        ? 'mixtapeList'
        : libraryUtils.getLibraryTreeByUUID(songsAreaState.songListUUID)?.type
    )
  )
  const canUsePlaylistTrackNumberForIndex = computed(() => {
    if (columnMode.value !== 'default') return false
    if (isSetView.value) return true
    const dirPath = String(
      libraryUtils.findDirPathByUuid(songsAreaState.songListUUID) || ''
    ).replace(/\\/g, '/')
    return (
      dirPath === 'library/FilterLibrary' ||
      dirPath.startsWith('library/FilterLibrary/') ||
      dirPath === 'library/CuratedLibrary' ||
      dirPath.startsWith('library/CuratedLibrary/')
    )
  })

  const {
    columnData,
    persistColumnData,
    resetToSharedSettings,
    independentSettings,
    independentSettingsHint
  } = usePlaylistColumnSettings({ ...params, columnMode, onSettingsChange: applyChangedSettings })

  function getViewPlaybackQueue() {
    const rows = songsAreaState.songInfoArr
    if (songsAreaState.songListUUID !== EXTERNAL_PLAYLIST_UUID) return rows
    const fixedOrder =
      Boolean(songsAreaState.searchQuery.trim()) ||
      compatibleKeyFilterActive.value ||
      columnData.value.some(
        (col) => col.filterActive || (col.order && !(col.key === 'index' && col.order === 'asc'))
      )
    return createAuditionViewQueue(rows, fixedOrder)
  }

  function syncPlayingQueueToColumns() {
    const playing = runtime.playingData
    if (playing.playingSongListUUID !== songsAreaState.songListUUID) return
    if (
      playing.playingSongListUUID === EXTERNAL_PLAYLIST_UUID &&
      isDetachedAuditionQueue(playing.playingSongListData)
    )
      return
    playing.playingSongListData = getViewPlaybackQueue()
  }

  const tagMembership = useTagFilterMembership(
    () => originalSongInfoArr.value,
    () => [...columnData.value, ...(params.savedFilterColumns?.value ?? [])],
    () => runtime.libraryTree.uuid
  )
  const qualityAffectsRows = computed(
    () =>
      columnData.value.some(
        (col) => col.key === 'audioQuality' && (col.filterActive || col.order)
      ) ||
      !!params.savedFilterColumns?.value.some(
        (col) => col.key === 'audioQuality' && col.filterActive
      )
  )
  const qualityForPath = useCachedAudioQuality(
    () => originalSongInfoArr.value,
    () =>
      columnMode.value === 'default' &&
      (qualityAffectsRows.value ||
        columnData.value.some((col) => col.key === 'audioQuality' && col.show)),
    () => runtime.libraryTree.uuid,
    () => {
      if (!qualityAffectsRows.value) return
      const previous = songsAreaState.songInfoArr
      applyFiltersAndSorting()
      if (previous !== songsAreaState.songInfoArr) syncPlayingQueueToColumns()
    }
  )
  if (params.importSubset)
    watch([() => songsAreaState.songListUUID, params.importSubset], ([uuid], [previousUuid]) => {
      if (uuid === previousUuid) applyChangedSettings()
    })
  watch(tagMembership, applyChangedSettings)
  function applyChangedSettings() {
    applyFiltersAndSorting()
    trimHiddenSelection()
    syncPlayingQueueToColumns()
  }

  function trimHiddenSelection() {
    const selected = songsAreaState.selectedSongFilePath
    if (!selected.length) return
    const visible = new Set(songsAreaState.songInfoArr.map(getSongSelectionKey))
    if (selected.some((key) => !visible.has(key))) {
      songsAreaState.selectedSongFilePath = selected.filter((key) => visible.has(key))
    }
  }

  function getSongSelectionKey(song: ISongInfo) {
    if (params.savedFilterQuery?.value) return getSavedFilterTrackKey(song)
    if (isMixtapeView.value) return song.mixtapeItemId || song.filePath
    return song.setItemId || song.filePath
  }

  // --- 根据列筛选过滤并按当前排序排序 ---
  const applyVisibleSongs = (rows: ISongInfo[]) => {
    const songs = visibleSetItems(songsAreaState.songListUUID, rows)
    const current = songsAreaState.songInfoArr
    if (
      current.length === songs.length &&
      current.every((song, index) => toRaw(song) === toRaw(songs[index]))
    ) {
      return
    }
    songsAreaState.songInfoArr = songs
    if (filtersByCues.value) trimHiddenSelection()
  }

  function applyFiltersAndSorting() {
    const keyStyle = runtime.setting.keyDisplayStyle === 'Camelot' ? 'Camelot' : 'Classic'
    const columnFilterOptions: Parameters<typeof filterSongColumns>[2] = {
      keyStyle,
      tagMembership: tagMembership.value,
      qualityForPath,
      curatedArtists: runtime.curatedArtistFavorites
    }
    const subset = params.importSubset?.value
    let filtered = subset
      ? originalSongInfoArr.value.filter((song) => subset.has(rendererFilePathKey(song.filePath)))
      : [...originalSongInfoArr.value]
    if (params.savedFilterQuery?.value && params.savedFilterColumns) {
      filtered = filterSongsBySavedFilter(
        filtered,
        params.savedFilterQuery.value,
        params.savedFilterColumns.value.map((column) => clearColumnFilter({ ...column })),
        columnFilterOptions
      )
    }
    if (songsAreaState.totalSongCount !== filtered.length) {
      songsAreaState.totalSongCount = filtered.length
    }
    filtered = filterSongsByPlaylistSearch(
      filtered,
      songsAreaState.searchQuery,
      columnData.value.map((col) => col.key),
      {
        keyDisplayStyle: keyStyle,
        isDesktopRekordboxSong: false
      }
    )
    if (compatibleKeyFilterActive.value) {
      filtered = filtered.filter((song) =>
        isHarmonicMixCompatible(harmonicReferenceKey.value, String(song.key || ''))
      )
    }
    filtered = filterSongColumns(filtered, columnData.value, columnFilterOptions)

    if (columnMode.value === 'mixtape') {
      applyVisibleSongs(filtered)
      return
    }

    const sortedCol = columnData.value.find((c) => c.order)
    if (sortedCol) {
      if (sortedCol.key === 'index') {
        if (canUsePlaylistTrackNumberForIndex.value) {
          filtered = [...filtered].sort((a, b) => {
            const valueA =
              typeof a.playlistTrackNumber === 'number' && Number.isFinite(a.playlistTrackNumber)
                ? a.playlistTrackNumber
                : Number.MAX_SAFE_INTEGER
            const valueB =
              typeof b.playlistTrackNumber === 'number' && Number.isFinite(b.playlistTrackNumber)
                ? b.playlistTrackNumber
                : Number.MAX_SAFE_INTEGER
            if (valueA === valueB) {
              return zhCnNumericCollator.compare(String(a.filePath || ''), String(b.filePath || ''))
            }
            return sortedCol.order === 'asc' ? valueA - valueB : valueB - valueA
          })
        } else if (sortedCol.order === 'desc') {
          filtered = [...filtered].reverse()
        }
      } else if (sortedCol.key === 'key') {
        const style = runtime.setting.keyDisplayStyle === 'Camelot' ? 'Camelot' : 'Classic'
        const collator = zhCnNumericCollator
        filtered = [...filtered].sort((a, b) => {
          const valueA = getKeySortText(String(a.key || ''), style)
          const valueB = getKeySortText(String(b.key || ''), style)
          const emptyA = valueA.trim() === ''
          const emptyB = valueB.trim() === ''
          if (emptyA && emptyB) return 0
          if (emptyA) return 1
          if (emptyB) return -1
          return sortedCol.order === 'asc'
            ? collator.compare(valueA, valueB)
            : collator.compare(valueB, valueA)
        })
      } else if (sortedCol.key === 'deletedAtMs' || sortedCol.key === 'addedAtMs') {
        filtered = [...filtered].sort((a, b) => {
          const valueA = Number(sortedCol.key === 'deletedAtMs' ? a.deletedAtMs : a.addedAtMs)
          const valueB = Number(sortedCol.key === 'deletedAtMs' ? b.deletedAtMs : b.addedAtMs)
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
      } else if (sortedCol.key === 'bpm') {
        filtered = [...filtered].sort((a, b) => {
          const valueA = resolveSongBeatGridV2BpmSortValue(a.beatGridMap, a.bpm)
          const valueB = resolveSongBeatGridV2BpmSortValue(b.beatGridMap, b.bpm)
          const validA = valueA !== null
          const validB = valueB !== null
          if (!validA && !validB) return 0
          if (!validA) return 1
          if (!validB) return -1
          return sortedCol.order === 'asc' ? valueA - valueB : valueB - valueA
        })
      } else if (sortedCol.key === 'audioQuality') {
        const direction = sortedCol.order === 'asc' ? 1 : -1
        const ranks = new Map(
          filtered.map((song) => {
            const quality = qualityForPath(song.filePath)
            return [
              song,
              quality === undefined
                ? undefined
                : qualityOutcomes.indexOf(quality?.overall ?? 'unchecked')
            ]
          })
        )
        filtered = [...filtered].sort((a, b) => {
          const left = ranks.get(a)
          const right = ranks.get(b)
          if (left === undefined || right === undefined)
            return Number(left === undefined) - Number(right === undefined)
          return (left - right) * direction
        })
      } else if (sortedCol.key === 'neteaseDownloadStatus') {
        const getDownloadStatusRank = params.downloadStatusRank || getNeteaseDownloadStatusRank
        filtered = [...filtered].sort((a, b) => {
          const valueA = getDownloadStatusRank(a)
          const valueB = getDownloadStatusRank(b)
          const validA = valueA !== null
          const validB = valueB !== null
          if (!validA && !validB) return 0
          if (!validA) return 1
          if (!validB) return -1
          return sortedCol.order === 'asc' ? valueA - valueB : valueB - valueA
        })
      } else if (sortedCol.key === 'originalPlaylistPath') {
        const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
        filtered = [...filtered].sort((a, b) => {
          const valueA = getOriginalPlaylistDisplay(a).trim()
          const valueB = getOriginalPlaylistDisplay(b).trim()
          const emptyA = valueA === ''
          const emptyB = valueB === ''
          if (emptyA && emptyB) return 0
          if (emptyA) return 1
          if (emptyB) return -1
          return sortedCol.order === 'asc'
            ? collator.compare(valueA, valueB)
            : collator.compare(valueB, valueA)
        })
      } else {
        filtered = sortSongColumns(
          filtered,
          [sortedCol],
          runtime.setting.keyDisplayStyle === 'Camelot' ? 'Camelot' : 'Classic'
        )
      }
    }

    // SET 和 Mixtape 可有多条记录指向同一文件。
    const seen = new Set<string>()
    filtered = filtered.filter((item) => {
      const key = getSongSelectionKey(item)
      if (!key) return false
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })

    applyVisibleSongs(filtered)
  }

  const shouldApplyFiltersAndSortingForSongChange = (fields: string[]) => {
    if (!Array.isArray(fields) || fields.length === 0) return false
    const isCueField = (field: string) => field === 'hotCues' || field === 'memoryCues'
    if (fields.every(isCueField)) return filtersByCues.value
    if (filtersByCues.value && fields.some(isCueField)) return true
    if (songsAreaState.searchQuery.trim()) return true
    if (compatibleKeyFilterActive.value && fields.includes('key')) return true
    if (columnMode.value === 'mixtape') return false
    const fieldSet = new Set(fields.filter(Boolean))
    if (!fieldSet.size) return false
    const definitionConditions = params.savedFilterQuery?.value
      ? params.savedFilterColumns?.value
          .filter((col) => col.filterActive)
          .map((col) => ({ ...col, order: undefined })) || []
      : []
    return [...columnData.value, ...definitionConditions].some((col) => {
      if (col.order) {
        if (col.key === 'index') return fieldSet.has('playlistTrackNumber')
        if (col.key === 'key') return fieldSet.has('key')
        if (col.key === 'bpm') return fieldSet.has('bpm') || fieldSet.has('beatGridMap')
        if (col.key === 'color') return fieldSet.has('color') || fieldSet.has('colorId')
        if (fieldSet.has(String(col.key || ''))) return true
        return fieldSet.has('energyAnalysis') && col.key !== 'energyScore'
      }
      if (!col.filterActive) return false
      if (col.filterType === 'bpm') return fieldSet.has('bpm') || fieldSet.has('beatGridMap')
      if (col.filterType === 'rating') return fieldSet.has('rating')
      if (col.filterType === 'color') return fieldSet.has('color') || fieldSet.has('colorId')
      if (col.filterType === 'number') {
        if (fieldSet.has(String(col.key || ''))) return true
        return fieldSet.has('energyAnalysis') && col.key !== 'energyScore'
      }
      if (col.filterType === 'date') return fieldSet.has('addedAtMs')
      if (col.filterType === 'text' || col.filterType === 'duration') return fieldSet.has(col.key)
      return false
    })
  }

  // --- 列更新 ---
  const handleColumnsUpdate = (newColumns: ISongsAreaColumn[]) => {
    const layoutOnly = isLayoutOnlyColumnUpdate(columnData.value, newColumns)
    columnData.value = newColumns
    persistColumnData()
    if (layoutOnly) return
    applyChangedSettings()
  }

  const clearAllActiveFilters = () => {
    if (songsAreaState.searchQuery) {
      songsAreaState.searchQuery = ''
    }
    if (songsAreaState.compatibleKeyOnly) {
      songsAreaState.compatibleKeyOnly = false
    }
    if (columnData.value.some((col) => col.filterActive)) {
      handleColumnsUpdate(columnData.value.map((col) => clearColumnFilter({ ...col })))
    }
  }

  watch(
    () =>
      [
        songsAreaState.songListUUID,
        params.savedFilterQuery?.value?.filters,
        params.savedFilterQuery?.value?.groups
      ] as const,
    ([id, filters, groups], previous) => {
      const [previousId, previousFilters, previousGroups] = previous || []
      if (id === previousId && (filters !== previousFilters || groups !== previousGroups)) {
        applyChangedSettings()
      }
    }
  )

  watch(
    () => songsAreaState.searchQuery,
    () => {
      applyFiltersAndSorting()
      songsAreaState.selectedSongFilePath.length = 0
    }
  )

  watch([compatibleKeyFilterActive, harmonicReferenceKey], ([active], [wasActive]) => {
    if (!active && !wasActive) return
    applyFiltersAndSorting()
    if (active !== wasActive) {
      songsAreaState.selectedSongFilePath.length = 0
    } else {
      trimHiddenSelection()
    }
  })

  watch(
    () => runtime.setting.keyDisplayStyle,
    () => {
      const sortedCol = columnData.value.find((c) => c.order)
      const hasKeyFilter = columnData.value.some((c) => c.key === 'key' && c.filterActive)
      if (sortedCol?.key === 'key' || hasKeyFilter || songsAreaState.searchQuery.trim()) {
        applyFiltersAndSorting()
      }
    }
  )

  // --- 右键菜单与可见性切换 ---
  const colRightClickMenuShow = ref(false)
  const triggeringColContextEvent = ref<MouseEvent | null>(null)
  const contextmenuEvent = (event: MouseEvent) => {
    triggeringColContextEvent.value = event
    colRightClickMenuShow.value = true
  }

  const handleToggleColumnVisibility = (columnKey: string) => {
    const columnIndex = columnData.value.findIndex((col) => col.key === columnKey)
    if (columnIndex !== -1) {
      const newColumns = columnData.value.map((col, index) => {
        if (index === columnIndex) {
          return { ...col, show: !col.show }
        }
        return col
      })
      columnData.value = newColumns
      persistColumnData()
    }
  }

  // --- 列头排序点击 ---
  const colMenuClick = (col: ISongsAreaColumn) => {
    if (columnMode.value === 'mixtape') return
    if (col.key === 'cover' || col.key === 'waveformPreview' || col.key === 'myTags') return
    if (col.key === 'index' && !isDefaultLikeColumnMode(columnMode.value)) return

    const newColumnData = columnData.value.map((item) => {
      if (item.key !== col.key) {
        return { ...item, order: undefined }
      }
      const newOrderForItem = item.order === 'asc' ? 'desc' : item.order === 'desc' ? 'asc' : 'asc'
      return { ...item, order: newOrderForItem as 'asc' | 'desc' }
    })
    columnData.value = newColumnData.map((c) =>
      c.key === 'cover' ? { ...c, order: undefined } : c
    )
    persistColumnData()
    applyFiltersAndSorting()

    syncPlayingQueueToColumns()
  }

  const columnDataArr = computed(() => columnData.value.filter((item) => item.show))

  const totalColumnsWidth = computed(() => {
    if (!columnDataArr.value || columnDataArr.value.length === 0) return 0
    return columnDataArr.value.reduce((sum, col) => sum + (col.width || 0), 0)
  })

  return {
    getViewPlaybackQueue,
    compatibleKeyFilterActive,
    columnData,
    columnDataArr,
    totalColumnsWidth,
    colRightClickMenuShow,
    triggeringColContextEvent,
    contextmenuEvent,
    handleToggleColumnVisibility,
    handleColumnsUpdate,
    clearAllActiveFilters,
    colMenuClick,
    applyFiltersAndSorting,
    shouldApplyFiltersAndSortingForSongChange,
    persistColumnData,
    resetToSharedSettings,
    independentSettings,
    independentSettingsHint,
    columnMode
  }
}
