<script setup lang="ts">
import librarySelectArea from './modules/librarySelectArea.vue'
import QqMusicLibrary from './modules/QqMusicLibrary.vue'
import IcloudLibraryPanel from './modules/IcloudLibraryPanel.vue'
import IcloudFolderTree from './modules/IcloudFolderTree.vue'
import { icloudOpen, icloudSongDragging } from '@renderer/utils/icloudLibrary'
import libraryArea from './modules/libraryArea.vue'
import pioneerDeviceLibraryArea from './modules/pioneerDeviceLibraryArea.vue'
import songsArea from './modules/songsArea/songsArea.vue'
import SongsAreaPreviewHost from './homePage/SongsAreaPreviewHost'
import { useSpecialLibraryPanes } from './homePage/useSpecialLibraryPanes'
import { useSongsAreaPaneViews } from './homePage/useSongsAreaPaneViews'
import pioneerSongsArea from './modules/pioneerSongsArea.vue'
import {
  type LibrarySelection,
  type SplitSongsAreaPaneKey,
  type SongsAreaPaneKey,
  useRuntimeStore
} from '@renderer/stores/runtime'
import { onUnmounted, ref, computed, watch } from 'vue'
import songPlayer from './modules/songPlayer/songPlayer.vue'
import SongListSidePanel from '@renderer/components/SongListSidePanel.vue'
import PlayerTagsDialog from '@renderer/components/PlayerTagsDialog.vue'
import { tagDialog } from '@renderer/composables/playerTags'
import dropIntoDialog from '../components/dropIntoDialog'
import SongsAreaPaneHeader from './modules/songsArea/SongsAreaPaneHeader.vue'
import SavedFilterEditorHost from './modules/songsArea/SavedFilterEditorHost.vue'
import { provideSavedFilterEditor } from './modules/songsArea/composables/useSavedFilterEditorRequest'
import { isSavedSongFilterUuid, useSavedSongFiltersStore } from '@renderer/stores/savedSongFilters'
import libraryUtils from '@renderer/utils/libraryUtils'
import { isDjPlaylistKey, openDjPlaylist, syncDjPlaylistTree } from '@renderer/utils/djPlaylist'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import ExternalPlaybackStatus from '@renderer/components/ExternalPlaybackStatus.vue'
import AutoImportHost from '@renderer/components/autoImport/AutoImportHost.vue'
import { appendExternalPlaylistFromPaths } from '@renderer/utils/externalPlaylist'
import { getPlaylistNodeDisplayName } from '@renderer/composables/rekordboxDesktop/playlistNodeDisplayName'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { RECORDING_LIBRARY_UUID } from '@shared/recordingLibrary'
import { isQqPlaylistUuid } from '@shared/qqMusic'
import { qqDragMime, qqDropTarget } from '@renderer/utils/qqMusic'
import { ICLOUD_DRAG_MIME } from '@shared/icloudLibrary'
import { isSongCartDrag, reportSongCartTarget } from '@renderer/utils/songCart/songCartDragOut'
import {
  NETEASE_DOWNLOADED_UUID,
  isNeteasePlaylistUuid,
  isNeteaseVirtualUuid
} from '@shared/netease'
import {
  cleanupNeteaseOrphans,
  formatNeteaseDownloadedSummary,
  loadNeteaseDownloadedSummary,
  type NeteaseDownloadedSummary
} from '@renderer/utils/neteaseLocalFiles'
import { emptyRecycleBin } from '@renderer/utils/recycleBinActions'
import emitter from '@renderer/utils/mitt'
import {
  activateSongsAreaPane,
  exitSongsAreaSplit,
  getSongsAreaOppositePane
} from '@renderer/utils/songsAreaSplit'
import { useSongsAreaSplitDivider } from './homePage/useSongsAreaSplitDivider'
const runtime = useRuntimeStore()
const savedFilterEditor = provideSavedFilterEditor()
const mainContentRef = ref<HTMLDivElement | null>(null)
let startX = 0
let startWidth = 0
let savedWidth = 0
let isResizing = false
const DEFAULT_LIBRARY_AREA_WIDTH = 200
const lastExpandedLibraryWidth = ref(
  Math.max(150, runtime.layoutConfig.libraryAreaWidth || DEFAULT_LIBRARY_AREA_WIDTH)
)
const isHovered = ref(false)
let hoverTimeout: NodeJS.Timeout
const librarySwitching = ref(false)
let librarySwitchTimer: ReturnType<typeof setTimeout> | null = null
const SONGS_AREA_WELCOME_EXIT_MS = 230
const singlePaneHeaderRevealPending = ref(false)
let singlePaneHeaderRevealTimer: ReturnType<typeof setTimeout> | null = null
useSpecialLibraryPanes(runtime)

const persistRuntimeLayoutConfig = () => {
  const { libraryAreaWidth, songsAreaSplitLeftRatio } = runtime.layoutConfig
  window.electron.ipcRenderer.send(
    'layoutConfigChanged',
    JSON.stringify({ libraryAreaWidth, songsAreaSplitLeftRatio })
  )
}

const handleMouseEnter = () => {
  // 清除之前的定时器，以防用户频繁移动鼠标进出 div
  clearTimeout(hoverTimeout)

  // 设置一个新的定时器，500 毫秒后改变背景色
  hoverTimeout = setTimeout(() => {
    isHovered.value = true
  }, 500)
}

const handleMouseLeave = () => {
  // 清除定时器，因为鼠标已经离开了
  clearTimeout(hoverTimeout)
  if (!isResizing) {
    // 立即将背景色设置回透明
    isHovered.value = false
  }
}
function startResize(e: MouseEvent) {
  if (e.button !== 0 || !mainContentRef.value || isResizing) return
  e.preventDefault()
  clearTimeout(hoverTimeout)
  isResizing = true
  isHovered.value = true
  startX = e.clientX
  savedWidth = runtime.layoutConfig.libraryAreaWidth
  if (savedWidth >= 150) lastExpandedLibraryWidth.value = savedWidth
  startWidth = Math.min(savedWidth, Math.max(0, mainContentRef.value.clientWidth - 100))
  document.body.classList.add('is-sidebar-resizing')
  document.addEventListener('mousemove', resize)
  document.addEventListener('mouseup', handleResizeMouseUp)
  window.addEventListener('blur', stopResize)
}

function resize(e: MouseEvent) {
  if (!isResizing || !mainContentRef.value) return
  if (!(e.buttons & 1)) {
    stopResize()
    return
  }
  const deltaX = e.clientX - startX
  if (deltaX === 0) {
    runtime.layoutConfig.libraryAreaWidth = savedWidth
    return
  }
  const requestedWidth = startWidth + deltaX
  const maxWidth = Math.max(0, mainContentRef.value.clientWidth - 100)
  const nextWidth = requestedWidth < 50 ? 0 : Math.min(maxWidth, Math.max(150, requestedWidth))
  if (nextWidth >= 150) lastExpandedLibraryWidth.value = nextWidth
  runtime.layoutConfig.libraryAreaWidth = nextWidth
}

function handleResizeMouseUp(event: MouseEvent) {
  if (event.button === 0) stopResize()
}

function stopResize() {
  if (!isResizing) return
  isResizing = false
  clearTimeout(hoverTimeout)
  isHovered.value = false
  document.body.classList.remove('is-sidebar-resizing')
  document.removeEventListener('mousemove', resize)
  document.removeEventListener('mouseup', handleResizeMouseUp)
  window.removeEventListener('blur', stopResize)
  if (runtime.layoutConfig.libraryAreaWidth !== savedWidth) persistRuntimeLayoutConfig()
}

const toggleLibrarySidebarCollapsed = () => {
  const maxWidth = mainContentRef.value
    ? Math.max(150, mainContentRef.value.clientWidth - 100)
    : 600
  if (runtime.layoutConfig.libraryAreaWidth <= 0) {
    runtime.layoutConfig.libraryAreaWidth = Math.min(
      maxWidth,
      Math.max(150, lastExpandedLibraryWidth.value || DEFAULT_LIBRARY_AREA_WIDTH)
    )
  } else {
    lastExpandedLibraryWidth.value = Math.max(150, runtime.layoutConfig.libraryAreaWidth)
    runtime.layoutConfig.libraryAreaWidth = 0
  }
  persistRuntimeLayoutConfig()
}

const handleLibraryDragBarKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    toggleLibrarySidebarCollapsed()
    return
  }
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  event.stopPropagation()
  const maxWidth = mainContentRef.value
    ? Math.max(150, mainContentRef.value.clientWidth - 100)
    : 600
  const current = runtime.layoutConfig.libraryAreaWidth
  if (event.key === 'Home') {
    if (current >= 150) lastExpandedLibraryWidth.value = current
    runtime.layoutConfig.libraryAreaWidth = 0
  } else if (event.key === 'End') {
    const expanded = Math.min(
      maxWidth,
      Math.max(150, lastExpandedLibraryWidth.value || DEFAULT_LIBRARY_AREA_WIDTH)
    )
    lastExpandedLibraryWidth.value = expanded
    runtime.layoutConfig.libraryAreaWidth = expanded
  } else if (event.key === 'ArrowRight') {
    const next = current <= 0 ? Math.max(150, lastExpandedLibraryWidth.value) : current + 20
    const clamped = Math.min(maxWidth, Math.max(150, next))
    lastExpandedLibraryWidth.value = clamped
    runtime.layoutConfig.libraryAreaWidth = clamped
  } else {
    const next = current - 20
    runtime.layoutConfig.libraryAreaWidth = next < 150 ? 0 : next
    if (runtime.layoutConfig.libraryAreaWidth >= 150) {
      lastExpandedLibraryWidth.value = runtime.layoutConfig.libraryAreaWidth
    }
  }
  persistRuntimeLayoutConfig()
}

const triggerLibrarySwitchAnimation = (shouldSkip = false) => {
  if (shouldSkip) return
  librarySwitching.value = false
  if (librarySwitchTimer) {
    clearTimeout(librarySwitchTimer)
  }
  requestAnimationFrame(() => {
    librarySwitching.value = true
    librarySwitchTimer = setTimeout(() => {
      librarySwitching.value = false
    }, 220)
  })
}

const clearSinglePaneHeaderRevealTimer = () => {
  if (!singlePaneHeaderRevealTimer) return
  clearTimeout(singlePaneHeaderRevealTimer)
  singlePaneHeaderRevealTimer = null
}

const deferSinglePaneHeaderReveal = () => {
  clearSinglePaneHeaderRevealTimer()
  singlePaneHeaderRevealPending.value = true
  singlePaneHeaderRevealTimer = setTimeout(() => {
    singlePaneHeaderRevealPending.value = false
    singlePaneHeaderRevealTimer = null
  }, SONGS_AREA_WELCOME_EXIT_MS)
}

onUnmounted(() => {
  stopResize()
  clearTimeout(hoverTimeout)
  if (librarySwitchTimer) {
    clearTimeout(librarySwitchTimer)
  }
  clearSinglePaneHeaderRevealTimer()
})

let librarySelected = ref('FilterLibrary')
type CoreLibraryName = 'FilterLibrary' | 'CuratedLibrary' | 'SetLibrary' | 'MixtapeLibrary'
const normalizeLibraryPath = (value: string) => (value || '').replace(/\\/g, '/')
const isCoreLibraryName = (value: string): value is CoreLibraryName =>
  ['FilterLibrary', 'CuratedLibrary', 'SetLibrary', 'MixtapeLibrary'].includes(value)
const isPlaylistUnderLibrary = (uuid: string, libraryName: CoreLibraryName): boolean => {
  if (!uuid) return false
  const node = libraryUtils.getLibraryTreeByUUID(uuid)
  if (
    !node ||
    (node.type !== 'songList' && node.type !== 'mixtapeList' && node.type !== 'setList')
  ) {
    return false
  }
  if (libraryName === 'MixtapeLibrary') {
    if (node.type !== 'mixtapeList') return false
  } else if (libraryName === 'SetLibrary') {
    if (node.type !== 'setList') return false
  } else if (node.type !== 'songList') {
    return false
  }
  const dirPath = libraryUtils.findDirPathByUuid(uuid)
  if (!dirPath) return false
  const normalized = normalizeLibraryPath(dirPath)
  const prefix = `library/${libraryName}`
  return normalized === prefix || normalized.startsWith(`${prefix}/`)
}
/** 只用于面板标题的"来源库"标识；后两个是网易云的虚拟列表，不参与 libraryAreaSelected */
type PaneSourceLabel = LibrarySelection | 'NeteaseDownloaded' | 'NeteasePlaylist'
const resolveLibrarySelectionBySongListUUID = (uuid: string): PaneSourceLabel | '' => {
  if (!uuid) return ''
  if (uuid === EXTERNAL_PLAYLIST_UUID) return 'ExternalPlaylist'
  if (uuid === RECYCLE_BIN_UUID) return 'RecycleBin'
  if (uuid === RECORDING_LIBRARY_UUID) return 'RecordingLibrary'
  if (uuid === NETEASE_DOWNLOADED_UUID) return 'NeteaseDownloaded'
  if (isNeteasePlaylistUuid(uuid)) return 'NeteasePlaylist'
  const dirPath = normalizeLibraryPath(libraryUtils.findDirPathByUuid(uuid))
  if (dirPath === 'library/FilterLibrary' || dirPath.startsWith('library/FilterLibrary/')) {
    return 'FilterLibrary'
  }
  if (dirPath === 'library/CuratedLibrary' || dirPath.startsWith('library/CuratedLibrary/')) {
    return 'CuratedLibrary'
  }
  if (dirPath === 'library/SetLibrary' || dirPath.startsWith('library/SetLibrary/')) {
    return 'SetLibrary'
  }
  if (dirPath === 'library/MixtapeLibrary' || dirPath.startsWith('library/MixtapeLibrary/')) {
    return 'MixtapeLibrary'
  }
  return ''
}
const resolveLibraryLabel = (libraryName: PaneSourceLabel | '') => {
  switch (libraryName) {
    case 'FilterLibrary':
      return t('library.filter')
    case 'CuratedLibrary':
      return t('library.curated')
    case 'SetLibrary':
      return t('library.setLibrary')
    case 'MixtapeLibrary':
      return t('library.mixtapeLibrary')
    case 'ExternalPlaylist':
      return t('library.externalPlaylist')
    case 'RecycleBin':
      return t('recycleBin.recycleBin')
    case 'RecordingLibrary':
      return t('library.recordingLibrary')
    case 'NeteaseDownloaded':
      return t('netease.downloaded')
    case 'NeteasePlaylist':
      return t('library.neteaseLibrary')
    default:
      return ''
  }
}
const savedSongFilters = useSavedSongFiltersStore()
const resolveSongsPaneTitle = (pane: SplitSongsAreaPaneKey | 'single') => {
  const paneState = runtime.songsAreaPanels.panes[pane]
  const uuid = paneState.songListUUID
  if (!uuid) return t('playlist.noPanePlaylist')
  if (isSavedSongFilterUuid(uuid)) {
    const item = savedSongFilters.get(runtime.libraryTree.uuid, uuid)
    return item?.name || t('savedFilters.heading')
  }
  if (paneState.djPlaylist) {
    const browser = paneState.djPlaylist.browser
    const findPath = (nodes: typeof browser.treeNodes): string[] | undefined => {
      for (const node of nodes) {
        if (node.id === browser.selectedPlaylistId) return [getPlaylistNodeDisplayName(node)]
        const childPath = node.children?.length ? findPath(node.children) : undefined
        if (childPath) return [getPlaylistNodeDisplayName(node), ...childPath]
      }
    }
    return [browser.selectedSourceName, ...(findPath(browser.treeNodes) || [])].filter(Boolean)
  }
  const libraryLabel = resolveLibraryLabel(resolveLibrarySelectionBySongListUUID(uuid))
  const dirName = libraryUtils.getLibraryTreeByUUID(uuid)?.dirName || ''
  if (!libraryLabel) return dirName
  if (!dirName) return libraryLabel
  return `${libraryLabel} / ${dirName}`
}
watch(
  () => runtime.songsArea.songListUUID,
  (uuid) => {
    // Local navigation can set the active list ID directly. Release the previous DJ source
    // before rendering the new list. DJ smart playlists also use their own list IDs.
    if (runtime.songsArea.djPlaylist && !isDjPlaylistKey(uuid) && !isSavedSongFilterUuid(uuid)) {
      runtime.songsArea.djPlaylist = undefined
    }
    if (runtime.libraryAreaSelected === 'QqMusicLibrary' && isQqPlaylistUuid(uuid)) {
      runtime.lastSongListUUIDByLibrary.QqMusicLibrary = uuid
      return
    }
    if (
      runtime.libraryAreaSelected === 'NeteaseLibrary' &&
      (uuid === NETEASE_DOWNLOADED_UUID || isNeteasePlaylistUuid(uuid))
    ) {
      runtime.lastSongListUUIDByLibrary.NeteaseLibrary = uuid
      return
    }
    if (
      !uuid ||
      uuid === EXTERNAL_PLAYLIST_UUID ||
      uuid === RECYCLE_BIN_UUID ||
      uuid === RECORDING_LIBRARY_UUID ||
      uuid === NETEASE_DOWNLOADED_UUID ||
      isNeteasePlaylistUuid(uuid)
    ) {
      return
    }
    const currentLibrary = runtime.libraryAreaSelected
    if (!isCoreLibraryName(currentLibrary)) return
    if (!isPlaylistUnderLibrary(uuid, currentLibrary)) return
    runtime.lastSongListUUIDByLibrary[currentLibrary] = uuid
  }
)
watch(
  () => runtime.libraryAreaSelected,
  (val, oldVal) => {
    librarySelected.value = val
    triggerLibrarySwitchAnimation(oldVal === undefined)
  },
  { immediate: true }
)
const librarySelectedChange = (item: { name: string }) => {
  if (item.name == librarySelected.value) {
    return
  }
  librarySelected.value = item.name
}
const dragOverExternalPane = ref<SongsAreaPaneKey | null>(null)
const isExternalPlaylistView = computed(() => runtime.libraryAreaSelected === 'ExternalPlaylist')
const isRecycleBinView = computed(() => runtime.libraryAreaSelected === 'RecycleBin')
const isRecordingLibraryView = computed(() => runtime.libraryAreaSelected === 'RecordingLibrary')
const isMixtapeLibraryView = computed(() => runtime.libraryAreaSelected === 'MixtapeLibrary')
const isPioneerDeviceLibraryView = computed(
  () => runtime.libraryAreaSelected === 'PioneerDeviceLibrary'
)
const qqLibraryOpen = computed(
  () => runtime.libraryAreaSelected === 'QqMusicLibrary' && !icloudOpen.value
)
const qqDestinationLibrary = computed(() =>
  runtime.libraryTree.children?.find((item) => item.dirName === qqDropTarget.value)
)
const isLibraryPanelHidden = computed(
  () =>
    !icloudOpen.value &&
    (isExternalPlaylistView.value || isRecycleBinView.value || isRecordingLibraryView.value)
)
const showMainSongPlayer = computed(
  () => runtime.mainWindowBrowseMode === 'browser' && Boolean(runtime.playingData.playingSong)
)
const isSongsAreaSplit = computed(() => runtime.songsAreaPanels.splitEnabled)
watch(
  () => [runtime.pioneerDeviceLibrary.treeNodes, runtime.pioneerDeviceLibrary.loading],
  () => syncDjPlaylistTree(runtime)
)
watch(
  () => [
    isPioneerDeviceLibraryView.value,
    runtime.pioneerDeviceLibrary.selectedSourceKey,
    runtime.pioneerDeviceLibrary.selectedSourceRootPath,
    runtime.pioneerDeviceLibrary.selectedLibraryType,
    runtime.pioneerDeviceLibrary.selectedPlaylistId
  ],
  () => {
    if (isPioneerDeviceLibraryView.value && runtime.pioneerDeviceLibrary.selectedPlaylistId > 0)
      openDjPlaylist(runtime, runtime.pioneerDeviceLibrary.selectedPlaylistId)
  },
  { flush: 'post', immediate: true }
)
const visiblePaneViews = useSongsAreaPaneViews(runtime.songsAreaPanels.panes, isSongsAreaSplit)
const showEmptyRecycleBinButton = computed(
  () =>
    isRecycleBinView.value &&
    runtime.songsArea.songListUUID === RECYCLE_BIN_UUID &&
    runtime.songsArea.totalSongCount > 0
)
const showSingleSongsAreaHeader = computed(
  () =>
    !isSongsAreaSplit.value &&
    !singlePaneHeaderRevealPending.value &&
    Boolean(runtime.songsAreaPanels.panes.single.songListUUID)
)

// ── 网易云「查看已下载」的合计 ────────────────────────────────────────────────
// 只在打开这个视图时查一次主进程的聚合，不把整张表拉过来算。
const neteaseDownloadedSummary = ref<NeteaseDownloadedSummary>({
  count: 0,
  totalBytes: 0,
  orphanCount: 0,
  orphanSongIds: []
})
const neteaseSummaryText = computed(() =>
  formatNeteaseDownloadedSummary(neteaseDownloadedSummary.value)
)
const hasVisibleNeteaseDownloadedPane = computed(() =>
  visiblePaneViews.value.some(
    ({ pane }) => runtime.songsAreaPanels.panes[pane].songListUUID === NETEASE_DOWNLOADED_UUID
  )
)
let neteaseSummaryReqSeq = 0
let homePageDisposed = false
const neteaseOrphanBusy = ref(false)
const refreshNeteaseSummary = async () => {
  if (!hasVisibleNeteaseDownloadedPane.value) return
  const reqSeq = ++neteaseSummaryReqSeq
  const summary = await loadNeteaseDownloadedSummary()
  if (homePageDisposed || reqSeq !== neteaseSummaryReqSeq) return
  neteaseDownloadedSummary.value = summary
}
const handleCleanupNeteaseOrphans = async () => {
  if (neteaseOrphanBusy.value) return
  neteaseOrphanBusy.value = true
  try {
    await cleanupNeteaseOrphans(neteaseDownloadedSummary.value)
  } finally {
    if (!homePageDisposed) neteaseOrphanBusy.value = false
  }
}
watch(
  hasVisibleNeteaseDownloadedPane,
  (visible) => {
    if (!visible) return
    void refreshNeteaseSummary()
  },
  { immediate: true }
)
const handleNeteaseDownloadedChanged = () => {
  void refreshNeteaseSummary()
}
emitter.on('netease/downloadedChanged', handleNeteaseDownloadedChanged)
const setPendingTextByPane = computed<Record<'single' | 'left' | 'right', string>>(() => {
  const result = { single: '', left: '', right: '' }
  for (const pane of ['single', 'left', 'right'] as const) {
    const paneState = runtime.songsAreaPanels.panes[pane]
    const node = libraryUtils.getLibraryTreeByUUID(paneState.songListUUID)
    if (node?.type !== 'setList') continue
    let count = 0
    const songs = paneState.songInfoArr || []
    for (let i = 0; i < songs.length; i++) {
      if (songs[i]?.neteasePendingDownload) count += 1
    }
    if (count > 0) result[pane] = t('netease.setPendingCount', { count })
  }
  return result
})
const resolveSetPendingText = (pane: 'single' | 'left' | 'right') =>
  setPendingTextByPane.value[pane]
const handleNeteaseSetPendingUpdated = (
  _event: unknown,
  payload?: { playlistUuids?: string[] }
) => {
  const uuids = Array.isArray(payload?.playlistUuids) ? payload.playlistUuids : []
  if (uuids.length > 0) {
    emitter.emit('setList/itemsChanged', { uuids })
    emitter.emit('playlistContentChanged', { uuids })
  }
  emitter.emit('netease/downloadedChanged')
}
const handleQqSetUpdated = (_event: unknown, payload: { playlistUuids: string[] }) => {
  const uuids = payload.playlistUuids
  emitter.emit('setList/itemsChanged', { uuids })
  emitter.emit('playlistContentChanged', { uuids })
  emitter.emit('qqmusic/downloadedChanged')
}
window.electron.ipcRenderer.on('qqmusic:set-updated', handleQqSetUpdated)
onUnmounted(() =>
  window.electron.ipcRenderer.removeListener('qqmusic:set-updated', handleQqSetUpdated)
)
window.electron.ipcRenderer.on('netease:set-pending-updated', handleNeteaseSetPendingUpdated)
onUnmounted(() => {
  homePageDisposed = true
  emitter.off('netease/downloadedChanged', handleNeteaseDownloadedChanged)
  window.electron.ipcRenderer.removeListener(
    'netease:set-pending-updated',
    handleNeteaseSetPendingUpdated
  )
})

const {
  splitSongsAreaRef,
  splitSongsAreaStyle,
  splitDividerHovered,
  isSongsAreaSplitDividerResizing,
  splitDividerPercent,
  startSongsAreaSplitResize,
  resetSongsAreaSplitRatio,
  handleSongsAreaSplitDividerKeydown
} = useSongsAreaSplitDivider({
  runtime,
  isSongsAreaSplit,
  persistLayoutConfig: persistRuntimeLayoutConfig
})

watch(
  () => runtime.songsAreaPanels.panes.single.songListUUID,
  (nextUUID, previousUUID) => {
    if (runtime.songsAreaPanels.splitEnabled || isPioneerDeviceLibraryView.value) {
      clearSinglePaneHeaderRevealTimer()
      singlePaneHeaderRevealPending.value = false
      return
    }
    if (!previousUUID && nextUUID) {
      deferSinglePaneHeaderReveal()
      return
    }
    if (!nextUUID) {
      clearSinglePaneHeaderRevealTimer()
      singlePaneHeaderRevealPending.value = false
    }
  }
)

watch(
  () => [runtime.songsAreaPanels.splitEnabled, isPioneerDeviceLibraryView.value],
  ([splitEnabled, pioneerView]) => {
    if (!splitEnabled && !pioneerView) return
    clearSinglePaneHeaderRevealTimer()
    singlePaneHeaderRevealPending.value = false
  }
)
const isSplitPaneActive = (pane: SongsAreaPaneKey) => runtime.songsAreaPanels.activePane === pane
const handleSplitPaneMouseDown = (pane: SongsAreaPaneKey) => {
  // 激活歌曲操作的目标面板，不联动左侧正在浏览的库。
  activateSongsAreaPane(runtime, pane)
}
const handleSplitPaneClose = (pane: SplitSongsAreaPaneKey) => {
  const remainingPane = getSongsAreaOppositePane(pane)
  exitSongsAreaSplit(runtime, remainingPane)
}
const handleSinglePaneClose = () => {
  runtime.clearSongsAreaPaneState('single')
  runtime.setSongsAreaActivePane('single')
}

const clearMainPlayerPlaybackState = () => {
  const hasPlayingState =
    Boolean(runtime.playingData.playingSong) ||
    Boolean(runtime.playingData.playingSongListUUID) ||
    runtime.playingData.playingSongListData.length > 0
  if (!hasPlayingState) return
  try {
    emitter.emit('waveform-preview:stop', { reason: 'switch' })
  } catch {}
  runtime.playerReady = false
  runtime.isSwitchingSong = false
  runtime.playingData.playingSong = null
  runtime.playingData.playingSongListUUID = ''
  runtime.playingData.playingSongListData = []
}

watch(
  () => runtime.mainWindowBrowseMode,
  (mode, previousMode) => {
    if (mode !== 'browser' && previousMode === 'browser') {
      clearMainPlayerPlaybackState()
    }
  }
)

const isInternalSongDrag = (e: DragEvent) => {
  return (
    isSongCartDrag() ||
    (runtime.songDragActive && runtime.draggingSongFilePaths.length > 0) ||
    e.dataTransfer?.types?.includes('application/x-song-drag') ||
    e.dataTransfer?.types?.includes(ICLOUD_DRAG_MIME) ||
    e.dataTransfer?.types?.includes(qqDragMime)
  )
}
const handleDjPaneCartDragOver = (event: DragEvent) => {
  if (!isSongCartDrag()) return
  event.stopPropagation()
  reportSongCartTarget(event, { kind: 'djPlaylist' })
}
const isExternalFileDrag = (e: DragEvent) => {
  const types = e.dataTransfer?.types
  if (types?.includes('Files')) return true
  const items = e.dataTransfer?.items
  if (!items || items.length === 0) return false
  return Array.from(items).some((item) => item.kind === 'file')
}
const resolveExternalDropPane = (e: DragEvent): SongsAreaPaneKey => {
  if (!isSongsAreaSplit.value) return 'single'
  const paneAttr =
    e.target instanceof Element
      ? e.target.closest('[data-songs-pane]')?.getAttribute('data-songs-pane')
      : null
  if (paneAttr === 'left' || paneAttr === 'right') return paneAttr
  return runtime.songsAreaPanels.activePane === 'right' ? 'right' : 'left'
}

const resolveLibraryNameForSongListUuid = (uuid: string): string => {
  const roots = runtime.libraryTree.children || []
  const containsUuid = (node: {
    uuid?: string
    children?: Array<{ uuid?: string; children?: unknown[] }>
  }): boolean => {
    if (node.uuid === uuid) return true
    return (node.children || []).some((child) =>
      containsUuid(
        child as { uuid?: string; children?: Array<{ uuid?: string; children?: unknown[] }> }
      )
    )
  }
  for (const root of roots) {
    if (
      containsUuid(
        root as { uuid?: string; children?: Array<{ uuid?: string; children?: unknown[] }> }
      )
    ) {
      return root.dirName
    }
  }
  return librarySelected.value
}

const resolveExternalDropTarget = (
  pane: SongsAreaPaneKey
): { kind: 'none' | 'external-playlist' | 'local-playlist'; songListUUID: string } => {
  if (icloudOpen.value || runtime.dragItemData !== null || runtime.dragTableHeader) {
    return { kind: 'none', songListUUID: '' }
  }
  const paneState = runtime.songsAreaPanels.panes[pane]
  const uuid = paneState?.songListUUID || ''
  if (!uuid || paneState?.djPlaylist) return { kind: 'none', songListUUID: '' }
  if (uuid === EXTERNAL_PLAYLIST_UUID) return { kind: 'external-playlist', songListUUID: uuid }
  if (
    uuid === RECYCLE_BIN_UUID ||
    uuid === RECORDING_LIBRARY_UUID ||
    isSavedSongFilterUuid(uuid) ||
    isNeteaseVirtualUuid(uuid) ||
    isQqPlaylistUuid(uuid)
  ) {
    return { kind: 'none', songListUUID: '' }
  }
  const node = libraryUtils.getLibraryTreeByUUID(uuid)
  if (!node || node.type !== 'songList') return { kind: 'none', songListUUID: '' }
  return { kind: 'local-playlist', songListUUID: uuid }
}

const clearExternalDropHighlight = () => {
  if (dragOverExternalPane.value !== null) dragOverExternalPane.value = null
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('dragend', clearExternalDropHighlight)
  window.addEventListener('drop', clearExternalDropHighlight)
  window.addEventListener('blur', clearExternalDropHighlight)
}
onUnmounted(() => {
  if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('dragend', clearExternalDropHighlight)
    window.removeEventListener('drop', clearExternalDropHighlight)
    window.removeEventListener('blur', clearExternalDropHighlight)
  }
})

const dragover = (e: DragEvent) => {
  if (e.dataTransfer === null) {
    throw new Error(`e.dataTransfer error: ${JSON.stringify(e.dataTransfer)}`)
  }

  // 如果是歌曲拖拽，忽略处理
  if (isInternalSongDrag(e)) {
    return
  }
  if (!isExternalFileDrag(e)) {
    dragOverExternalPane.value = null
    e.dataTransfer.dropEffect = 'none'
    return
  }

  const pane = resolveExternalDropPane(e)
  const target = resolveExternalDropTarget(pane)
  if (target.kind === 'none') {
    e.dataTransfer.dropEffect = 'none'
    dragOverExternalPane.value = null
    return
  }
  e.dataTransfer.dropEffect = 'copy'
  dragOverExternalPane.value = pane
}
const dragleave = (e: DragEvent) => {
  if (e.dataTransfer === null) {
    throw new Error(`e.dataTransfer error: ${JSON.stringify(e.dataTransfer)}`)
  }

  // 如果是歌曲拖拽，忽略处理
  if (isInternalSongDrag(e)) {
    return
  }
  const current = e.currentTarget
  const related = e.relatedTarget
  if (current instanceof Node && related instanceof Node && current.contains(related)) {
    return
  }
  dragOverExternalPane.value = null
}

const drop = async (e: DragEvent) => {
  if (e.dataTransfer === null) {
    throw new Error(`e.dataTransfer error: ${JSON.stringify(e.dataTransfer)}`)
  }

  // 如果是歌曲拖拽，忽略处理
  if (isInternalSongDrag(e)) {
    return
  }
  dragOverExternalPane.value = null
  if (!isExternalFileDrag(e)) {
    e.dataTransfer.dropEffect = 'none'
    return
  }

  const pane = resolveExternalDropPane(e)
  const target = resolveExternalDropTarget(pane)
  if (target.kind === 'none') {
    e.dataTransfer.dropEffect = 'none'
    return
  }

  if (target.kind === 'external-playlist') {
    const filePaths: string[] = []
    for (const item of Array.from(e.dataTransfer.files)) {
      const resolved = window.api.showFilesPath(item)
      if (resolved) {
        filePaths.push(resolved)
      }
    }
    if (filePaths.length) {
      try {
        await appendExternalPlaylistFromPaths(filePaths)
      } catch (error) {
        console.error('[external-playlist] append failed', error)
      }
    }
    return
  }

  const targetSongListUUID = target.songListUUID
  const filePaths: string[] = []
  for (const item of Array.from(e.dataTransfer.files)) {
    const resolved = window.api.showFilesPath(item)
    if (resolved) filePaths.push(resolved)
  }
  if (!filePaths.length) return

  if (runtime.isProgressing) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('import.waitForTask')],
      confirmShow: false
    })
    return
  }

  const songListPath = libraryUtils.findDirPathByUuid(targetSongListUUID)
  const isSongListPathExist = await window.electron.ipcRenderer.invoke(
    'dirPathExists',
    songListPath
  )
  if (!isSongListPathExist) {
    await confirm({
      title: t('common.error'),
      content: [t('library.notExistOnDisk')],
      confirmShow: false
    })
    const libraryTree = libraryUtils.getLibraryTreeByUUID(targetSongListUUID)
    if (libraryTree === null) return
    const fatherDirData = libraryUtils.getFatherLibraryTreeByUUID(targetSongListUUID)
    if (fatherDirData === null || fatherDirData.children === undefined) return
    libraryUtils.updatePlayingState(libraryTree)
    const deleteIndex = fatherDirData.children.findIndex((child) => child === libraryTree)
    if (deleteIndex >= 0) {
      for (const child of fatherDirData.children) {
        if (
          child !== libraryTree &&
          child.order &&
          libraryTree.order &&
          child.order > libraryTree.order
        ) {
          child.order--
        }
      }
      fatherDirData.children.splice(deleteIndex, 1)
      libraryUtils.diffLibraryTreeExecuteFileOperation()
    }
    return
  }
  const result = await dropIntoDialog({
    songListUuid: targetSongListUUID,
    libraryName: resolveLibraryNameForSongListUuid(targetSongListUUID)
  })
  if (result === 'cancel') {
    return
  }
  if (runtime.isProgressing) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('import.waitForTask')],
      confirmShow: false
    })
    return
  }
  runtime.importingSongListUUID = result.importingSongListUUID
  runtime.isProgressing = true
  window.electron.ipcRenderer.send('startImportSongs', {
    filePaths: filePaths,
    songListPath: result.songListPath,
    isDeleteSourceFile: result.isDeleteSourceFile,
    isComparisonSongFingerprint: result.isComparisonSongFingerprint,
    isPushSongFingerprintLibrary: result.isPushSongFingerprintLibrary,
    deduplicateMode: result.deduplicateMode,
    songListUUID: result.importingSongListUUID
  })
}
</script>
<template>
  <div style="display: flex; height: 100%; min-width: 0; overflow: hidden">
    <ExternalPlaybackStatus />
    <AutoImportHost />
    <SavedFilterEditorHost
      v-if="savedFilterEditor"
      :request="savedFilterEditor"
      @close="savedFilterEditor = undefined"
    />
    <librarySelectArea
      style="flex-shrink: 0"
      @library-selected-change="librarySelectedChange"
    ></librarySelectArea>
    <div style="flex-grow: 1; min-width: 0; overflow: hidden">
      <div
        ref="mainContentRef"
        class="mainContent"
        :class="{ 'mainContent--with-player': showMainSongPlayer }"
        :style="{ '--library-preferred-width': runtime.layoutConfig.libraryAreaWidth + 'px' }"
      >
        <div
          v-show="!isLibraryPanelHidden"
          class="libraryPanel"
          data-user-guide-target="library-tree"
          style="border-right: 1px solid var(--border); flex-shrink: 0"
          :class="{ librarySwitching }"
          :inert="runtime.layoutConfig.libraryAreaWidth <= 0"
          :aria-hidden="runtime.layoutConfig.libraryAreaWidth <= 0 || undefined"
        >
          <QqMusicLibrary v-if="qqLibraryOpen" />
          <libraryArea
            v-else-if="qqDestinationLibrary"
            :key="qqDestinationLibrary.uuid"
            :uuid="qqDestinationLibrary.uuid"
          />
          <IcloudFolderTree v-if="icloudOpen" v-show="!icloudSongDragging" />
          <template
            v-if="!qqLibraryOpen && !qqDestinationLibrary && (!icloudOpen || icloudSongDragging)"
          >
            <pioneerDeviceLibraryArea
              v-if="isPioneerDeviceLibraryView && !icloudOpen"
              style="width: 100%; height: 100%"
            />
            <div v-else class="localLibraryTreePanel">
              <div
                v-for="item of runtime.libraryTree.children"
                :key="item.uuid"
                v-show="
                  (icloudSongDragging &&
                  !['FilterLibrary', 'CuratedLibrary'].includes(librarySelected)
                    ? 'FilterLibrary'
                    : librarySelected) === item.dirName
                "
                style="width: 100%; height: 100%"
              >
                <libraryArea :uuid="item.uuid"></libraryArea>
              </div>

              <div
                v-if="runtime.libraryTreeLoading"
                class="localLibraryTreeLoading"
                role="status"
                aria-live="polite"
              >
                <span class="localLibraryTreeLoadingSpinner" aria-hidden="true"></span>
                <span>{{ t('common.loading') }}</span>
              </div>
            </div>
          </template>
        </div>
        <div
          v-show="!isLibraryPanelHidden"
          class="dragBar"
          :class="{
            dragBarHovered: isHovered,
            dragBarCollapsed: runtime.layoutConfig.libraryAreaWidth <= 0
          }"
          role="separator"
          aria-orientation="vertical"
          tabindex="0"
          :aria-valuenow="runtime.layoutConfig.libraryAreaWidth"
          aria-valuemin="0"
          @mousedown="startResize"
          @dblclick.stop.prevent="toggleLibrarySidebarCollapsed"
          @keydown="handleLibraryDragBarKeydown"
          @mouseenter="handleMouseEnter"
          @mouseleave="handleMouseLeave"
        ></div>
        <div
          class="songs-area-content"
          style="
            flex: 1;
            background-color: var(--bg);
            border: 1px solid transparent;
            min-width: 0;
            overflow: hidden;
          "
          :class="{
            songsAreaDragHoverBorder: !isSongsAreaSplit && dragOverExternalPane === 'single'
          }"
          @dragover.stop.prevent="dragover"
          @dragleave.stop="dragleave"
          @drop.stop.prevent="drop"
        >
          <SongsAreaPreviewHost />
          <IcloudLibraryPanel v-if="icloudOpen" />
          <div
            v-else
            ref="splitSongsAreaRef"
            :class="isSongsAreaSplit ? 'splitSongsArea' : 'singleSongsAreaShell'"
            :style="isSongsAreaSplit ? splitSongsAreaStyle : undefined"
          >
            <div
              v-for="{ pane, viewId } in visiblePaneViews"
              :key="viewId"
              :data-songs-pane="pane"
              :class="
                isSongsAreaSplit
                  ? [
                      'splitSongsAreaPane',
                      `splitSongsAreaPane--${pane}`,
                      {
                        'is-active': isSplitPaneActive(pane),
                        songsAreaDragHoverBorder: dragOverExternalPane === pane
                      }
                    ]
                  : 'singleSongsAreaShell'
              "
              :style="!isSongsAreaSplit ? { flex: 1, minHeight: 0 } : undefined"
              @mousedown.capture="handleSplitPaneMouseDown(pane)"
            >
              <QqMusicLibrary
                v-if="isQqPlaylistUuid(runtime.songsAreaPanels.panes[pane].songListUUID)"
                :pane="pane"
                @close="pane === 'single' ? handleSinglePaneClose() : handleSplitPaneClose(pane)"
              />
              <template v-else>
                <SongsAreaPaneHeader
                  v-if="isSongsAreaSplit || showSingleSongsAreaHeader"
                  :pane="pane"
                  v-model:search-query="runtime.songsAreaPanels.panes[pane].searchQuery"
                  v-model:compatible-key-only="
                    runtime.songsAreaPanels.panes[pane].compatibleKeyOnly
                  "
                  :title="resolveSongsPaneTitle(pane)"
                  :show-empty-recycle-bin-button="showEmptyRecycleBinButton"
                  :netease-summary-text="
                    runtime.songsAreaPanels.panes[pane].songListUUID === NETEASE_DOWNLOADED_UUID
                      ? neteaseSummaryText.total
                      : resolveSetPendingText(pane)
                  "
                  :netease-orphan-count="
                    runtime.songsAreaPanels.panes[pane].songListUUID === NETEASE_DOWNLOADED_UUID
                      ? neteaseDownloadedSummary.orphanCount
                      : 0
                  "
                  :netease-orphan-busy="neteaseOrphanBusy"
                  @empty-recycle-bin="emptyRecycleBin(runtime)"
                  @cleanup-netease-orphans="handleCleanupNeteaseOrphans"
                  @close="pane === 'single' ? handleSinglePaneClose() : handleSplitPaneClose(pane)"
                />
                <pioneerSongsArea
                  v-if="runtime.songsAreaPanels.panes[pane].djPlaylist"
                  :pane="pane"
                  style="flex: 1; min-width: 0; min-height: 0"
                  @dragover="handleDjPaneCartDragOver"
                />
                <songsArea v-else :pane="pane" style="flex: 1; min-width: 0; min-height: 0" />
              </template>
            </div>
            <div
              v-if="isSongsAreaSplit"
              class="splitSongsAreaDivider"
              :class="{
                'is-hovered': splitDividerHovered,
                'is-resizing': isSongsAreaSplitDividerResizing
              }"
              role="separator"
              aria-orientation="vertical"
              tabindex="0"
              :aria-valuenow="splitDividerPercent"
              aria-valuemin="10"
              aria-valuemax="90"
              @mousedown.stop.prevent="startSongsAreaSplitResize"
              @dblclick.stop.prevent="resetSongsAreaSplitRatio"
              @keydown="handleSongsAreaSplitDividerKeydown"
              @mouseenter="splitDividerHovered = true"
              @mouseleave="splitDividerHovered = isSongsAreaSplitDividerResizing"
            ></div>
          </div>
        </div>
        <SongListSidePanel class="songs-area-side-panel" :icloud="icloudOpen" />
      </div>
      <div class="mainPlayerShell" :class="{ 'mainPlayerShell--visible': showMainSongPlayer }">
        <songPlayer />
      </div>
    </div>
    <PlayerTagsDialog v-if="tagDialog" />
  </div>
</template>
<style lang="scss" scoped src="./homePage.scss"></style>
