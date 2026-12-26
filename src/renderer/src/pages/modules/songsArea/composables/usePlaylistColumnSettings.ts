import type { ISongsAreaColumn } from 'src/types/globals'
import { computed, onScopeDispose, ref, watch, type ComputedRef } from 'vue'
import type {
  ISongsAreaPaneRuntimeState,
  SongsAreaColumnMode,
  useRuntimeStore
} from '@renderer/stores/runtime'
import {
  isPlaylistViewNode,
  usePlaylistViewSettingsStore
} from '@renderer/stores/playlistViewSettings'
import libraryUtils from '@renderer/utils/libraryUtils'
import {
  applySavedColumnFilters,
  captureColumnFilters,
  type SavedSongFilter
} from '@renderer/stores/savedSongFilters'
import {
  cloneSongColumns,
  normalizeSongColumns,
  resolveSavedFilterLayout
} from './songColumnStorage'

interface PlaylistColumnSettingsParams {
  runtime: ReturnType<typeof useRuntimeStore>
  songsAreaState: ISongsAreaPaneRuntimeState
  columnMode: ComputedRef<SongsAreaColumnMode>
  shouldPersistToLocalStorage: () => boolean
  onSettingsChange: () => void
  savedFilterQuery?: ComputedRef<SavedSongFilter | undefined>
  externalScope?: {
    libraryUuid: ComputedRef<string>
    canCustomize: ComputedRef<boolean>
    project?: (columns: ISongsAreaColumn[]) => ISongsAreaColumn[]
    mergeShared?: (columns: ISongsAreaColumn[], shared: ISongsAreaColumn[]) => ISongsAreaColumn[]
  }
}

export const usePlaylistColumnSettings = (params: PlaylistColumnSettingsParams) => {
  const { runtime, songsAreaState, columnMode, onSettingsChange } = params
  const store = usePlaylistViewSettingsStore()
  const libraryUuid = params.externalScope?.libraryUuid ?? computed(() => runtime.libraryTree.uuid)
  const savedViewScope = computed(() => params.savedFilterQuery?.value?.scope)
  const savedLayoutFamily = computed(() =>
    resolveSavedFilterLayout(params.savedFilterQuery?.value?.sourceLibrary)
  )
  const isSingleSavedPlaylist = computed(() => {
    const query = params.savedFilterQuery?.value
    return (
      query?.scope === 'selection' &&
      query.targets.length === 1 &&
      query.targets[0].kind === 'playlist'
    )
  })
  const canCustomize =
    params.externalScope?.canCustomize ??
    computed(
      () =>
        !!libraryUuid.value &&
        (!!savedViewScope.value ||
          Boolean(songsAreaState.djPlaylist) ||
          isPlaylistViewNode(libraryUtils.getLibraryTreeByUUID(songsAreaState.songListUUID)))
    )
  const playlistSettings = computed(() =>
    canCustomize.value
      ? store.getPlaylist(
          libraryUuid.value,
          songsAreaState.songListUUID,
          runtime.setting.persistSongFilters
        )
      : undefined
  )
  const independentSettings = computed({
    get: () => playlistSettings.value?.enabled === true,
    set: (enabled: boolean) => {
      if (!canCustomize.value) return
      store.setIndependent(
        libraryUuid.value,
        songsAreaState.songListUUID,
        columnMode.value,
        enabled,
        songsAreaState.compatibleKeyOnly,
        runtime.setting.persistSongFilters
      )
    }
  })
  const independentSettingsHint = computed(() => {
    if (!canCustomize.value) return ''
    if (savedViewScope.value) {
      return independentSettings.value
        ? 'savedFilters.independentOnHint'
        : 'savedFilters.independentOffHint'
    }
    const netease = columnMode.value === 'netease'
    if (independentSettings.value) {
      return netease
        ? 'tracks.independentListSettingsOnHintNetease'
        : 'tracks.independentListSettingsOnHint'
    }
    return netease
      ? 'tracks.independentListSettingsOffHintNetease'
      : 'tracks.independentListSettingsOffHint'
  })
  const viewSettings = computed(() =>
    savedViewScope.value || independentSettings.value ? playlistSettings.value : undefined
  )
  const savedLayout = computed(() =>
    independentSettings.value && playlistSettings.value?.columns.length
      ? playlistSettings.value.columns
      : store.getSavedFilterSharedColumns(
          runtime.setting.persistSongFilters,
          savedLayoutFamily.value
        )
  )
  const visibleSavedLayout = computed(() =>
    savedLayoutFamily.value === 'local' && isSingleSavedPlaylist.value
      ? savedLayout.value.filter(({ key }) => key !== 'originalPlaylistPath')
      : savedLayout.value
  )
  const effectiveColumns = computed(() => {
    if (savedViewScope.value) {
      return applySavedColumnFilters(
        visibleSavedLayout.value,
        playlistSettings.value?.savedColumnFilters ?? [],
        false
      )
    }
    const columns =
      viewSettings.value?.columns ??
      store.getSharedColumns(columnMode.value, runtime.setting.persistSongFilters)
    if (songsAreaState.djPlaylist) return columns.filter((col) => col.key !== 'audioQuality')
    return params.externalScope?.project?.(columns) ?? columns
  })
  const columnData = ref(cloneSongColumns(effectiveColumns.value))
  let applyingSettings = false
  let restoringPlaylist = false
  let restoreGeneration = 0
  onScopeDispose(() => {
    restoreGeneration += 1
  })
  let sharedCompatibleKeyOnly = songsAreaState.compatibleKeyOnly
  if (viewSettings.value) {
    songsAreaState.compatibleKeyOnly = viewSettings.value.compatibleKeyOnly
  }

  watch(
    () => ({
      libraryUuid: libraryUuid.value,
      uuid: songsAreaState.songListUUID,
      mode: columnMode.value,
      independent: Boolean(viewSettings.value),
      columns: effectiveColumns.value,
      compatible: viewSettings.value?.compatibleKeyOnly
    }),
    (next, previous) => {
      const switched =
        next.uuid !== previous.uuid ||
        next.libraryUuid !== previous.libraryUuid ||
        next.mode !== previous.mode
      applyingSettings = true
      try {
        if (switched) {
          sharedCompatibleKeyOnly = false
          restoringPlaylist = true
          const generation = ++restoreGeneration
          // 分栏状态复制会依次赋值 UUID 和兼容开关，等整次复制完成再恢复歌单设置。
          // 这期间禁止把临时的 false 写回独立配置。
          queueMicrotask(() => {
            if (generation !== restoreGeneration) return
            applyingSettings = true
            try {
              songsAreaState.compatibleKeyOnly = viewSettings.value?.compatibleKeyOnly ?? false
            } finally {
              applyingSettings = false
              restoringPlaylist = false
            }
          })
        } else if (next.independent && !previous.independent) {
          sharedCompatibleKeyOnly = songsAreaState.compatibleKeyOnly
        }
        const compatible = next.independent
          ? next.compatible === true
          : switched || previous.independent
            ? sharedCompatibleKeyOnly
            : songsAreaState.compatibleKeyOnly
        const columnsChanged = JSON.stringify(columnData.value) !== JSON.stringify(next.columns)
        const compatibleChanged = songsAreaState.compatibleKeyOnly !== compatible
        if (columnsChanged) columnData.value = cloneSongColumns(next.columns)
        if (compatibleChanged) songsAreaState.compatibleKeyOnly = compatible
        if (!switched && (columnsChanged || compatibleChanged)) onSettingsChange()
      } finally {
        applyingSettings = false
      }
    },
    { flush: 'sync' }
  )

  watch(
    () => songsAreaState.compatibleKeyOnly,
    (compatible) => {
      if (applyingSettings || restoringPlaylist) return
      if (savedViewScope.value) {
        persistSavedView()
        return
      }
      if (!independentSettings.value) return
      store.updatePlaylist(
        libraryUuid.value,
        songsAreaState.songListUUID,
        columnData.value,
        compatible
      )
    },
    { flush: 'sync' }
  )

  function persistSavedView(layout?: ISongsAreaColumn[]) {
    const independent = independentSettings.value
    store.updateSavedFilterView(
      libraryUuid.value,
      songsAreaState.songListUUID,
      captureColumnFilters(columnData.value),
      songsAreaState.compatibleKeyOnly,
      runtime.setting.persistSongFilters,
      independent ? layout : undefined
    )
    if (layout && !independent)
      store.updateSavedFilterSharedColumns(layout, savedLayoutFamily.value)
  }

  function mergeSharedLayout(columns: ISongsAreaColumn[]) {
    if (!songsAreaState.djPlaylist && !params.externalScope?.mergeShared) return columns
    const shared = store.getSharedColumns(columnMode.value, runtime.setting.persistSongFilters)
    if (params.externalScope?.mergeShared) return params.externalScope.mergeShared(columns, shared)
    // 外部 DJ 歌单与本地歌单共用布局，但不能覆盖本地的音质列和筛选。
    const index = shared.findIndex((col) => col.key === 'audioQuality')
    if (index < 0) return columns
    const quality = shared[index]
    const merged = [...columns]
    merged.splice(
      index,
      0,
      columns.some((col) => col.order) ? { ...quality, order: undefined } : quality
    )
    return merged
  }

  const persistColumnData = () => {
    if (restoringPlaylist || !params.shouldPersistToLocalStorage()) return
    if (savedViewScope.value) {
      const updated = applySavedColumnFilters(columnData.value, [], false)
      const layoutChanged = JSON.stringify(updated) !== JSON.stringify(visibleSavedLayout.value)
      let nextLayout: ISongsAreaColumn[] | undefined
      if (layoutChanged) {
        // 单歌单范围不显示来源列，仍保留它的布局。改用可见列排序时，清掉来源列的旧排序。
        const hasVisibleSort = updated.some(({ order }) => !!order)
        const defaults = savedLayout.value.map((column) =>
          column.key === 'originalPlaylistPath' && hasVisibleSort
            ? { ...column, order: undefined }
            : column
        )
        nextLayout = normalizeSongColumns(updated, 'default', false, defaults)
      }
      persistSavedView(nextLayout)
      return
    }
    if (independentSettings.value) {
      store.updatePlaylist(
        libraryUuid.value,
        songsAreaState.songListUUID,
        columnData.value,
        songsAreaState.compatibleKeyOnly
      )
    } else {
      const merged = mergeSharedLayout(columnData.value)
      songsAreaState.columnCacheByMode[columnMode.value] = cloneSongColumns(columnData.value)
      store.updateSharedColumns(columnMode.value, merged)
    }
  }

  const resetToSharedSettings = () => {
    store.resetPlaylist(
      libraryUuid.value,
      songsAreaState.songListUUID,
      runtime.setting.persistSongFilters,
      sharedCompatibleKeyOnly
    )
  }

  return {
    columnData,
    persistColumnData,
    independentSettings,
    independentSettingsHint,
    resetToSharedSettings
  }
}
