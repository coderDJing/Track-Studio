import { computed, ref, watch, type Ref } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { isPlayHistorySessionNodeId } from '@shared/playHistory'
import { usePlayHistoryTree } from '@renderer/composables/playHistory/usePlayHistoryTree'

export function usePioneerSidebar(external: Ref<boolean>, playlistSearch: Ref<string>) {
  const runtime = useRuntimeStore()
  const library = computed(() => runtime.pioneerDeviceLibrary)
  const playHistoryNodes = usePlayHistoryTree()
  const usb = computed(() => !external.value && library.value.selectedSourceKind === 'usb')
  const hasUsbHistoryView = computed(() => usb.value && playHistoryNodes.value.length > 0)
  const tab = ref<'playlists' | 'history' | 'recordings'>('playlists')
  const historySearch = ref('')
  const recordingSearch = ref('')
  watch(
    [() => library.value.selectedSourceKey, () => library.value.selectedLibraryType],
    () => {
      tab.value = isPlayHistorySessionNodeId(library.value.selectedPlaylistId)
        ? 'history'
        : 'playlists'
      historySearch.value = ''
      recordingSearch.value = ''
    },
    { immediate: true }
  )
  const showingHistory = computed(() => hasUsbHistoryView.value && tab.value === 'history')
  const showingRecordings = computed(() => usb.value && tab.value === 'recordings')
  const showingPlaylists = computed(() => !showingHistory.value && !showingRecordings.value)
  const search = computed(() =>
    showingRecordings.value
      ? recordingSearch
      : showingHistory.value
        ? historySearch
        : playlistSearch
  )
  const sidebarSearch = computed({
    get: () => search.value.value,
    set: (value: string) => {
      search.value.value = value
    }
  })
  const searchKey = computed(() =>
    showingRecordings.value
      ? 'pioneer.searchRecordings'
      : showingHistory.value
        ? 'pioneer.searchHistory'
        : 'playlist.searchPlaylists'
  )
  return {
    usb,
    tab,
    playHistoryNodes,
    hasUsbHistoryView,
    showingPlaylists,
    showingRecordings,
    showingHistory,
    sidebarSearch,
    searchKey
  }
}
