<script setup lang="ts">
import { computed, onBeforeUnmount, onScopeDispose, ref, shallowRef, toRef, watch } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import {
  isQqPlaylistUuid,
  isQqVirtualTrackPath,
  qqPlaylistUuid,
  type QqDownloadIssue,
  type QqTrack
} from '@shared/qqMusic'
import { createSongRowPlaybackLookup } from '@renderer/utils/songRowPlaybackIdentity'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { qqCatalog, type QqTracksRemoved } from '@renderer/utils/qqMusicCatalogView'
import { activateSongsAreaPane } from '@renderer/utils/songsAreaSplit'
import { t } from '@renderer/utils/translate'
import emitter from '@renderer/utils/mitt'
import {
  queueRow,
  qqDeckDrag,
  qqDragMime,
  qqDropTarget,
  qqActiveDownloads
} from '@renderer/utils/qqMusic'
import { useRuntimeStore, type SongsAreaPaneKey } from '@renderer/stores/runtime'
import SongListHeader from './songsArea/SongListHeader.vue'
import SongListRows from './songsArea/SongListRows.vue'
import SongListViewport from './songsArea/SongListViewport.vue'
import QqMusicDownloadStatus from './QqMusicDownloadStatus.vue'
import SongsAreaPaneHeader from './songsArea/SongsAreaPaneHeader.vue'
import SongsAreaDragHint from './songsArea/SongsAreaDragHint.vue'
import SongsAreaFloatingActions from './songsArea/SongsAreaFloatingActions.vue'
import ColumnHeaderContextMenu from './songsArea/ColumnHeaderContextMenu.vue'
import SongListState from './songsArea/SongListState.vue'
import { useSongsAreaColumns } from './songsArea/composables/useSongsAreaColumns'
import { useSongsAreaDragHint } from './songsArea/composables/useSongsAreaDragHint'
import { useAutoScrollToCurrent } from './songsArea/composables/useAutoScrollToCurrent'
import { useSongsAreaPlayingFollow } from './songsArea/composables/useSongsAreaPlayingFollow'
import { useSongsAreaEmptyState } from './songsArea/composables/useSongsAreaEmptyState'
import { useColumnDragPreview } from './songsArea/composables/useColumnDragPreview'
import { useKeyboardSelection } from './songsArea/composables/useKeyboardSelection'
import { useGlobalSearchFocus } from './songsArea/composables/useGlobalSearchFocus'
import { useSongLocateFlash } from './songsArea/composables/useSongLocateFlash'
import { useSongsAreaDeckLocate } from './songsArea/composables/useSongsAreaDeckLocate'
import ascending from '@renderer/assets/ascending-order.svg?asset'
import descending from '@renderer/assets/descending-order.svg?asset'
const props = defineProps<{
  tracks: QqTrack[]
  pane: SongsAreaPaneKey
  id: string
  title: string
  loading: boolean
  busy?: boolean
  error?: string
  downloadedSummary?: string
  orphanCount?: number
  checked: Set<string>
  downloadIssues: Map<string, QqDownloadIssue>
}>()
const emit = defineEmits<{
  select: [ids: Set<string>]
  play: [song: ISongInfo, queue: ISongInfo[], shiftKey: boolean]
  remove: []
  menu: [event: MouseEvent, row: QqTrack, selection: QqTrack[]]
  close: []
  cleanupDownloads: []
  retry: []
  copyPreview: [mid: string, target: 'FilterLibrary' | 'CuratedLibrary']
}>()
const runtime = useRuntimeStore()
const paneState = runtime.songsAreaPanels.panes[props.pane]
const query = computed({
  get: () => paneState.searchQuery,
  set: (value) => {
    paneState.searchQuery = value
  }
})
const host = ref<HTMLElement | null>(null)
const table = ref<HTMLElement | null>(null)
const viewport = ref<InstanceType<typeof SongListViewport> | null>(null)
const isMac = computed(() => (runtime.setting.platform || runtime.platform) === 'darwin')
const allowExternalDrag = ref(false)
const dragHintDescription = computed(() =>
  allowExternalDrag.value
    ? t('tracks.dragHintInternalSub', {
        modifier: t(isMac.value ? 'tracks.dragHintModifierOption' : 'tracks.dragHintModifierCtrl'),
        target: t(isMac.value ? 'tracks.dragHintTargetFinder' : 'tracks.dragHintTargetExplorer')
      })
    : t('qqMusic.dragHintDescription')
)
const feedbackHint = ref('')
let feedbackHintTimer: ReturnType<typeof setTimeout> | undefined
const showFeedbackHint = (message: string) => {
  feedbackHint.value = message
  clearTimeout(feedbackHintTimer)
  feedbackHintTimer = setTimeout(() => (feedbackHint.value = ''), 2500)
}
const handleClipboardHint = (payload?: { action?: 'copy' | 'cut'; message?: string }) => {
  if (runtime.songsArea !== paneState) return
  if (payload?.message) showFeedbackHint(payload.message)
  else if (payload?.action === 'copy') showFeedbackHint(t('tracks.clipboardCopySuccess'))
  else if (payload?.action === 'cut') showFeedbackHint(t('tracks.clipboardCutSuccess'))
}
emitter.on('songsArea/clipboardHint', handleClipboardHint)
onScopeDispose(() => {
  clearTimeout(feedbackHintTimer)
  emitter.off('songsArea/clipboardHint', handleClipboardHint)
})
const { dragHintVisible, showDragHint, hideDragHint } = useSongsAreaDragHint(() => {
  qqDropTarget.value = ''
  qqDeckDrag.value = null
})
const byMid = computed(() => new Map(props.tracks.map((track) => [track.mid, track])))
let activePreview:
  { mid: string; filePath: string; listUUID: string; pane: SongsAreaPaneKey } | undefined
type PreviewSource = {
  sourceLibraryName?: string
  sourcePane?: SongsAreaPaneKey
  sourceSongListUUID?: string
}
const isPreviewSource = (source: PreviewSource, pane: SongsAreaPaneKey) =>
  source.sourceLibraryName === 'QqMusicLibrary' &&
  source.sourcePane === pane &&
  source.sourceSongListUUID === qqPlaylistUuid(props.id)
const updatePreviewState = (
  payload: PreviewSource & { active: boolean; song?: ISongInfo; filePath: string }
) => {
  const mid = payload.song?.qqMusicOrigin?.mid
  activePreview =
    payload.active && mid && isPreviewSource(payload, props.pane)
      ? { mid, filePath: payload.filePath, listUUID: qqPlaylistUuid(props.id), pane: props.pane }
      : undefined
}
const copyPreview = (payload: PreviewSource & { song?: ISongInfo; targetLibraryName?: string }) => {
  const target = payload.targetLibraryName
  const mid = payload.song?.qqMusicOrigin?.mid
  if (
    !mid ||
    mid !== activePreview?.mid ||
    !isPreviewSource(payload, activePreview.pane) ||
    !visibleByMid.value.has(mid)
  )
    return
  if (target !== 'FilterLibrary' && target !== 'CuratedLibrary') return
  activateSongsAreaPane(runtime, props.pane)
  runtime.activeMenuUUID = ''
  emit('select', new Set([mid]))
  emit('copyPreview', mid, target)
}
const stopPreview = (resumeMain = false) => {
  if (!activePreview) return
  activePreview = undefined
  emitter.emit('waveform-preview:stop', { reason: 'switch', resumeMain })
}
const stopRemovedPreview = (
  removed: (mid: string, filePath: string, listUUID: string) => boolean
) => {
  if (!activePreview || !removed(activePreview.mid, activePreview.filePath, activePreview.listUUID))
    return
  const { playingSong, playingSongListUUID } = runtime.playingData
  const mainMid = playingSong?.qqMusicOrigin?.mid
  stopPreview(
    !playingSong || !mainMid || !removed(mainMid, playingSong.filePath, playingSongListUUID)
  )
}
const onTracksRemoved = ({ id, mids }: QqTracksRemoved) => {
  stopRemovedPreview(
    (mid, filePath, listUUID) =>
      (!mids || mids.includes(mid)) &&
      (listUUID === qqPlaylistUuid(id) || (id === 'downloaded' && !isQqVirtualTrackPath(filePath)))
  )
}
emitter.on('waveform-preview:state', updatePreviewState)
emitter.on('qqmusic/tracksRemoved', onTracksRemoved)
emitter.on('preview-transfer:open-dialog', copyPreview)
watch(
  () => qqCatalog.status?.viewKey,
  (owner, previous) => {
    if (
      previous !== undefined &&
      owner !== previous &&
      activePreview?.listUUID !== qqPlaylistUuid('downloaded')
    )
      stopPreview()
  }
)
watch(
  () => props.id,
  () => {
    stopPreview()
    hideDragHint()
  }
)
watch([byMid, () => props.loading], ([tracks, loading]) => {
  if (loading) return
  stopRemovedPreview((mid, filePath, listUUID) => {
    if (listUUID !== qqPlaylistUuid(props.id)) return false
    const row = tracks.get(mid)
    return (
      !row ||
      (!isQqVirtualTrackPath(filePath) && !sameRendererFilePath(filePath, row.localFilePath))
    )
  })
})
onBeforeUnmount(() => {
  stopPreview()
  emitter.off('waveform-preview:state', updatePreviewState)
  emitter.off('qqmusic/tracksRemoved', onTracksRemoved)
  emitter.off('preview-transfer:open-dialog', copyPreview)
})
function downloadStatus(mid: string) {
  if (qqActiveDownloads.value.has(mid)) return 'pending'
  if (byMid.value.get(mid)?.downloaded) return 'downloaded'
  return props.downloadIssues.get(mid)
}
const rowCache = new WeakMap<QqTrack, ISongInfo>()
const sourceSongs = computed(() =>
  props.tracks.map((track) => {
    const old = rowCache.get(track)
    if (old?.qqMusicOrigin?.id === props.id) return old
    const row = queueRow(props.id, track)
    rowCache.set(track, row)
    return row
  })
)
const playlistUuid = computed(() => qqPlaylistUuid(props.id))
const originalSongs = shallowRef<ISongInfo[]>([])
const libraryUuid = computed(() => runtime.libraryTree.uuid)
const canCustomize = computed(() => Boolean(libraryUuid.value && props.id))
const {
  compatibleKeyFilterActive,
  columnData,
  columnDataArr,
  totalColumnsWidth,
  handleColumnsUpdate,
  colMenuClick,
  contextmenuEvent,
  colRightClickMenuShow,
  triggeringColContextEvent,
  handleToggleColumnVisibility,
  resetToSharedSettings,
  independentSettings,
  applyFiltersAndSorting
} = useSongsAreaColumns({
  runtime,
  songsAreaState: paneState,
  originalSongInfoArr: originalSongs,
  shouldPersistToLocalStorage: () => isQqPlaylistUuid(paneState.songListUUID),
  externalScope: { libraryUuid, canCustomize },
  downloadStatusRank: (song) => {
    const status = downloadStatus(song.qqMusicOrigin!.mid)
    if (status === 'downloaded') return 2
    if (status === 'pending') return 1
    return status ? 0 : null
  }
})
const songs = computed(() =>
  paneState.songListUUID === playlistUuid.value ? paneState.songInfoArr : []
)
const { rowsVisibleColumns, handleColumnDragPreview } = useColumnDragPreview(columnDataArr)
const { shouldShowEmptyState, emptyTitleText, emptyHintText } = useSongsAreaEmptyState({
  isRequesting: toRef(props, 'loading'),
  songsAreaState: paneState,
  columnData,
  compatibleKeyFilterActive
})
watch(
  [playlistUuid, sourceSongs],
  ([uuid, rows]) => {
    if (paneState.songListUUID !== uuid) return
    originalSongs.value = rows
    applyFiltersAndSorting()
  },
  { immediate: true }
)
watch(query, () => {
  if (paneState.songListUUID !== playlistUuid.value) return
  host.value?.scrollTo({ top: 0 })
  if (props.checked.size) emit('select', new Set())
})
watch(songs, (rows) => {
  const visible = new Set(rows.map((row) => row.qqMusicOrigin!.mid))
  const stillSelected = new Set([...props.checked].filter((mid) => visible.has(mid)))
  if (stillSelected.size !== props.checked.size) emit('select', stillSelected)
})
watch(
  [() => props.downloadIssues, qqActiveDownloads],
  () => {
    if (columnData.value.some((column) => column.key === 'neteaseDownloadStatus' && column.order))
      applyFiltersAndSorting()
  },
  { deep: true }
)
watch(
  () => props.id,
  () => {
    cursor = ''
    anchor = ''
    cancelPendingShiftSelect()
    cancelPendingRepeatSingleClickDeselect()
    host.value?.scrollTo({ top: 0, left: 0 })
  }
)
const selected = computed(() =>
  songs.value.filter((s) => props.checked.has(s.qqMusicOrigin!.mid)).map((s) => s.filePath)
)
watch(
  host,
  (element, _, onCleanup) => {
    if (!element) return
    element.scrollTo({ top: paneState.scrollTop, left: paneState.scrollLeft })
    const recordScroll = () => {
      if (paneState.songListUUID !== playlistUuid.value) return
      paneState.scrollTop = element.scrollTop
      paneState.scrollLeft = element.scrollLeft
    }
    element.addEventListener('scroll', recordScroll, { passive: true })
    onCleanup(() => element.removeEventListener('scroll', recordScroll))
  },
  { flush: 'post' }
)
const getRowKey = (song: ISongInfo) => song.filePath
const visibleByMid = computed(
  () => new Map(songs.value.map((song) => [song.qqMusicOrigin!.mid, song]))
)
const lookupByPath = computed(() => createSongRowPlaybackLookup(songs.value, getRowKey))
const viewState = computed(() => (props.loading ? 'loading' : props.id ? 'list' : 'blank'))
const { scrollToIndex, scrollToIndexIfNeeded } = useAutoScrollToCurrent({
  runtime,
  songsAreaState: paneState,
  songsAreaRef: viewport
})
const {
  playingSongFilePathsForRows,
  harmonicReferenceKeyForRows,
  showScrollToPlaying,
  handleScrollToPlaying
} = useSongsAreaPlayingFollow({
  runtime,
  songsAreaState: paneState,
  viewState,
  getRowKey,
  scrollToIndex,
  scrollToIndexIfNeeded,
  resolvePlayingRowKeys: (song) => {
    const row = song?.qqMusicOrigin && visibleByMid.value.get(song.qqMusicOrigin.mid)
    return row ? [row.filePath] : lookupByPath.value(song)
  }
})
const { flashRowKey, flashRowToken, triggerFlash } = useSongLocateFlash()
const { focusSong } = useGlobalSearchFocus({
  runtime,
  pane: () => props.pane,
  songsAreaState: paneState,
  originalSongInfoArr: originalSongs,
  columnData,
  applyFiltersAndSorting,
  getRowKey,
  scrollToIndex,
  songDblClick: (row) => emit('play', row, songs.value, false),
  onFocusHit: (rowKey) => {
    triggerFlash(rowKey)
    if (runtime.songsArea === paneState) table.value?.focus({ preventScroll: true })
  }
})
const { deckLocateTargets, locateDeckSong } = useSongsAreaDeckLocate({
  runtime,
  songsAreaState: paneState,
  originalSongInfoArr: originalSongs,
  viewState,
  getRowKey,
  focusSong
})
const { songClick, cancelPendingRepeatSingleClickDeselect, cancelPendingShiftSelect } =
  useKeyboardSelection({
    runtime,
    songsAreaState: paneState,
    scrollToIndex,
    externalViewportHeight: {
      get value() {
        return host.value?.clientHeight ?? 0
      }
    },
    readOnly: true,
    onDeleteSelection: async () => emit('remove')
  })
let anchor = ''
function select(event: MouseEvent, song: ISongInfo) {
  cursor = song.qqMusicOrigin!.mid
  if (!event.shiftKey) anchor = cursor
  table.value?.focus({ preventScroll: true })
  songClick(event, song)
}
function clearSelection() {
  runtime.focusArea = 'songsArea'
  paneState.selectedSongFilePath = []
  runtime.selectedPlaylistIds = []
}
function playRow(song: ISongInfo, event: MouseEvent) {
  cancelPendingRepeatSingleClickDeselect()
  cancelPendingShiftSelect()
  emit('play', song, songs.value, event.shiftKey)
}
let cursor = ''
function navigate(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    runtime.hotkeysScopesHeap.at(-1) !== 'windowGlobal'
  )
    return
  if (event.target !== table.value && event.target !== host.value) return
  if (event.altKey || event.metaKey || event.ctrlKey || activePreview) return
  if (event.shiftKey && ['Home', 'End'].includes(event.key)) return
  const order = songs.value
  if (!order.length) return
  const current = props.checked.has(cursor)
    ? visibleByMid.value.get(cursor)
    : order.find((row) => props.checked.has(row.qqMusicOrigin!.mid))
  const index = current ? order.indexOf(current) : -1
  if (event.key === 'Enter') {
    if (event.repeat) return
    if (current) emit('play', current, order, event.shiftKey)
  } else {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    const to =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? order.length - 1
          : Math.max(0, Math.min(order.length - 1, index + (event.key === 'ArrowUp' ? -1 : 1)))
    const mid = order[to].qqMusicOrigin!.mid
    if (!props.checked.has(anchor)) anchor = current?.qqMusicOrigin?.mid || ''
    const from = order.findIndex((s) => s.qqMusicOrigin?.mid === anchor)
    if (event.shiftKey && from >= 0)
      emit(
        'select',
        new Set(
          order.slice(Math.min(from, to), Math.max(from, to) + 1).map((s) => s.qqMusicOrigin!.mid)
        )
      )
    else {
      emit('select', new Set([mid]))
      anchor = mid
    }
    cursor = mid
    scrollToIndexIfNeeded(to)
  }
  event.preventDefault()
  event.stopPropagation()
}
function selectedRowsFor(song: ISongInfo) {
  return props.checked.has(song.qqMusicOrigin!.mid)
    ? songs.value.filter((row) => props.checked.has(row.qqMusicOrigin!.mid))
    : [song]
}
function context(e: MouseEvent, s: ISongInfo) {
  runtime.focusArea = 'songsArea'
  table.value?.focus({ preventScroll: true })
  const mid = s.qqMusicOrigin!.mid
  if (!props.checked.has(mid)) emit('select', new Set([mid]))
  emit(
    'menu',
    e,
    byMid.value.get(mid)!,
    selectedRowsFor(s).map((song) => byMid.value.get(song.qqMusicOrigin!.mid)!)
  )
}
function drag(e: DragEvent, s: ISongInfo) {
  if (!e.dataTransfer) return
  const rows = selectedRowsFor(s)
  const mids = rows.map((row) => row.qqMusicOrigin!.mid)
  emit('select', new Set(mids))
  const filePaths = mids.map((mid) => byMid.value.get(mid)?.localFilePath || '')
  allowExternalDrag.value = filePaths.every(Boolean)
  feedbackHint.value = ''
  if (isMac.value ? e.altKey : e.ctrlKey) {
    e.preventDefault()
    if (allowExternalDrag.value) {
      window.electron.ipcRenderer.send('startExternalSongDrag', { filePaths })
    } else {
      showFeedbackHint(t('qqMusic.externalDragRequiresDownload'))
    }
    return
  }
  e.dataTransfer.clearData()
  e.dataTransfer.effectAllowed = 'copy'
  e.dataTransfer.setData(qqDragMime, JSON.stringify({ playlistId: props.id, mids }))
  qqDropTarget.value = ''
  qqDeckDrag.value = {
    song: s,
    sourceSongListUUID: playlistUuid.value,
    sourceSongListData: songs.value
  }
  showDragHint()
}
</script>
<template>
  <div ref="table" class="qq-table" tabindex="0" data-playback-list @keydown="navigate">
    <SongsAreaPaneHeader
      v-if="id"
      v-model:search-query="query"
      v-model:compatible-key-only="paneState.compatibleKeyOnly"
      :pane="pane"
      :title="title"
      :virtual-playlist-uuid="playlistUuid"
      :show-empty-recycle-bin-button="false"
      :netease-summary-text="downloadedSummary"
      :netease-orphan-count="orphanCount"
      :netease-orphan-busy="busy"
      @cleanup-netease-orphans="emit('cleanupDownloads')"
      @close="emit('close')"
    />
    <slot name="feedback" />
    <SongListState v-if="loading" loading />
    <SongListViewport
      v-else-if="id"
      ref="viewport"
      class="qq-song-viewport"
      @viewport="host = $event"
      @click="clearSelection"
    >
      <SongListHeader
        :columns="columnData"
        :t="t"
        :ascending-order="ascending"
        :descending-order="descending"
        :total-width="totalColumnsWidth"
        @update:columns="handleColumnsUpdate"
        @column-click="colMenuClick"
        @header-contextmenu="contextmenuEvent"
        @drag-start="runtime.dragTableHeader = true"
        @drag-end="runtime.dragTableHeader = false"
        @columns-preview="handleColumnDragPreview"
      />
      <SongListRows
        v-if="songs.length"
        :songs="songs"
        :search-query="query"
        :visible-columns="rowsVisibleColumns"
        :selected-song-file-paths="selected"
        :playing-song-file-paths="playingSongFilePathsForRows"
        :harmonic-reference-key="harmonicReferenceKeyForRows"
        :flash-row-key="flashRowKey"
        :flash-row-token="flashRowToken"
        :total-width="totalColumnsWidth"
        source-library-name="QqMusicLibrary"
        :source-song-list-u-u-i-d="playlistUuid"
        :source-pane-key="pane"
        :scroll-host-element="host"
        read-only
        allow-waveform-preview-when-read-only
        allow-context-menu-when-read-only
        allow-dblclick-when-read-only
        allow-song-drag-when-read-only
        @song-click="select"
        @song-dblclick="playRow"
        @song-contextmenu="context"
        @song-dragstart="drag"
        @song-dragend="hideDragHint"
      >
        <template #cell-neteaseDownloadStatus="{ song }">
          <QqMusicDownloadStatus
            v-if="downloadStatus(song.qqMusicOrigin!.mid)"
            :status="downloadStatus(song.qqMusicOrigin!.mid)!"
            :audio="byMid.get(song.qqMusicOrigin!.mid)?.localAudio"
          />
        </template>
      </SongListRows>
    </SongListViewport>
    <SongsAreaFloatingActions
      :deck-targets="[]"
      :show-playing="showScrollToPlaying"
      :analysis-visible="false"
      :analysis-pending="false"
      @locate="locateDeckSong"
      @playing="handleScrollToPlaying"
    />
    <SongsAreaDragHint
      :visible="dragHintVisible"
      :title="t('qqMusic.dragHintTitle')"
      :description="dragHintDescription"
    />
    <SongsAreaDragHint :visible="Boolean(feedbackHint)" :title="feedbackHint" />
    <SongListState v-if="id && error && !loading && !tracks.length" alert :title="error">
      <template #actions>
        <button type="button" class="qq-state-action" @click="emit('retry')">
          {{ t('common.retry') }}
        </button>
      </template>
    </SongListState>
    <SongListState
      v-else-if="id && shouldShowEmptyState"
      :title="emptyTitleText"
      :hint="emptyHintText"
    />
    <ColumnHeaderContextMenu
      v-model="colRightClickMenuShow"
      :target-event="triggeringColContextEvent"
      :columns="columnData"
      :independent-settings="independentSettings"
      reset-settings-label-key="tracks.resetIndependentListSettingsNetease"
      @toggle-column-visibility="handleToggleColumnVisibility"
      @reset-to-shared-settings="resetToSharedSettings"
    />
  </div>
</template>
<style scoped>
.qq-table {
  flex: 1;
  min-height: 0;
  min-width: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.qq-song-viewport {
  flex: 1;
  min-height: 0;
}
.qq-state-action {
  height: 26px;
  padding: 0 12px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 12px;
  cursor: pointer;
}
.qq-state-action:hover {
  background: var(--hover);
  border-color: var(--accent);
}
.qq-state-action:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
