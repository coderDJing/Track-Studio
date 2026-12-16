<script setup lang="ts">
import { planSongListMerge } from '@shared/playlistViewMerge'
import { createSongListItemComparator } from '@shared/songListItemCompare'
import type { IMenu, ISongInfo } from 'src/types/globals'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import {
  getQqPlaylistId,
  isQqPlaylistUuid,
  isQqVirtualTrackPath,
  qqPlaylistUuid,
  type QqDownloadResult,
  type QqPlaylist,
  type QqTrack
} from '@shared/qqMusic'
import { useRuntimeStore, type SongsAreaPaneKey } from '@renderer/stores/runtime'
import {
  activateSongsAreaPane,
  replaceSongsAreaPaneSongList,
  resolveSongsAreaPaneForLibraryClick,
  showSongListInPane
} from '@renderer/utils/songsAreaSplit'
import { t } from '@renderer/utils/translate'
import emitter from '@renderer/utils/mitt'
import { rendererFilePathKey, sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { beginHorizontalBrowseDeckInteraction } from '@renderer/composables/horizontalBrowse/horizontalBrowseInteractionTimeline'
import QqMusicTree from './QqMusicTree.vue'
import QqMusicSongTable from './QqMusicSongTable.vue'
import QqMusicDownloadStatus from './QqMusicDownloadStatus.vue'
import LibraryArea from './libraryArea.vue'
import { addAnalysisLockMenu } from '@renderer/utils/analysisLockActions'
import rightClickMenu from '@renderer/components/rightClickMenu'
import {
  getMusicSearchOpenFailedMessageKey,
  openMusicSearch,
  resolveMusicSearchMenuAction
} from '@renderer/utils/musicSearch'
import { createStreamingTrackMenuArr } from './songsArea/composables/songItemContextMenuMenus'
import { changeQqMusicSource as changeSource } from '@renderer/utils/qqMusicSourceActions'
import confirm from '@renderer/components/confirmDialog'
import type { LibraryTransferTarget } from '@renderer/utils/libraryTransfer'
import {
  beginQqDownloads,
  qqActiveDownloads,
  qqLastView,
  qqDownloadIssues,
  qqLibraryRequest,
  qqDropTarget,
  exportQqTracks,
  importQqTracks,
  prepareQqTrack,
  readLocalQqTrack,
  qqTrackRowPath,
  queueRow
} from '@renderer/utils/qqMusic'
import openLogin from '@renderer/components/neteaseLoginDialog'
import {
  openStreamingLibraryMenu,
  playlistImportMenuItems,
  playlistImportTarget
} from '@renderer/utils/streamingLibraryMenu'
import { importQqPlaylist } from '@renderer/utils/qqMusicPlaylistImport'
import { formatNeteaseDownloadedSummary } from '@renderer/utils/neteaseLocalFiles'
import {
  applyQqRemoval,
  beginQqPlaybackRequest,
  deleteQqLocalTracks,
  publishQqCatalogStatus,
  qqCatalog,
  readQqCatalogStatus,
  readQqDownloadOrphans,
  readQqPlaylistTracks,
  syncQqCatalog,
  type QqCatalogStatus,
  type QqTracksRemoved
} from '@renderer/utils/qqMusicCatalogView'

const props = defineProps<{ pane?: SongsAreaPaneKey }>()
const emit = defineEmits<{ close: [] }>()

const runtime = useRuntimeStore()
const paneState = props.pane ? runtime.songsAreaPanels.panes[props.pane] : undefined
const requestedId = computed(() => getQqPlaylistId(paneState?.songListUUID || ''))
const lists = computed(() => qqCatalog.lists)
const signedIn = computed(() => qqCatalog.status?.loggedIn === true)
const membership = computed(() => qqCatalog.membership)
const localCount = computed(() => qqCatalog.status?.downloaded || 0)
const syncing = computed(() => qqCatalog.syncing)
const downloadedSummary = computed(
  () =>
    formatNeteaseDownloadedSummary({
      count: localCount.value,
      totalBytes: qqCatalog.status?.totalBytes || 0,
      orphanCount: 0,
      orphanSongIds: []
    }).total
)
const notice = ref('')
const downloadBatch = ref<QqDownloadResult>()
const batchSummary = computed(() => {
  const result = downloadBatch.value
  if (!result) return ''
  const unavailable = result.failures.filter(({ issue }) => issue === 'unavailable').length
  const other = result.failures.length - unavailable
  return [
    t('qqMusic.downloadBatchSaved', { count: result.saved.length }),
    unavailable ? t('qqMusic.downloadBatchUnavailable', { count: unavailable }) : '',
    other ? t('qqMusic.downloadBatchFailed', { count: other }) : ''
  ]
    .filter(Boolean)
    .join(' · ')
})
const localList = computed<QqPlaylist>(() => ({
  id: 'downloaded',
  name: t('qqMusic.downloaded'),
  kind: 'downloaded',
  count: localCount.value
}))
const active = ref('')
const rows = ref<QqTrack[]>([])
const orphanMids = shallowRef(new Set<string>())
const tableRows = computed(() => {
  if (active.value !== 'downloaded' || !signedIn.value || !orphanMids.value.size) return rows.value
  const kept: QqTrack[] = []
  const unlisted: QqTrack[] = []
  for (const track of rows.value) {
    if (orphanMids.value.has(track.mid)) unlisted.push(track)
    else kept.push(track)
  }
  return [...kept, ...unlisted]
})
watch(
  [active, signedIn, rows, () => qqCatalog.revision, () => qqCatalog.status?.viewKey],
  async ([id, loggedIn, tracks], _, onCleanup) => {
    let current = true
    onCleanup(() => {
      current = false
    })
    if (id !== 'downloaded' || !loggedIn || !tracks.length) {
      if (orphanMids.value.size) orphanMids.value = new Set()
      return
    }
    try {
      const orphans = await readQqDownloadOrphans(tracks.map((track) => track.mid))
      if (
        current &&
        (orphans.length !== orphanMids.value.size ||
          orphans.some((mid) => !orphanMids.value.has(mid)))
      ) {
        orphanMids.value = new Set(orphans)
      }
    } catch {
      if (current && orphanMids.value.size) orphanMids.value = new Set()
    }
  }
)
const checked = computed(() => {
  const selected = new Set(paneState?.selectedSongFilePath)
  return new Set(
    rows.value
      .filter((track) => selected.has(qqTrackRowPath(active.value, track)))
      .map((track) => track.mid)
  )
})
function setChecked(mids: Set<string>) {
  if (!paneState || requestedId.value !== active.value) return
  const next = rows.value
    .filter((track) => mids.has(track.mid))
    .map((track) => qqTrackRowPath(active.value, track))
  const current = paneState.selectedSongFilePath
  if (next.length !== current.length || next.some((key, index) => key !== current[index]))
    paneState.selectedSongFilePath = next
}
const error = ref('')
const loading = ref(false)
const importing = ref(false)
const comparator = createSongListItemComparator({
  caseInsensitiveFileName: false,
  caseInsensitiveFilePath: false
})
let displayedRows: ISongInfo[] = []
let epoch = 0
let playEpoch = 0
let preparing: { mid: string; localRemoved: boolean } | undefined
let live = true
const viewRevision = ref(0)
function captureActionView() {
  const revision = viewRevision.value
  const owner = qqCatalog.status?.viewKey
  return () => live && revision === viewRevision.value && owner === qqCatalog.status?.viewKey
}
const listTitle = (p: QqPlaylist) => (p.kind === 'liked' ? t('qqMusic.liked') : p.name)
const name = computed(() => {
  const id = requestedId.value
  const p = id === 'downloaded' ? localList.value : lists.value.find((v) => v.id === id)
  return p ? listTitle(p) : t('qqMusic.name')
})
const showError = (e: unknown) => {
  error.value = e instanceof Error ? e.message : String(e)
}
const paneError = computed(() => error.value || qqCatalog.error || '')
const paneLoading = computed(
  () => loading.value || (!paneError.value && requestedId.value !== active.value)
)
const api = window.electron.ipcRenderer
function resetList() {
  ++epoch
  ++playEpoch
  preparing = undefined
  ++viewRevision.value
  setChecked(new Set())
  active.value = ''
  displayedRows = []
  rows.value = []
  loading.value = false
  downloadBatch.value = undefined
  notice.value = ''
  error.value = ''
}
function selectList(id: string, toggle = false) {
  const pane = resolveSongsAreaPaneForLibraryClick(runtime)
  const uuid = qqPlaylistUuid(id)
  if (toggle && runtime.songsAreaPanels.panes[pane].songListUUID === uuid && pane === 'single') {
    runtime.clearSongsAreaPaneState(pane)
    qqLastView.playlist = ''
    return
  }
  qqLastView.playlist = id
  if (runtime.songsAreaPanels.panes[pane].songListUUID !== uuid)
    replaceSongsAreaPaneSongList(runtime, pane, uuid)
  activateSongsAreaPane(runtime, pane)
}
async function openList(id: string, refresh = false) {
  if (!id || (id === active.value && !refresh)) return
  const request = ++epoch
  const owner = qqCatalog.status?.viewKey
  const background = refresh && id === active.value && !loading.value
  if (id !== active.value) {
    downloadBatch.value = undefined
    active.value = id
    displayedRows = []
    rows.value = []
  }
  if (!background) {
    loading.value = !rows.value.length
    error.value = ''
    notice.value = ''
  }
  try {
    const result = await readQqPlaylistTracks(id)
    if (
      !live ||
      request !== epoch ||
      owner !== qqCatalog.status?.viewKey ||
      requestedId.value !== id
    )
      return
    const next = result.map((track) => queueRow(id, track))
    const merge = await planSongListMerge({ current: displayedRows, next, comparator })
    if (
      !live ||
      request !== epoch ||
      owner !== qqCatalog.status?.viewKey ||
      requestedId.value !== id
    )
      return
    if (merge.changed) {
      const selection = checked.value
      const currentMids = new Set(result.map((track) => track.mid))
      const removed = rows.value
        .filter((track) => !currentMids.has(track.mid))
        .map((track) => track.mid)
      const source = new Map([
        ...displayedRows.map((song, index) => [song, rows.value[index]] as const),
        ...next.map((song, index) => [song, result[index]] as const)
      ])
      rows.value = merge.items.map((song) => source.get(song)!)
      displayedRows = merge.items
      setChecked(selection)
      applyQqRemoval(id, removed, 'refresh')
    }
  } catch (e) {
    if (live && request === epoch && !background) showError(e)
  } finally {
    if (request === epoch && loading.value) loading.value = false
  }
}
let downloadsDirty = false
let refreshingDownloads = false
async function applyObservedStatus(status: QqCatalogStatus) {
  const changedAccount = qqLastView.owner !== status.viewKey
  publishQqCatalogStatus(status)
  if (changedAccount) await syncQqCatalog({ sessionChanged: true })
  return changedAccount
}
function onTracksRemoved({ id, mids, source }: QqTracksRemoved) {
  const removesPending = preparing && (!mids || mids.includes(preparing.mid))
  if (preparing && removesPending && id === 'downloaded') preparing.localRemoved = true
  if (!props.pane || active.value !== id || requestedId.value !== id) return
  if (removesPending) {
    ++playEpoch
    preparing = undefined
  }
  if (source !== 'edit') return
  // A read started before the confirmed edit can still contain the removed rows.
  ++epoch
  if (!mids) {
    runtime.clearSongsAreaPaneState(props.pane)
    return
  }
  const removed = new Set(mids)
  if (rows.value.some((track) => removed.has(track.mid))) {
    const selection = checked.value
    displayedRows = displayedRows.filter((song) => !removed.has(song.qqMusicOrigin!.mid))
    rows.value = rows.value.filter((track) => !removed.has(track.mid))
    setChecked(selection)
  }
  if (loading.value) void openList(id, true)
}
async function refreshDownloads() {
  if (
    !live ||
    syncing.value ||
    importing.value ||
    loading.value ||
    refreshingDownloads ||
    !downloadsDirty
  )
    return
  refreshingDownloads = true
  try {
    while (live && downloadsDirty && !syncing.value && !importing.value && !loading.value) {
      downloadsDirty = false
      const owner = qqLastView.owner
      const status = await readQqCatalogStatus()
      if (!live || owner !== qqLastView.owner) continue
      if (syncing.value || importing.value || loading.value) {
        downloadsDirty = true
        break
      }
      if (await applyObservedStatus(status)) continue
      if (!live || owner !== qqLastView.owner) continue
      if (active.value && !loading.value) await openList(active.value, true)
    }
  } catch (e) {
    if (live) showError(e)
  } finally {
    refreshingDownloads = false
  }
}
const onDownloadsChanged = () => {
  downloadsDirty = true
  void refreshDownloads()
}
const analysisChannels = [
  'song-key-updated',
  'song-grid-updated',
  'song-grid-batch-updated',
  'song-structure-updated',
  'song-energy-updated'
] as const
const localTrackPaths = computed(
  () =>
    new Set(
      rows.value.flatMap((row) =>
        row.localFilePath ? [rendererFilePathKey(row.localFilePath)] : []
      )
    )
)
const onLocalAnalysisChanged = (
  _event: unknown,
  payload?: { filePath?: string } | { filePath?: string }[]
) => {
  const changed = Array.isArray(payload) ? payload : [payload]
  if (
    changed.some(
      (item) => item?.filePath && localTrackPaths.value.has(rendererFilePathKey(item.filePath))
    )
  )
    onDownloadsChanged()
}
emitter.on('qqmusic/downloadedChanged', onDownloadsChanged)
if (paneState) emitter.on('qqmusic/tracksRemoved', onTracksRemoved)
if (paneState) for (const channel of analysisChannels) api.on(channel, onLocalAnalysisChanged)
watch([syncing, importing, loading], () => void refreshDownloads())
async function sync(options?: { sessionChanged?: boolean }) {
  error.value = ''
  await syncQqCatalog(options)
  if (!live) return
  if (qqCatalog.error) showError(qqCatalog.error)
  else if (qqCatalog.albumError) showError(t('qqMusic.albumError'))
}

async function retryPane() {
  error.value = ''
  if (!qqCatalog.status || qqCatalog.error) {
    await sync()
  }
  if (!live || !requestedId.value) return
  if (
    requestedId.value === 'downloaded' ||
    (signedIn.value && lists.value.some((list) => list.id === requestedId.value))
  ) {
    await openList(requestedId.value, true)
  } else {
    loadRequestedList(true)
  }
}

function loadRequestedList(refresh = false) {
  if (!paneState || !live || !qqCatalog.status || !requestedId.value) return
  const id = requestedId.value
  if (id !== 'downloaded') {
    if (syncing.value) return
    if (!signedIn.value || (!qqCatalog.error && !lists.value.some((list) => list.id === id))) {
      runtime.clearSongsAreaPaneState(props.pane!)
      return
    }
  }
  void openList(id, refresh)
}

watch(requestedId, () => {
  if (paneState) resetList()
  loadRequestedList()
})
watch(
  () => qqCatalog.status?.viewKey,
  (owner, previous) => {
    if (paneState && previous !== undefined && owner !== previous) resetList()
  }
)
watch(
  () => qqCatalog.revision,
  () => loadRequestedList(true),
  { flush: 'post' }
)
async function play(row: ISongInfo, queue: ISongInfo[], shiftKey: boolean) {
  const request = ++playEpoch
  preparing = undefined
  const isLatest = beginQqPlaybackRequest()
  const id = active.value
  const listUuid = 'qqmusic:pl:' + id
  const mode = runtime.mainWindowBrowseMode
  error.value = ''
  emitter.emit('waveform-preview:stop', { reason: 'switch' })
  if (mode !== 'browser') {
    const deck = mode === 'horizontal' && shiftKey ? 'bottom' : 'top'
    beginHorizontalBrowseDeckInteraction(deck, row.filePath)
    emitter.emit('horizontalBrowse/load-song', {
      deck,
      song: row,
      sourceSongListUUID: listUuid,
      sourceSongListData: queue
    })
    return
  }
  const previous = runtime.playingData.playingSong
  const mid = row.qqMusicOrigin!.mid
  const pending = { mid, localRemoved: false }
  preparing = pending
  const isCurrent = () =>
    live &&
    isLatest() &&
    request === playEpoch &&
    requestedId.value === id &&
    runtime.mainWindowBrowseMode === mode &&
    runtime.playingData.playingSong === previous
  try {
    const ready = await prepareQqTrack(row)
    if (!isCurrent()) return
    const byMid = new Map(displayedRows.map((song) => [song.qqMusicOrigin!.mid, song]))
    const current = byMid.get(mid)
    if (!current) return
    if (!isQqVirtualTrackPath(ready.filePath)) {
      const pathChanged =
        sameRendererFilePath(row.filePath, ready.filePath) &&
        !sameRendererFilePath(current.filePath, ready.filePath)
      if (pending.localRemoved || pathChanged) return
    }
    const song = {
      ...current,
      filePath: ready.filePath,
      title: ready.title === row.title ? current.title : ready.title
    }
    byMid.set(mid, song)
    runtime.playingData.playingSongListUUID = listUuid
    runtime.playingData.playingSongListData = queue.flatMap(
      (queued) => byMid.get(queued.qqMusicOrigin!.mid) ?? []
    )
    runtime.playingData.playingSong = song
  } catch (e) {
    if (isCurrent() && displayedRows.some((song) => song.qqMusicOrigin!.mid === mid)) showError(e)
  } finally {
    if (request === playEpoch) preparing = undefined
  }
}
const editable = (id: string) =>
  lists.value.some((p) => p.id === id && (p.kind === 'created' || p.kind === 'liked'))
async function copyPreview(mid: string, target: 'FilterLibrary' | 'CuratedLibrary') {
  if (importing.value) return
  const id = active.value
  const currentView = captureActionView()
  importing.value = true
  try {
    await importQqTracks(id, [mid], target, undefined, editable(id))
    await sync()
  } catch (e) {
    if (currentView()) showError(e)
  } finally {
    importing.value = false
  }
}
async function saveTracks(id: string, mids: string[]) {
  if (!mids.length || importing.value) return
  const owner = qqLastView.owner
  const names = new Map(rows.value.map(({ mid, title }) => [mid, title]))
  const currentView = captureActionView()
  importing.value = true
  const endDownloads = beginQqDownloads(mids)
  downloadBatch.value = undefined
  error.value = ''
  notice.value = ''
  try {
    const result: QqDownloadResult = await api.invoke('qqmusic:download', id, mids)
    if (owner !== qqLastView.owner) return
    for (const { mid } of result.saved) qqDownloadIssues.value.delete(mid)
    for (const failure of result.failures) {
      qqDownloadIssues.value.set(failure.mid, failure.issue)
      failure.title ||= names.get(failure.mid) || failure.mid
    }
    if (result.saved.length) emitter.emit('qqmusic/downloadedChanged')
    if (!live) return
    if (!result.saved.length && result.failures.some(({ issue }) => issue === 'login')) {
      const status = await readQqCatalogStatus()
      if (!live || owner !== qqLastView.owner) return
      await applyObservedStatus(status)
    }
    if (currentView() && mids.length > 1) downloadBatch.value = result
  } catch (e) {
    if (currentView()) showError(e)
  } finally {
    endDownloads()
    importing.value = false
  }
}
async function cleanOrphans() {
  importing.value = true
  const owner = qqLastView.owner
  try {
    const mids: string[] = await api.invoke('qqmusic:orphans')
    if (owner !== qqLastView.owner) return
    if (!mids.length) {
      notice.value = t('qqMusic.noOrphans')
      return
    }
    const downloads = await readQqPlaylistTracks('downloaded')
    if (owner !== qqLastView.owner) return
    const names = new Map(downloads.map((track) => [track.mid, track.title]))
    const content = [
      t('qqMusic.orphanConfirm', { count: mids.length }),
      ...mids.slice(0, 12).map((mid) => names.get(mid) || mid)
    ]
    if (
      (await confirm({
        title: t('qqMusic.cleanOrphans'),
        content,
        confirmText: t('qqMusic.cleanOrphans'),
        confirmShow: true
      })) !== 'confirm'
    )
      return
    const stillMissing = new Set<string>(await api.invoke('qqmusic:orphans'))
    if (owner !== qqLastView.owner) return
    await deleteQqLocalTracks(mids.filter((mid) => stillMissing.has(mid)))
    await sync()
  } catch (e) {
    showError(e)
  } finally {
    importing.value = false
  }
}
async function signIn() {
  if (await openLogin('qqmusic')) await sync({ sessionChanged: true })
}
async function signOut() {
  if (
    (await confirm({
      title: t('qqMusic.logout'),
      content: [t('netease.logoutConfirm')],
      confirmText: t('qqMusic.logout'),
      confirmShow: true
    })) !== 'confirm'
  )
    return
  try {
    await api.invoke('qqmusic:logout')
    ++epoch
    await sync({ sessionChanged: true })
    if (live && runtime.libraryAreaSelected === 'QqMusicLibrary' && !runtime.songsArea.songListUUID)
      selectList('downloaded')
  } catch (e) {
    showError(e)
  }
}
const dropLibrary = computed(() =>
  runtime.libraryTree.children?.find((n) => n.dirName === qqDropTarget.value)
)
const targets = {
  'library.copyToFilter': 'FilterLibrary',
  'library.copyToCurated': 'CuratedLibrary',
  'library.addToSet': 'SetLibrary',
  'library.addToMixtape': 'MixtapeLibrary'
} as const
function targetFor(key: string) {
  return Object.entries(targets).find(([k]) => k === key)?.[1]
}
async function removeSelected() {
  if (importing.value || !checked.value.size) return
  const id = active.value
  const currentView = captureActionView()
  const canRemove = editable(id)
  const mids = canRemove
    ? [...checked.value]
    : rows.value
        .filter((row) => checked.value.has(row.mid) && row.localFilePath)
        .map((row) => row.mid)
  if (!mids.length) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('netease.nothingDownloadedToDelete')],
      confirmShow: false
    })
    return
  }
  importing.value = true
  try {
    await changeSource(
      id,
      canRemove ? 'netease.removeFromPlaylist' : 'netease.removeLocalFile',
      mids
    )
  } catch (e) {
    if (currentView()) showError(e)
  } finally {
    importing.value = false
  }
}
function trackMenuAvailability(track: QqTrack) {
  if (track.localFilePath) return 'downloaded'
  return qqActiveDownloads.value.has(track.mid) ? 'pending' : 'online'
}
async function songMenu(event: MouseEvent, clicked: QqTrack, initial: QqTrack[]) {
  if (importing.value) return
  const currentView = captureActionView()
  const id = active.value
  const mids = initial.map((track) => track.mid)
  const availability = initial.map(trackMenuAvailability)
  const localMids = mids.filter((_, i) => availability[i] === 'downloaded')
  const downloadMids = mids.filter((_, i) => availability[i] === 'online')
  const canRemove = editable(id)
  const selectedRows = computed(() => {
    const byMid = new Map(rows.value.map((track) => [track.mid, track]))
    return mids.flatMap((mid) => byMid.get(mid) ?? [])
  })
  const isValid = () =>
    currentView() &&
    requestedId.value === id &&
    !importing.value &&
    canRemove === editable(id) &&
    checked.value.size === mids.length &&
    selectedRows.value.length === mids.length &&
    selectedRows.value.every(
      (track, i) => checked.value.has(track.mid) && trackMenuAvailability(track) === availability[i]
    )
  const menuArr = createStreamingTrackMenuArr({
    downloadAction: id !== 'downloaded' && downloadMids.length ? 'qqMusic.download' : undefined,
    removeLocal: localMids.length > 0,
    removeLocalShortcut: canRemove ? undefined : 'Delete',
    removeFromPlaylist: canRemove,
    reveal: !!clicked.localFilePath
  })
  const handleLock = addAnalysisLockMenu(
    menuArr,
    initial.map((track) => track.localFilePath || '')
  )
  if (mids.length > 1) menuArr.push([{ menuName: 'playlist.calculateSetDuration' }])
  const choice = await rightClickMenu({
    clickEvent: event,
    menuArr,
    isValid
  })
  if (choice === 'cancel' || !isValid()) return
  if (await handleLock(choice.menuName)) return
  const selection = selectedRows.value
  const row = selection.find((track) => track.mid === clicked.mid)
  if (!row) return
  const destination = targetFor(choice.menuName)
  try {
    if (destination) {
      await importQqTracks(id, mids, destination, undefined, editable(id))
      await sync()
    } else if (choice.menuName === 'tracks.exportTracks') await exportQqTracks(id, mids)
    else if (choice.menuName === 'qqMusic.download') await saveTracks(id, downloadMids)
    else if (choice.menuName === 'netease.removeLocalFile')
      await changeSource(id, choice.menuName, localMids)
    else if (choice.menuName === 'netease.removeFromPlaylist')
      await changeSource(id, choice.menuName, mids)
    else if (choice.menuName === 'tracks.showInFileExplorer') {
      const local = await readLocalQqTrack(row.mid)
      if (local?.localFilePath && isValid()) api.send('show-item-in-folder', local.localFilePath)
    } else if (choice.menuName === 'playlist.calculateSetDuration') {
      const { default: openSetDurationDialog } =
        await import('@renderer/components/setDurationDialog')
      await openSetDurationDialog(selection.map((track) => queueRow(id, track)))
    } else {
      const action = resolveMusicSearchMenuAction(choice.menuName, row)
      if (!action) {
        const { runQqMusicTrackAction } = await import('@renderer/utils/qqMusicTrackActions')
        await runQqMusicTrackAction(
          choice.menuName,
          id,
          name.value,
          selection
            .filter(
              (track) => choice.menuName !== 'tracks.clearTrackCache' || !!track.localFilePath
            )
            .map((track) => queueRow(id, track)),
          queueRow(id, row),
          currentView
        )
        return
      }
      const messageKey = action.query
        ? (await openMusicSearch(action.provider, action.query))
          ? ''
          : getMusicSearchOpenFailedMessageKey(action.provider)
        : action.emptyMessageKey
      if (messageKey)
        await confirm({ title: t('dialog.hint'), content: [t(messageKey)], confirmShow: false })
    }
  } catch (e) {
    if (currentView()) showError(e)
  }
}
async function treeMenu(event: MouseEvent, id: string) {
  if (importing.value) return
  const currentView = captureActionView()
  const playlist = lists.value.find((p) => p.id === id)
  const canClean = () => id === 'downloaded' && signedIn.value && localCount.value > 0
  const showClean = canClean()
  const isValid = () =>
    currentView() &&
    !importing.value &&
    canClean() === showClean &&
    (id === 'downloaded' ||
      (!!playlist && lists.value.some((p) => p.id === id && p.kind === playlist.kind)))
  const edit =
    playlist?.kind === 'created'
      ? 'netease.deletePlaylist'
      : playlist?.kind === 'favorite' || playlist?.kind === 'album'
        ? 'netease.unsubscribePlaylist'
        : ''
  const choice = await rightClickMenu({
    clickEvent: event,
    isValid,
    menuArr: [
      [{ menuName: 'playlist.showInLeftPane' }, { menuName: 'playlist.showInRightPane' }],
      playlistImportMenuItems,
      ...(edit ? [[{ menuName: edit }] satisfies IMenu[]] : []),
      ...(showClean ? [[{ menuName: 'qqMusic.cleanOrphans' as const }]] : []),
      [{ menuName: 'qqMusic.sync' }]
    ]
  })
  if (choice === 'cancel' || !isValid()) return
  if (
    choice.menuName === 'playlist.showInLeftPane' ||
    choice.menuName === 'playlist.showInRightPane'
  ) {
    qqLastView.playlist = id
    showSongListInPane(
      runtime,
      choice.menuName === 'playlist.showInLeftPane' ? 'left' : 'right',
      qqPlaylistUuid(id)
    )
    return
  }
  try {
    const destination = playlistImportTarget(choice.menuName)
    if (destination) {
      importing.value = true
      try {
        await importQqPlaylist(id, destination)
      } finally {
        importing.value = false
      }
    } else if (choice.menuName === 'qqMusic.sync') await sync()
    else if (choice.menuName === 'qqMusic.cleanOrphans') await cleanOrphans()
    else if (edit && choice.menuName === edit) await changeSource(id, edit)
  } catch (e) {
    if (currentView()) showError(e)
  }
}
async function treeRootMenu(event: MouseEvent) {
  if (importing.value || syncing.value) return
  const action = await openStreamingLibraryMenu(event, {
    loggedIn: signedIn.value,
    loginLabel: 'qqMusic.login'
  })
  switch (action) {
    case 'downloaded':
      selectList('downloaded')
      break
    case 'sync':
      await sync()
      break
    case 'logout':
      await signOut()
      break
    case 'login':
      await signIn()
  }
}
async function processRequest() {
  const request = qqLibraryRequest.value
  if (paneState || !request || syncing.value || !live) return
  qqLibraryRequest.value = null
  if (request.action === 'downloaded') selectList('downloaded')
  else if (request.action === 'login') await signIn()
  else if (request.action === 'logout') await signOut()
  else await sync()
}
watch([qqLibraryRequest, syncing], () => {
  void processRequest()
})
onMounted(async () => {
  if (paneState) {
    if (!qqCatalog.status) await syncQqCatalog()
    if (live && qqCatalog.error) showError(qqCatalog.error)
    loadRequestedList()
    return
  }
  const pendingRequest = qqLibraryRequest.value
  await sync()
  await processRequest()
  if (
    live &&
    !pendingRequest &&
    runtime.libraryAreaSelected === 'QqMusicLibrary' &&
    !runtime.songsAreaPanels.splitEnabled &&
    !runtime.songsArea.songListUUID
  ) {
    const last = qqLastView.playlist
    selectList(
      last === 'downloaded' || lists.value.some((list) => list.id === last)
        ? last
        : lists.value[0]?.id || 'downloaded'
    )
  }
})
onUnmounted(() => {
  emitter.off('qqmusic/downloadedChanged', onDownloadsChanged)
  emitter.off('qqmusic/tracksRemoved', onTracksRemoved)
  if (paneState)
    for (const channel of analysisChannels) api.removeListener(channel, onLocalAnalysisChanged)
  live = false
  ++viewRevision.value
  ++epoch
  ++playEpoch
})
</script>
<template>
  <div v-if="!pane" class="qq-tree-panel">
    <LibraryArea v-if="dropLibrary" :key="dropLibrary.uuid" :uuid="dropLibrary.uuid" />
    <QqMusicTree
      v-else
      :lists="lists"
      :downloaded="localList"
      :syncing="syncing"
      @open="selectList($event, true)"
      @menu="treeMenu"
      @root-menu="treeRootMenu"
    >
      <template #title>
        {{ t('qqMusic.name') }}
        <small v-if="signedIn && membership" class="qq-membership">{{
          t('qqMusic.' + membership)
        }}</small>
      </template>
    </QqMusicTree>
    <div v-if="error" class="notice is-error" role="alert">
      <span class="notice-text">{{ error }}</span>
      <button
        type="button"
        class="notice-dismiss"
        :aria-label="t('common.close')"
        @click="error = ''"
      >
        ×
      </button>
    </div>
    <div v-else-if="notice" class="notice" role="status">
      <span class="notice-text">{{ notice }}</span>
      <button
        type="button"
        class="notice-dismiss"
        :aria-label="t('common.close')"
        @click="notice = ''"
      >
        ×
      </button>
    </div>
  </div>
  <QqMusicSongTable
    v-else-if="paneState"
    :pane="pane!"
    :id="requestedId"
    :title="
      pane === 'single' || requestedId === 'downloaded' ? name : t('qqMusic.name') + ' / ' + name
    "
    :loading="paneLoading"
    :error="paneError"
    :downloaded-summary="active === 'downloaded' ? downloadedSummary : ''"
    :orphan-count="orphanMids.size"
    :tracks="tableRows"
    :checked="checked"
    :download-issues="qqDownloadIssues"
    @select="setChecked"
    @copy-preview="copyPreview"
    @play="play"
    @menu="songMenu"
    @remove="removeSelected"
    @close="emit('close')"
    @cleanup-downloads="cleanOrphans"
    @retry="retryPane"
  >
    <template #feedback>
      <div v-if="notice" class="notice" role="status">
        <span class="notice-text">{{ notice }}</span>
        <button
          type="button"
          class="notice-dismiss"
          :aria-label="t('common.close')"
          @click="notice = ''"
        >
          ×
        </button>
      </div>
      <details v-if="downloadBatch?.failures.length" class="download-summary">
        <summary>
          <span class="download-summary-main">
            <span role="status">{{ batchSummary }}</span>
            <span class="download-summary-action">{{ t('qqMusic.downloadDetails') }}</span>
          </span>
          <button
            type="button"
            class="notice-dismiss"
            :aria-label="t('common.close')"
            @click.stop.prevent="downloadBatch = undefined"
          >
            ×
          </button>
        </summary>
        <ul>
          <li v-for="failure in downloadBatch.failures" :key="failure.mid">
            <span>{{ failure.title }}</span>
            <QqMusicDownloadStatus :status="failure.issue" />
          </li>
        </ul>
      </details>
      <div v-else-if="downloadBatch" class="notice" role="status">
        <span class="notice-text">{{ batchSummary }}</span>
        <button
          type="button"
          class="notice-dismiss"
          :aria-label="t('common.close')"
          @click="downloadBatch = undefined"
        >
          ×
        </button>
      </div>
      <div v-if="paneError && tableRows.length" class="notice is-error" role="alert">
        <span class="notice-text">{{ paneError }}</span>
        <button
          type="button"
          class="notice-dismiss"
          :aria-label="t('common.close')"
          @click="error = ''"
        >
          ×
        </button>
      </div>
    </template>
  </QqMusicSongTable>
</template>
<style scoped>
.qq-tree-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  background: var(--bg-chrome);
  overflow: hidden;
}
.qq-membership {
  margin-inline-start: 6px;
  color: var(--text-weak);
  font-size: 11px;
  font-weight: normal;
}
.download-summary {
  font-size: 13px;
  border-bottom: 1px solid var(--border);
  padding: 6px 9px;
}
.download-summary summary {
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.download-summary-main {
  min-width: 0;
  flex: 1;
}
.download-summary-action {
  margin-inline-start: 8px;
  color: var(--text-weak);
}
.download-summary ul {
  list-style: none;
  margin: 6px 0 0;
  padding: 0;
  max-height: 145px;
  overflow: auto;
}
.download-summary li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding: 3px 0;
}
.notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
  color: var(--text-weak);
  padding: 8px 9px;
  border-bottom: 1px solid var(--border);
}
.notice.is-error {
  color: var(--danger-text);
}
.notice-text {
  min-width: 0;
  flex: 1;
  overflow-wrap: anywhere;
}
.notice-dismiss {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.notice-dismiss:hover {
  background: var(--hover);
}
.notice-dismiss:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
</style>
