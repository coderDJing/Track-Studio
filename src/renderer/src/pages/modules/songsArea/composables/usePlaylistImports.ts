import { computed, nextTick, onScopeDispose, ref, shallowRef, watch, type ShallowRef } from 'vue'
import type { ISongsAreaPaneRuntimeState, SongsAreaPaneKey } from '@renderer/stores/runtime'
import type { ISongInfo } from '../../../../../../types/globals'
import type { PlaylistImportBatch } from '@shared/playlistImportBatch'
import { rendererFilePathKey, sameRendererFilePath } from '@renderer/utils/filePathComparison'
import libraryUtils from '@renderer/utils/libraryUtils'

const requests = shallowRef<Partial<Record<SongsAreaPaneKey, { uuid: string }>>>({})
export function requestPlaylistImports(pane: SongsAreaPaneKey, uuid: string) {
  requests.value = { ...requests.value, [pane]: { uuid } }
}

export function usePlaylistImports(
  pane: SongsAreaPaneKey,
  state: ISongsAreaPaneRuntimeState,
  songs: ShallowRef<ISongInfo[]>,
  viewport: () => HTMLElement | null,
  locate: (index: number) => void
) {
  const picker = ref(false)
  const busy = ref(false)
  const error = ref(false)
  const batches = shallowRef<PlaylistImportBatch[]>([])
  const activeId = ref('')
  const marked = ref(false)
  let savedTop = 0
  let generation = 0
  let scrollAction = 0
  onScopeDispose(() => {
    ++generation
    ++scrollAction
  })
  const active = computed(() => batches.value.find((b) => b.id === activeId.value))
  const members = computed<ReadonlySet<string> | null>((previous) => {
    if (!active.value) return null
    const paths = new Set(active.value.filePaths.map((p) => rendererFilePathKey(p)))
    return previous && previous.size === paths.size && [...paths].every((p) => previous.has(p))
      ? previous
      : paths
  })
  const subset = computed(() => (marked.value ? null : members.value))
  const remaining = computed(() => {
    const present = new Set(songs.value.map((s) => rendererFilePathKey(s.filePath)))
    return new Map(
      batches.value.map((b) => [
        b.id,
        b.filePaths.reduce((n, p) => n + Number(present.has(rendererFilePathKey(p))), 0)
      ])
    )
  })
  let pending = false
  async function refresh() {
    if (busy.value) {
      pending = true
      return
    }
    const token = ++generation
    const uuid = state.songListUUID
    busy.value = true
    error.value = false
    try {
      const rows: PlaylistImportBatch[] = await window.electron.ipcRenderer.invoke(
        'playlist:recent-imports',
        uuid,
        libraryUtils.findDirPathByUuid(uuid)
      )
      if (token === generation && uuid === state.songListUUID) batches.value = rows
    } catch {
      if (token === generation) error.value = true
    } finally {
      if (token === generation) {
        busy.value = false
        if (pending) {
          pending = false
          void refresh()
        }
      }
    }
  }
  function open() {
    picker.value = true
    void refresh()
  }
  function choose(id: string) {
    if (!batches.value.some((batch) => batch.id === id)) return
    const action = ++scrollAction
    if (!subset.value) savedTop = viewport()?.scrollTop ?? 0
    activeId.value = id
    marked.value = false
    picker.value = false
    nextTick(() => {
      if (action !== scrollAction) return
      const el = viewport()
      if (el) el.scrollTop = 0
    })
  }
  async function showFull() {
    if (!subset.value) return
    const action = ++scrollAction
    const selected = state.selectedSongFilePath.at(-1)
    marked.value = true
    await nextTick()
    if (action !== scrollAction) return
    const index = selected
      ? state.songInfoArr.findIndex((s) => sameRendererFilePath(s.filePath, selected))
      : -1
    const el = viewport()
    if (index >= 0) locate(index)
    else if (el) el.scrollTop = savedTop
  }
  function clear() {
    ++scrollAction
    activeId.value = ''
    marked.value = false
  }
  watch(
    () => state.songListUUID,
    () => {
      ++generation
      pending = false
      busy.value = false
      picker.value = false
      batches.value = []
      clear()
    },
    { flush: 'sync' }
  )
  watch(
    () => requests.value[pane],
    (request) => {
      if (!request || request.uuid !== state.songListUUID) return
      requests.value = { ...requests.value, [pane]: undefined }
      open()
    },
    { immediate: true }
  )
  watch(songs, () => {
    if (picker.value || activeId.value) void refresh()
  })
  return {
    picker,
    busy,
    error,
    batches,
    active,
    marked,
    members,
    subset,
    remaining,
    open,
    refresh,
    choose,
    showFull,
    clear
  }
}
