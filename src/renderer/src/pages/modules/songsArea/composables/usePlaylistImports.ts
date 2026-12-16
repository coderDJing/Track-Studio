import { computed, nextTick, onScopeDispose, ref, shallowRef, watch, type ShallowRef } from 'vue'
import {
  useRuntimeStore,
  type ISongsAreaPaneRuntimeState,
  type SongsAreaPaneKey
} from '@renderer/stores/runtime'
import type { ISongInfo } from '../../../../../../types/globals'
import type { PlaylistImportBatch } from '@shared/playlistImportBatch'
import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'

const playlistIdentity = (runtime: ReturnType<typeof useRuntimeStore>, uuid: string) =>
  JSON.stringify([runtime.setting.databaseUrl, runtime.libraryTree.uuid, uuid])

const requests = shallowRef<Partial<Record<SongsAreaPaneKey, string>>>({})
export function requestPlaylistImports(pane: SongsAreaPaneKey, uuid: string) {
  requests.value = {
    ...requests.value,
    [pane]: playlistIdentity(useRuntimeStore(), uuid)
  }
}

export function usePlaylistImports(
  pane: SongsAreaPaneKey,
  state: ISongsAreaPaneRuntimeState,
  songs: ShallowRef<ISongInfo[]>,
  viewport: () => HTMLElement | null,
  locate: (index: number) => void
) {
  const runtime = useRuntimeStore()
  const identity = computed(() => playlistIdentity(runtime, state.songListUUID))
  const directory = computed(() =>
    state.songListUUID ? libraryUtils.findDirPathByUuid(state.songListUUID) : ''
  )
  const picker = ref(false)
  const busy = ref(false)
  const error = ref(false)
  const batches = shallowRef<PlaylistImportBatch[]>([])
  const activeId = ref('')
  const marked = ref(false)
  let savedTop = 0
  let generation = 0
  let scrollAction = 0
  let disposed = false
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
        new Set(b.filePaths.map(rendererFilePathKey).filter((key) => present.has(key))).size
      ])
    )
  })
  let pending = false
  let refreshScheduled = false
  const watchingHistory = () => !disposed && (picker.value || !!activeId.value)
  async function refresh() {
    if (busy.value) {
      pending = true
      return
    }
    const token = ++generation
    const uuid = state.songListUUID
    const path = directory.value
    busy.value = true
    try {
      if (!path) throw new Error('playlist-import-source-unavailable')
      const rows: PlaylistImportBatch[] = await window.electron.ipcRenderer.invoke(
        'playlist:recent-imports',
        uuid,
        path
      )
      if (token !== generation) return
      if (!Array.isArray(rows)) throw new Error('playlist-import-response-invalid')
      batches.value = rows
      error.value = false
    } catch {
      if (token === generation) error.value = true
    } finally {
      if (token === generation) {
        busy.value = false
        if (pending) {
          pending = false
          if (watchingHistory()) void refresh()
        }
      }
    }
  }
  function open() {
    picker.value = true
    void refresh()
  }
  function close() {
    picker.value = false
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
    const batchPaths = subset.value
    if (!batchPaths) return
    const action = ++scrollAction
    const selected = state.selectedSongFilePath
      .map(rendererFilePathKey)
      .reverse()
      .find((file) => batchPaths.has(file))
    marked.value = true
    await nextTick()
    if (action !== scrollAction) return
    let firstMember = -1
    let index = -1
    for (const [i, song] of state.songInfoArr.entries()) {
      const key = rendererFilePathKey(song.filePath)
      if (key === selected) {
        index = i
        break
      }
      if (firstMember < 0 && batchPaths.has(key)) firstMember = i
    }
    if (index < 0) index = firstMember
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
    [identity, directory],
    ([nextIdentity], [previousIdentity]) => {
      ++generation
      pending = false
      busy.value = false
      if (nextIdentity === previousIdentity) {
        if (watchingHistory()) void refresh()
        return
      }
      picker.value = false
      error.value = false
      batches.value = []
      clear()
    },
    { flush: 'sync' }
  )
  watch(
    () => requests.value[pane],
    (request) => {
      if (!request) return
      requests.value = { ...requests.value, [pane]: undefined }
      if (request === identity.value) open()
    },
    { immediate: true }
  )
  const refreshVisibleHistory = () => {
    if (refreshScheduled || !watchingHistory()) return
    refreshScheduled = true
    const current = identity.value
    void nextTick(() => {
      refreshScheduled = false
      if (identity.value === current && watchingHistory()) void refresh()
    })
  }
  const onContent = (payload: { uuids?: string[] } | undefined) => {
    if (payload?.uuids?.includes(state.songListUUID)) refreshVisibleHistory()
  }
  watch(songs, refreshVisibleHistory)
  emitter.on('playlistContentChanged', onContent)
  onScopeDispose(() => {
    disposed = true
    ++generation
    ++scrollAction
    emitter.off('playlistContentChanged', onContent)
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
    close,
    refresh,
    choose,
    showFull,
    clear
  }
}
