import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import {
  applySavedColumnFilters,
  flattenSavedFilterFilters,
  getSavedFilterTrackKey,
  getSavedFilterScopeOptions,
  isSavedSongFilterUuid,
  resolveSavedFilterTargets,
  useSavedSongFiltersStore
} from '@renderer/stores/savedSongFilters'
import rightClickMenu from '@renderer/components/rightClickMenu'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import { buildSongsAreaDefaultColumns } from './songColumnStorage'
import { loadSavedFilterTracks, type SavedFilterSource } from './savedFilterTracks'

export function useSavedFilterPane(
  runtime: ReturnType<typeof useRuntimeStore>,
  pane: ISongsAreaPaneRuntimeState
) {
  const store = useSavedSongFiltersStore()
  const active = computed(() => isSavedSongFilterUuid(pane.songListUUID))
  const query = computed(() =>
    active.value ? store.get(runtime.libraryTree.uuid, pane.songListUUID) : undefined
  )
  const baseColumns = buildSongsAreaDefaultColumns('default')
  const definitionColumns = computed(() =>
    applySavedColumnFilters(baseColumns, flattenSavedFilterFilters(query.value))
  )
  const loadError = ref(false)
  const sourceChanging = ref(false)
  const scopeOptions = computed(() =>
    query.value ? getSavedFilterScopeOptions(runtime.libraryTree, query.value.sourceLibrary) : []
  )
  const selected = computed(() =>
    resolveSavedFilterTargets(query.value?.targets ?? [], scopeOptions.value)
  )
  const sources = computed<SavedFilterSource[]>(() => {
    const currentQuery = query.value
    if (!currentQuery) return []
    const { folders, playlists } = selected.value
    return scopeOptions.value.flatMap((option) => {
      const { uuid, ancestorUuids, label } = option
      if (option.kind !== 'playlist') return []
      if (
        currentQuery.scope === 'selection' &&
        !playlists.has(uuid) &&
        !ancestorUuids.some((ancestor) => folders.has(ancestor))
      )
        return []
      const path = libraryUtils.findDirPathByUuid(uuid)
      if (currentQuery.sourceLibrary === 'MixtapeLibrary') {
        return [{ uuid, path, projectLabel: label }]
      }
      return path || currentQuery.sourceLibrary === 'SetLibrary' ? [{ uuid, path }] : []
    })
  })
  const missingScopeCount = computed(() =>
    query.value?.scope === 'selection' && !runtime.libraryTreeLoading
      ? selected.value.missing.length
      : 0
  )
  const sourceMissing = computed(() => missingScopeCount.value > 0)
  const emptyState = computed(() => {
    if (loadError.value) return { title: t('savedFilters.loadError'), hint: '' }
    if (sourceMissing.value) {
      return {
        title: t('savedFilters.unavailableTargets', { count: missingScopeCount.value }),
        hint: ''
      }
    }
    if (
      query.value?.scope === 'selection' &&
      !sourceMissing.value &&
      selected.value.folders.size &&
      !sources.value.length
    ) {
      return { title: t('savedFilters.emptyFolder'), hint: '' }
    }
  })

  const identity = computed(() =>
    JSON.stringify([runtime.libraryTree.uuid, pane.songListUUID, query.value?.sourceLibrary])
  )
  const sourceKey = computed(() => JSON.stringify([identity.value, sources.value]))
  const sourceRevision = ref(0)
  watch(
    sourceKey,
    () => {
      sourceRevision.value++
    },
    { flush: 'sync' }
  )
  onScopeDispose(() => {
    sourceRevision.value++
  })

  async function load(isCurrent: () => boolean): Promise<ISongInfo[] | null> {
    const sourceLibrary = query.value?.sourceLibrary
    if (!sourceLibrary) return []
    const revisionAtStart = sourceRevision.value
    const valid = () => isCurrent() && sourceRevision.value === revisionAtStart
    try {
      const tracks = await loadSavedFilterTracks(sources.value, valid, sourceLibrary)
      if (!valid()) return null
      loadError.value = false
      sourceChanging.value = false
      return tracks
    } catch (error) {
      if (!valid()) return null
      loadError.value = true
      throw error
    }
  }

  async function showTrackMenu(
    event: MouseEvent,
    song: ISongInfo,
    addTo: (target: 'SetLibrary' | 'MixtapeLibrary') => void
  ) {
    if (sourceChanging.value) return
    const rowKey = getSavedFilterTrackKey(song)
    if (!pane.selectedSongFilePath.includes(rowKey)) {
      pane.selectedSongFilePath = [rowKey]
    }
    const revisionAtOpen = sourceRevision.value
    const isCurrent = () => sourceRevision.value === revisionAtOpen && !sourceChanging.value
    const isMixtape = query.value?.sourceLibrary === 'MixtapeLibrary'
    const addAction = isMixtape ? 'library.addToMixtape' : 'library.addToSet'
    const result = await rightClickMenu({
      menuArr: [
        ...(isMixtape ? [[{ menuName: 'savedFilters.locateInMixtape' as const }]] : []),
        [{ menuName: addAction }],
        [{ menuName: 'library.viewSetLocations' }],
        [{ menuName: 'tracks.showInFileExplorer' }]
      ],
      clickEvent: event
    })
    if (result === 'cancel' || !isCurrent()) return
    if (result.menuName === 'library.viewSetLocations') {
      const { default: showSetTrackLocations } =
        await import('@renderer/components/setTrackLocationsDialog')
      if (isCurrent()) showSetTrackLocations(song)
    } else if (result.menuName === addAction) {
      addTo(isMixtape ? 'MixtapeLibrary' : 'SetLibrary')
    } else if (result.menuName === 'savedFilters.locateInMixtape') {
      const playlistId = song.savedFilterSourceUuid
      if (!playlistId || !song.mixtapeItemId) return
      const project = libraryUtils.getLibraryTreeByUUID(playlistId)
      if (project?.type !== 'mixtapeList') return
      window.electron.ipcRenderer.send('mixtape:open', {
        playlistId,
        playlistPath: libraryUtils.findDirPathByUuid(playlistId),
        playlistName: project.dirName,
        focusItemId: song.mixtapeItemId
      })
    } else {
      window.electron.ipcRenderer.send('show-item-in-folder', song.filePath)
    }
  }

  watch(
    identity,
    () => {
      loadError.value = false
      sourceChanging.value = false
    },
    { flush: 'sync' }
  )

  function bindRefresh(
    open: (options?: { background?: boolean }) => Promise<void>,
    requesting: Ref<boolean>
  ) {
    let timer: ReturnType<typeof setTimeout> | undefined
    let pending: string | undefined
    let running = false
    let disposed = false
    const drain = async () => {
      if (running || requesting.value) return
      running = true
      try {
        while (pending && !disposed && !requesting.value) {
          const requested = pending
          pending = undefined
          if (active.value && requested === identity.value) await open({ background: true })
        }
      } finally {
        running = false
      }
    }
    const queue = () => {
      if (!active.value) return
      if (timer) clearTimeout(timer)
      const requested = identity.value
      timer = setTimeout(() => {
        timer = undefined
        if (identity.value !== requested) return
        pending = requested
        void drain()
      }, 240)
    }
    const onContent = (payload?: { uuids?: string[] }) => {
      if (payload?.uuids?.some((id) => sources.value.some((source) => source.uuid === id))) queue()
    }
    const onMetadata = () => queue()
    const onViewRefresh = (_event: unknown, payload?: { songListUUID?: string }) => {
      if (payload?.songListUUID) onContent({ uuids: [payload.songListUUID] })
    }
    watch(
      [identity, sourceRevision, () => pane.songListUUID],
      ([id, revision, list], [previousId, previousRevision, previousList]) => {
        if (id !== previousId) {
          if (timer) clearTimeout(timer)
          timer = undefined
          pending = undefined
          if (active.value && list === previousList) queue()
        } else if (revision !== previousRevision) {
          sourceChanging.value = true
          queue()
        }
      }
    )
    watch(requesting, (busy) => {
      if (!busy && pending) void drain()
    })
    emitter.on('playlistContentChanged', onContent)
    emitter.on('setList/itemsChanged', onContent)
    emitter.on('songMetadataUpdated', onMetadata)
    const disposeView = window.electron.ipcRenderer.on('playlist:view-refreshed', onViewRefresh)
    window.addEventListener('focus', queue)
    onScopeDispose(() => {
      disposed = true
      if (timer) clearTimeout(timer)
      emitter.off('playlistContentChanged', onContent)
      emitter.off('setList/itemsChanged', onContent)
      emitter.off('songMetadataUpdated', onMetadata)
      disposeView()
      window.removeEventListener('focus', queue)
    })
  }

  return {
    active,
    query,
    definitionColumns,
    sourceMissing,
    emptyState,
    loadError,
    load,
    bindRefresh,
    showTrackMenu
  }
}
