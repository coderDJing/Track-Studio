<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import type { IMenu, ISongInfo } from 'src/types/globals'
import {
  SONG_CART_PATHS_MOVED_EVENT,
  type SongCartItem,
  type SongCartPathsMovedPayload
} from '@shared/songCart'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { RECORDING_LIBRARY_UUID } from '@shared/recordingLibrary'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useSongCartStore } from '@renderer/stores/songCart'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import confirm from '@renderer/components/confirmDialog'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import rightClickMenu from '@renderer/components/rightClickMenu'
import WaveformPreviewCell from '@renderer/pages/modules/songsArea/SongListRows/WaveformPreviewCell.vue'
import { focusSongFromGlobalSearch } from '@renderer/utils/focusSongFromGlobalSearch'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { createSongRowPlaybackLookup } from '@renderer/utils/songRowPlaybackIdentity'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import {
  getSongListFieldDisplayValue,
  resolveSongListKeyDisplayStyle
} from '@renderer/utils/songListFieldDisplay'
import { formatBpmDisplay } from '@renderer/utils/bpm'
import {
  canPreviewSongCartItem,
  getSongCartOriginDisplay,
  resolveCoreLibraryNameByUuid
} from '@renderer/utils/songCart/songCartOrigin'
import {
  canDropIntoSongCart,
  extractSongCartDraftsFromDrop
} from '@renderer/utils/songCart/songCartDragIn'
import {
  isSongCartDrag,
  loadSongCartItem,
  reportSongCartSelfReorder,
  songCartDragSession,
  startSongCartDrag
} from '@renderer/utils/songCart/songCartDragOut'
import { useSongCartPosition } from './useSongCartPosition'
import { useSongCartWaveformPreview } from './useSongCartWaveformPreview'

const runtime = useRuntimeStore()
const cart = useSongCartStore()
const listRef = ref<HTMLElement | null>(null)
const panelRef = ref<HTMLElement | null>(null)
const bodyRef = ref<HTMLElement | null>(null)
const ballDragOver = ref(false)
const panelDragOver = ref(false)
const panelGhosted = ref(false)
const insertIndex = ref<number | null>(null)
const flashingIds = ref<Set<string>>(new Set())
const visibleToast = ref<{ text: string; tone: 'ok' | 'warn' } | null>(null)
const anchorId = ref('')
const cursorId = ref('')
let flashTimer: ReturnType<typeof setTimeout> | null = null
let toastTimer: ReturnType<typeof setTimeout> | null = null

const {
  expanded,
  ballX,
  ballY,
  panelX,
  panelY,
  panelWidth,
  panelMaxHeight,
  bottomSafe,
  moving,
  toggleExpanded,
  startBallPointer,
  startPanelHeaderPointer
} = useSongCartPosition()

const renderWidth = computed(() => panelWidth.value - 56)
const {
  setWaveformCanvasRef,
  isWaveformPreviewActive,
  getWaveformPreviewPlayheadStyle,
  getWaveformPlaceholderText,
  getWaveformPlaceholderTitle,
  handleWaveformClick,
  handleWaveformHotCueClick,
  handleWaveformStopClick
} = useSongCartWaveformPreview({
  isOpen: expanded,
  items: computed(() => cart.items),
  unavailable: computed(() => cart.unavailable),
  renderWidth
})

const isIncomingSongDrag = computed(
  () =>
    !isSongCartDrag() &&
    runtime.songDragMode !== 'external' &&
    (runtime.songDragActive || runtime.draggingSongFilePaths.length > 0)
)

const ballStyle = computed(() => ({
  transform: `translate3d(${ballX.value}px, ${ballY.value}px, 0) scale(${ballDragOver.value ? 1.12 : 1})`
}))

const panelStyle = computed(() => ({
  width: `${panelWidth.value}px`,
  maxHeight: `min(${panelMaxHeight}px, calc(100vh - ${panelY.value + bottomSafe}px))`,
  transform: `translate3d(${panelX.value}px, ${panelY.value}px, 0)`
}))

const hasUnavailable = computed(() => Object.keys(cart.unavailable).length > 0)

const statusText = computed(() => {
  if (visibleToast.value) return visibleToast.value.text
  if (cart.selectedIds.length)
    return t('songCart.selectedCount', { count: cart.selectedIds.length })
  return cart.count ? t('songCart.dragOutHint') : ''
})

const itemDisplayTitle = (item: SongCartItem) =>
  String(item.song.title || item.song.fileName || '').trim()

const itemKey = (item: SongCartItem) =>
  getSongListFieldDisplayValue(item.song, 'key', {
    keyDisplayStyle: resolveSongListKeyDisplayStyle(runtime.setting.keyDisplayStyle),
    isDesktopRekordboxSong: false
  }) || '—'

type PlayingSourceKind = 'player' | 'top' | 'bottom' | 'edit'

type PlayingSourceEntry = {
  kind: PlayingSourceKind
  label: string
}

// 三个播放来源：浏览主播放器、双轨上/下轨（编辑模式下上轨就是编辑播放器）。
const playingSources = computed(() => {
  const decks = runtime.horizontalBrowseDecks
  const sources: Array<{ song: ISongInfo | null; kind: PlayingSourceKind; label: string }> = []
  if (runtime.playingData.playing) {
    sources.push({
      song: runtime.playingData.playingSong,
      kind: 'player',
      label: t('songCart.target.player')
    })
  }
  if (decks.topPlaying) {
    const isEdit = runtime.mainWindowBrowseMode === 'edit'
    sources.push({
      song: decks.topSong,
      kind: isEdit ? 'edit' : 'top',
      label: t(isEdit ? 'songCart.target.editPlayer' : 'songCart.target.deckTop')
    })
  }
  if (decks.bottomPlaying) {
    sources.push({
      song: decks.bottomSong,
      kind: 'bottom',
      label: t('songCart.target.deckBottom')
    })
  }
  return sources
})

const playingSourcesByItemId = computed(() => {
  const result = new Map<string, PlayingSourceEntry[]>()
  const sources = playingSources.value
  if (!sources.length || !cart.items.length) return result
  const idBySong = new Map(cart.items.map((item) => [item.song, item.id]))
  const lookup = createSongRowPlaybackLookup(
    cart.items.map((item) => item.song),
    (song) => idBySong.get(song) || ''
  )
  for (const source of sources) {
    for (const id of lookup(source.song)) {
      if (!id) continue
      const current = result.get(id)
      const entry: PlayingSourceEntry = { kind: source.kind, label: source.label }
      if (current) current.push(entry)
      else result.set(id, [entry])
    }
  }
  return result
})

const playingSourcesOf = (item: SongCartItem) => playingSourcesByItemId.value.get(item.id) || []
const hasPlayingItem = computed(() => playingSourcesByItemId.value.size > 0)

const PLAYING_BADGE_KEY: Record<PlayingSourceKind, string> = {
  player: 'songCart.playing.player',
  top: 'songCart.playing.deckTop',
  bottom: 'songCart.playing.deckBottom',
  edit: 'songCart.playing.editPlayer'
}

const playingBadgeOf = (item: SongCartItem) => {
  const sources = playingSourcesOf(item)
  if (!sources.length) return ''
  if (sources.length === 1) return t(PLAYING_BADGE_KEY[sources[0].kind])
  return t('songCart.playing.multi', {
    targets: sources.map((source) => source.label).join(' · ')
  })
}

const resolveInsertIndexFromEvent = (event: DragEvent): number => {
  const listEl = listRef.value
  if (!listEl || !cart.items.length) return cart.items.length
  const rows = Array.from(listEl.querySelectorAll<HTMLElement>('.song-cart-row'))
  for (let i = 0; i < rows.length; i += 1) {
    const rect = rows[i].getBoundingClientRect()
    if (event.clientY < rect.top + rect.height / 2) return i
  }
  return rows.length
}

const announceDropIn = (added: number, updated: number) => {
  if (added > 0 && updated > 0) {
    cart.showToast(t('songCart.result.addedAndUpdated', { added, updated }))
  } else if (added > 0) {
    cart.showToast(t('songCart.result.added', { count: added }))
  } else if (updated > 0) {
    cart.showToast(t('songCart.result.updated', { count: updated }))
  }
}

const handleBallDragOver = (event: DragEvent) => {
  if (!canDropIntoSongCart(event) || isSongCartDrag()) return
  event.preventDefault()
  event.stopPropagation()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  ballDragOver.value = true
}

const handleBallDragLeave = () => {
  ballDragOver.value = false
}

const handleBallDrop = (event: DragEvent) => {
  ballDragOver.value = false
  if (!canDropIntoSongCart(event) || isSongCartDrag()) return
  event.preventDefault()
  event.stopPropagation()
  const drafts = extractSongCartDraftsFromDrop(event)
  if (!drafts.length) return
  const { added, updated } = cart.addDrafts(drafts)
  announceDropIn(added, updated)
}

const handlePanelDragOver = (event: DragEvent) => {
  if (!canDropIntoSongCart(event)) return
  event.preventDefault()
  event.stopPropagation()
  panelDragOver.value = true
  panelGhosted.value = false
  const idx = resolveInsertIndexFromEvent(event)
  insertIndex.value = idx
  if (isSongCartDrag()) {
    reportSongCartSelfReorder(idx)
  }
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = isSongCartDrag() ? 'move' : 'copy'
  }
}

const handlePanelDragLeave = (event: DragEvent) => {
  const host = panelRef.value
  const related = event.relatedTarget as Node | null
  if (host && related && host.contains(related)) return
  panelDragOver.value = false
  insertIndex.value = null
  if (isSongCartDrag()) panelGhosted.value = true
}

const handlePanelDrop = (event: DragEvent) => {
  const dropIndex = insertIndex.value ?? cart.items.length
  panelDragOver.value = false
  insertIndex.value = null
  panelGhosted.value = false
  if (!canDropIntoSongCart(event)) return
  event.preventDefault()
  event.stopPropagation()
  if (isSongCartDrag()) {
    const movingIds = songCartDragSession.value?.itemIds || []
    if (movingIds.length) cart.reorder(movingIds, dropIndex)
    return
  }
  const drafts = extractSongCartDraftsFromDrop(event)
  if (!drafts.length) return
  const { added, updated } = cart.addDrafts(drafts, dropIndex)
  announceDropIn(added, updated)
}

const selectRow = (item: SongCartItem, event: MouseEvent) => {
  const id = item.id
  if (event.shiftKey && anchorId.value) {
    const ids = cart.items.map((entry) => entry.id)
    const from = ids.indexOf(anchorId.value)
    const to = ids.indexOf(id)
    if (from >= 0 && to >= 0) {
      const [start, end] = from <= to ? [from, to] : [to, from]
      cart.selectedIds = ids.slice(start, end + 1)
      cursorId.value = id
      return
    }
  }
  if (event.ctrlKey || event.metaKey) {
    const exists = cart.selectedIds.includes(id)
    cart.selectedIds = exists
      ? cart.selectedIds.filter((entry) => entry !== id)
      : [...cart.selectedIds, id]
    anchorId.value = id
    cursorId.value = id
    return
  }
  cart.selectedIds = [id]
  anchorId.value = id
  cursorId.value = id
}

const loadCartItemToTarget = (
  item: SongCartItem,
  target: { kind: 'player' } | { kind: 'deck'; deck: 'top' | 'bottom' }
) => {
  if (cart.unavailable[item.id]) return
  if (item.originKind === 'icloud') {
    cart.showToast(t('songCart.reason.downloadToLibraryFirst'), 'warn')
    return
  }
  loadSongCartItem(item, target)
}

const handleRowDblClick = (item: SongCartItem, event?: MouseEvent) => {
  if (runtime.mainWindowBrowseMode === 'horizontal' && event?.shiftKey) {
    loadCartItemToTarget(item, { kind: 'deck', deck: 'bottom' })
    return
  }
  loadCartItemToTarget(item, { kind: 'player' })
}

const handleRowDragStart = (item: SongCartItem, event: DragEvent) => {
  const selected = cart.selectedIds.includes(item.id) ? cart.selectedIds : [item.id]
  if (!cart.selectedIds.includes(item.id)) {
    cart.selectedIds = [item.id]
    anchorId.value = item.id
    cursorId.value = item.id
  }
  const orderedIds = cart.items.map((entry) => entry.id).filter((id) => selected.includes(id))
  const rowEl = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  startSongCartDrag(event, orderedIds, item.id, rowEl)
}

const restoreBodyFocus = () => {
  void nextTick(() => {
    if (!expanded.value) return
    const active = document.activeElement
    if (active === document.body || !panelRef.value?.contains(active)) {
      bodyRef.value?.focus({ preventScroll: true })
    }
  })
}

const collapseFromKeyboard = async () => {
  toggleExpanded(false)
  await nextTick()
  document.querySelector<HTMLButtonElement>('.song-cart-ball')?.focus({ preventScroll: true })
}

const handlePanelEscape = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  event.stopPropagation()
  void collapseFromKeyboard()
}

const handleRemoveRow = (id: string) => {
  cart.removeItems([id])
  restoreBodyFocus()
}

const handleClearCart = async () => {
  if (cart.count === 0) return
  const res = await confirm({
    title: t('songCart.clear'),
    content: [t('songCart.clearConfirmBody', { count: cart.count })],
    confirmText: t('songCart.clear'),
    destructive: true
  })
  if (res !== 'confirm') return
  cart.clear()
  anchorId.value = ''
  cursorId.value = ''
  restoreBodyFocus()
}

const handlePanelKeyDown = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229) return
  const inInteractive =
    event.target instanceof HTMLElement &&
    Boolean(event.target.closest('button, input, textarea, select, [role="button"]'))
  if (event.key === 'Escape') {
    handlePanelEscape(event)
    return
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
    if (!cart.items.length || inInteractive) return
    event.preventDefault()
    event.stopPropagation()
    cart.selectedIds = cart.items.map((item) => item.id)
    anchorId.value = cart.items[0]?.id ?? ''
    cursorId.value = cart.items[cart.items.length - 1]?.id ?? ''
    return
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (!cart.items.length) return
    if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select')) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const direction = event.key === 'ArrowDown' ? 1 : -1
    const activeId =
      (cursorId.value && cart.items.some((item) => item.id === cursorId.value)
        ? cursorId.value
        : '') ||
      cart.selectedIds[cart.selectedIds.length - 1] ||
      anchorId.value
    const currentIndex = cart.items.findIndex((item) => item.id === activeId)
    const nextIndex =
      currentIndex < 0
        ? direction === 1
          ? 0
          : cart.items.length - 1
        : Math.max(0, Math.min(cart.items.length - 1, currentIndex + direction))
    const nextItem = cart.items[nextIndex]
    if (!nextItem) return
    cursorId.value = nextItem.id
    if (event.shiftKey && anchorId.value) {
      const startIndex = cart.items.findIndex((item) => item.id === anchorId.value)
      if (startIndex >= 0) {
        const [from, to] =
          startIndex < nextIndex ? [startIndex, nextIndex] : [nextIndex, startIndex]
        cart.selectedIds = cart.items.slice(from, to + 1).map((item) => item.id)
      } else {
        cart.selectedIds = [nextItem.id]
        anchorId.value = nextItem.id
      }
    } else {
      cart.selectedIds = [nextItem.id]
      anchorId.value = nextItem.id
    }
    const rowEl = listRef.value?.children[nextIndex] as HTMLElement | undefined
    rowEl?.scrollIntoView({ block: 'nearest' })
    return
  }
  if (event.key === 'Enter') {
    if (inInteractive || event.repeat) return
    const activeId =
      (cursorId.value && cart.selectedIds.includes(cursorId.value) ? cursorId.value : '') ||
      cart.selectedIds[0]
    const target = cart.items.find((item) => item.id === activeId)
    if (!target) return
    event.preventDefault()
    event.stopPropagation()
    if (runtime.mainWindowBrowseMode === 'horizontal' && event.shiftKey) {
      loadCartItemToTarget(target, { kind: 'deck', deck: 'bottom' })
    } else {
      loadCartItemToTarget(target, { kind: 'player' })
    }
    return
  }
  if (event.key !== 'Delete' && event.key !== 'Backspace') return
  if (inInteractive || event.repeat || !cart.selectedIds.length) return
  event.preventDefault()
  cart.removeItems([...cart.selectedIds])
  restoreBodyFocus()
}

const canLocateItem = (item: SongCartItem) => {
  if (!item.sourceListUuid) return false
  if (item.originKind === 'recycle' || item.originKind === 'recording') return true
  if (item.originKind === 'library' || item.originKind === 'set' || item.originKind === 'mixtape') {
    return Boolean(resolveCoreLibraryNameByUuid(item.sourceListUuid))
  }
  return false
}

const locateItem = async (item: SongCartItem) => {
  if (!canLocateItem(item)) return
  const libraryName =
    item.originKind === 'recording'
      ? ('RecordingLibrary' as const)
      : item.originKind === 'recycle'
        ? ('RecycleBin' as const)
        : resolveCoreLibraryNameByUuid(item.sourceListUuid)
  if (!libraryName) return
  const songListUUID =
    item.originKind === 'recording'
      ? RECORDING_LIBRARY_UUID
      : item.originKind === 'recycle'
        ? RECYCLE_BIN_UUID
        : item.sourceListUuid
  const rowKey =
    item.originKind === 'set'
      ? item.song.setItemId
      : item.originKind === 'mixtape'
        ? item.song.mixtapeItemId
        : item.song.filePath
  await focusSongFromGlobalSearch(
    runtime,
    runtime.songsAreaPanels.activePane,
    {
      libraryName,
      songListUUID,
      filePath: item.song.filePath,
      rowKey
    },
    false
  )
}

const handleRowContextMenu = async (item: SongCartItem, event: MouseEvent) => {
  if (!cart.selectedIds.includes(item.id)) {
    cart.selectedIds = [item.id]
    anchorId.value = item.id
    cursorId.value = item.id
  }
  const canLoadItem = !cart.unavailable[item.id] && item.originKind !== 'icloud'
  const firstGroup: IMenu[] = []
  if (canLoadItem) {
    if (runtime.mainWindowBrowseMode === 'horizontal') {
      firstGroup.push(
        { menuName: 'songCart.menu.loadTopDeck', shortcutKey: '' },
        { menuName: 'songCart.menu.loadBottomDeck', shortcutKey: '' }
      )
    } else if (runtime.mainWindowBrowseMode === 'edit') {
      firstGroup.push({ menuName: 'songCart.menu.loadEditPlayer', shortcutKey: '' })
    } else {
      firstGroup.push({ menuName: 'songCart.menu.play', shortcutKey: '' })
    }
  }
  if (canLocateItem(item)) {
    firstGroup.push({ menuName: 'songCart.menu.locate', shortcutKey: '' })
  }
  const secondGroup: IMenu[] = [{ menuName: 'songCart.menu.remove', shortcutKey: 'Del' }]
  if (hasUnavailable.value) {
    secondGroup.push({ menuName: 'songCart.menu.removeUnavailable', shortcutKey: '' })
  }
  const menuArr = firstGroup.length ? [firstGroup, secondGroup] : [secondGroup]
  const picked = await rightClickMenu({ menuArr, clickEvent: event })
  if (picked === 'cancel') return
  if (picked.menuName === 'songCart.menu.play') loadCartItemToTarget(item, { kind: 'player' })
  else if (picked.menuName === 'songCart.menu.loadTopDeck')
    loadCartItemToTarget(item, { kind: 'deck', deck: 'top' })
  else if (picked.menuName === 'songCart.menu.loadBottomDeck')
    loadCartItemToTarget(item, { kind: 'deck', deck: 'bottom' })
  else if (picked.menuName === 'songCart.menu.loadEditPlayer')
    loadCartItemToTarget(item, { kind: 'deck', deck: 'top' })
  else if (picked.menuName === 'songCart.menu.locate') void locateItem(item)
  else if (picked.menuName === 'songCart.menu.remove') cart.removeItems([...cart.selectedIds])
  else if (picked.menuName === 'songCart.menu.removeUnavailable') cart.removeUnavailable()
}

watch(expanded, (next, prev) => {
  if (next && !prev) {
    void nextTick(() => {
      bodyRef.value?.focus({ preventScroll: true })
    })
  }
})

watch(
  () => songCartDragSession.value,
  (session) => {
    if (!session) {
      panelGhosted.value = false
      panelDragOver.value = false
      insertIndex.value = null
    }
  }
)

watch(
  () => cart.flash.token,
  () => {
    flashingIds.value = new Set(cart.flash.ids)
    if (flashTimer) clearTimeout(flashTimer)
    flashTimer = setTimeout(() => {
      flashingIds.value = new Set()
    }, 760)
  }
)

watch(
  () => cart.toast?.token,
  () => {
    const current = cart.toast
    if (!current) return
    visibleToast.value = { text: current.text, tone: current.tone }
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      visibleToast.value = null
    }, 2200)
  }
)

watch(
  () => runtime.libraryTree.uuid,
  (uuid) => {
    if (uuid) void cart.load()
  },
  { immediate: true }
)

const onPathsMoved = (_event: unknown, payload: SongCartPathsMovedPayload) => {
  if (payload?.entries?.length) cart.applyPathsMoved(payload)
}

const onSongsRemoved = (payload?: { listUUID?: string; itemIds?: string[] }) => {
  if (payload?.listUUID && Array.isArray(payload.itemIds) && payload.itemIds.length) {
    cart.handleListEntriesRemoved(payload.listUUID, payload.itemIds)
  }
}

const onMixtapeItemsRemoved = (
  _event: unknown,
  payload?: { playlistId?: string; itemIds?: string[] }
) => {
  if (payload?.playlistId && Array.isArray(payload.itemIds) && payload.itemIds.length) {
    cart.handleListEntriesRemoved(payload.playlistId, payload.itemIds)
  }
}

const onMetadataUpdated = (payload?: {
  updates?: Array<{ song: ISongInfo; oldFilePath?: string }>
}) => {
  const updates = payload?.updates
  if (!Array.isArray(updates) || !updates.length || !cart.items.length) return
  let changed = false
  for (const update of updates) {
    const matchPath = update.oldFilePath || update.song?.filePath
    if (!matchPath) continue
    for (const item of cart.items) {
      if (!sameRendererFilePath(item.song.filePath, matchPath)) continue
      item.song = { ...item.song, ...update.song, cover: null }
      changed = true
    }
  }
  if (changed) void cart.flushSave()
}

const onWindowFocus = () => {
  if (cart.items.length) void cart.refreshAvailability()
}

const onWindowDragOver = (event: DragEvent) => {
  if (!isSongCartDrag() || !panelRef.value) return
  const rect = panelRef.value.getBoundingClientRect()
  const inside =
    event.clientX >= rect.left &&
    event.clientX <= rect.right &&
    event.clientY >= rect.top &&
    event.clientY <= rect.bottom
  panelGhosted.value = !inside
}

onMounted(() => {
  window.electron.ipcRenderer.on(SONG_CART_PATHS_MOVED_EVENT, onPathsMoved)
  window.electron.ipcRenderer.on('mixtape-items-removed', onMixtapeItemsRemoved)
  emitter.on('songsRemoved', onSongsRemoved)
  emitter.on('metadataBatchUpdated', onMetadataUpdated)
  window.addEventListener('focus', onWindowFocus)
  window.addEventListener('dragover', onWindowDragOver, true)
})

onBeforeUnmount(() => {
  window.electron.ipcRenderer.removeListener(SONG_CART_PATHS_MOVED_EVENT, onPathsMoved)
  window.electron.ipcRenderer.removeListener('mixtape-items-removed', onMixtapeItemsRemoved)
  emitter.off('songsRemoved', onSongsRemoved)
  emitter.off('metadataBatchUpdated', onMetadataUpdated)
  window.removeEventListener('focus', onWindowFocus)
  window.removeEventListener('dragover', onWindowDragOver, true)
  if (flashTimer) clearTimeout(flashTimer)
  if (toastTimer) clearTimeout(toastTimer)
})
</script>

<template>
  <bubbleBoxTrigger
    v-if="!expanded"
    tag="button"
    type="button"
    class="song-cart-ball"
    data-native-space-activation
    :class="{
      'is-moving': moving,
      'is-accepting': isIncomingSongDrag,
      'is-drag-over': ballDragOver,
      'is-playing': hasPlayingItem
    }"
    :style="ballStyle"
    :title="t('songCart.open')"
    :aria-label="t('songCart.open')"
    @mousedown="startBallPointer"
    @click="$event.detail === 0 && toggleExpanded(true)"
    @dragover="handleBallDragOver"
    @dragleave="handleBallDragLeave"
    @drop="handleBallDrop"
  >
    <svg
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      stroke-width="1.45"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M5 4.2h8" />
      <path d="M3.8 6.8h10.4" />
      <path d="M2.6 9.4h12.8l-.9 5.4a1 1 0 0 1-1 .8H4.5a1 1 0 0 1-1-.8l-.9-5.4Z" />
      <path d="M7.2 12.1h3.6" />
    </svg>
    <span v-if="cart.count > 0" class="song-cart-ball__badge">{{ cart.count }}</span>
  </bubbleBoxTrigger>

  <section
    v-else
    ref="panelRef"
    class="song-cart-panel"
    data-native-space-activation
    :class="{ 'is-moving': moving, 'is-drag-over': panelDragOver, 'is-ghosted': panelGhosted }"
    :style="panelStyle"
    :aria-label="t('songCart.title')"
    @keydown.esc="handlePanelEscape"
    @dragover="handlePanelDragOver"
    @dragleave="handlePanelDragLeave"
    @drop="handlePanelDrop"
  >
    <header class="song-cart-panel__header" @mousedown="startPanelHeaderPointer">
      <div class="song-cart-panel__title-group">
        <svg
          class="song-cart-panel__icon"
          viewBox="0 0 18 18"
          fill="none"
          stroke="currentColor"
          stroke-width="1.45"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M5 4.2h8" />
          <path d="M3.8 6.8h10.4" />
          <path d="M2.6 9.4h12.8l-.9 5.4a1 1 0 0 1-1 .8H4.5a1 1 0 0 1-1-.8l-.9-5.4Z" />
          <path d="M7.2 12.1h3.6" />
        </svg>
        <span class="song-cart-panel__title">{{ t('songCart.title') }}</span>
        <span class="song-cart-panel__count">{{
          t('songCart.itemCount', { count: cart.count })
        }}</span>
      </div>
      <div class="song-cart-panel__actions">
        <bubbleBoxTrigger tag="span" :title="t('songCart.clear')">
          <button
            type="button"
            class="song-cart-panel__icon-btn song-cart-panel__icon-btn--danger"
            :disabled="cart.count === 0"
            :aria-label="t('songCart.clear')"
            @click="handleClearCart"
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.35"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M2.8 4.2h10.4M6 4.2V2.8h4v1.4M4.4 4.2l.6 9h6l.6-9" />
            </svg>
          </button>
        </bubbleBoxTrigger>
        <span class="song-cart-panel__action-sep" aria-hidden="true"></span>
        <bubbleBoxTrigger
          tag="button"
          type="button"
          class="song-cart-panel__icon-btn"
          :title="t('songCart.collapse')"
          :aria-label="t('songCart.collapse')"
          @click="void collapseFromKeyboard()"
        >
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M3.5 8h9" />
          </svg>
        </bubbleBoxTrigger>
      </div>
    </header>

    <div v-if="cart.count" class="song-cart-panel__columns song-cart-fields">
      <span>{{ t('columns.title') }}</span>
      <span>{{ t('columns.bpm') }}</span>
      <span>{{ t('columns.key') }}</span>
      <span>{{ t('columns.duration') }}</span>
    </div>

    <div
      ref="bodyRef"
      class="song-cart-panel__body"
      role="listbox"
      data-playback-list
      :aria-label="t('songCart.title')"
      aria-multiselectable="true"
      tabindex="0"
      @keydown="handlePanelKeyDown"
    >
      <div v-if="!cart.items.length" class="song-cart-panel__empty">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M3 14l3-9h12l3 9v5H3z M3 14h5l2 3h4l2-3h5" />
        </svg>
        <strong>{{ panelDragOver ? t('songCart.dropHere') : t('songCart.emptyTitle') }}</strong>
        <span>{{ t('songCart.empty') }}</span>
      </div>
      <OverlayScrollbarsComponent
        v-else
        class="song-cart-panel__scroll"
        :options="{
          scrollbars: { autoHide: 'leave', autoHideDelay: 250 },
          overflow: { x: 'hidden', y: 'scroll' }
        }"
        defer
      >
        <div ref="listRef" class="song-cart-panel__list">
          <div
            v-for="(item, index) in cart.items"
            :key="item.id"
            role="option"
            :aria-selected="cart.selectedIds.includes(item.id)"
            class="song-cart-row"
            :class="{
              'is-selected': cart.selectedIds.includes(item.id),
              'is-playing': playingSourcesOf(item).length > 0,
              'is-flash': flashingIds.has(item.id),
              'insert-before': insertIndex === index,
              'insert-after': index === cart.count - 1 && insertIndex === cart.count
            }"
            draggable="true"
            @click="selectRow(item, $event)"
            @dblclick="handleRowDblClick(item, $event)"
            @contextmenu.stop.prevent="handleRowContextMenu(item, $event)"
            @dragstart.stop="handleRowDragStart(item, $event)"
          >
            <div class="song-cart-row__top song-cart-fields">
              <div class="song-cart-row__title-group">
                <bubbleBoxTrigger
                  class="song-cart-row__title song-cart-clip"
                  :title="itemDisplayTitle(item)"
                  only-when-overflow
                >
                  {{ itemDisplayTitle(item) }}
                </bubbleBoxTrigger>
                <span v-if="playingBadgeOf(item)" class="song-cart-row__playing-badge">
                  <span class="song-cart-row__eq" aria-hidden="true"> <i /><i /><i /> </span>
                  <span>{{ playingBadgeOf(item) }}</span>
                </span>
              </div>
              <span class="song-cart-row__metric">{{ formatBpmDisplay(item.song.bpm, '—') }}</span>
              <bubbleBoxTrigger
                class="song-cart-row__metric song-cart-clip"
                :title="String(itemKey(item))"
                only-when-overflow
              >
                {{ itemKey(item) }}
              </bubbleBoxTrigger>
              <span class="song-cart-row__metric">{{ item.song.duration || '—' }}</span>
              <bubbleBoxTrigger
                tag="button"
                type="button"
                class="song-cart-row__remove"
                :title="t('songCart.menu.remove')"
                :aria-label="t('songCart.menu.remove')"
                @click.stop="handleRemoveRow(item.id)"
                @mousedown.stop
              >
                <svg
                  viewBox="0 0 12 12"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                  stroke-linecap="round"
                  aria-hidden="true"
                >
                  <path d="M3 3l6 6M9 3L3 9" />
                </svg>
              </bubbleBoxTrigger>
            </div>
            <div class="song-cart-row__details">
              <div class="song-cart-row__artist-wrap">
                <bubbleBoxTrigger
                  class="song-cart-row__artist song-cart-clip"
                  :title="item.song.artist || t('tracks.unknownArtist')"
                  only-when-overflow
                >
                  {{ item.song.artist || t('tracks.unknownArtist') }}
                </bubbleBoxTrigger>
              </div>
              <div class="song-cart-row__origin">
                <svg
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M1.5 4h5l1.4 1.5h6.6v7h-13z" />
                </svg>
                <bubbleBoxTrigger
                  class="song-cart-clip"
                  :title="getSongCartOriginDisplay(item)"
                  only-when-overflow
                >
                  {{ getSongCartOriginDisplay(item) }}
                </bubbleBoxTrigger>
              </div>
            </div>
            <div
              v-if="canPreviewSongCartItem(item) && !cart.unavailable[item.id]"
              class="song-cart-row__wave-wrap"
              draggable="false"
              @mousedown.stop
              @dblclick.stop
              @dragstart.stop.prevent
            >
              <WaveformPreviewCell
                class="song-cart-row__waveform"
                :song="item.song"
                :row-key="`cart:${item.id}`"
                :width-px="renderWidth"
                :can-preview-waveform="true"
                :is-waveform-preview-active="isWaveformPreviewActive"
                :handle-waveform-click="(_song, ev) => handleWaveformClick(item, ev)"
                :handle-waveform-stop-click="handleWaveformStopClick"
                :handle-hot-cue-click="(_song, sec) => handleWaveformHotCueClick(item, sec)"
                :set-waveform-canvas-ref="setWaveformCanvasRef"
                :get-waveform-placeholder-text="getWaveformPlaceholderText"
                :get-waveform-placeholder-title="getWaveformPlaceholderTitle"
                :get-waveform-preview-playhead-style="getWaveformPreviewPlayheadStyle"
              />
            </div>
            <div v-else-if="cart.unavailable[item.id]" class="song-cart-row__warning">
              <svg
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M8 1.8l6.4 11.7H1.6z M8 5.7v3.8 M8 10.8v1" />
              </svg>
              {{ t(cart.unavailable[item.id]) }}
            </div>
          </div>
        </div>
      </OverlayScrollbarsComponent>
    </div>

    <footer class="song-cart-panel__footer">
      <bubbleBoxTrigger
        tag="span"
        class="song-cart-panel__toggle"
        :title="t('songCart.autoRemoveTip')"
      >
        <singleCheckbox
          size="compact"
          :model-value="cart.autoRemoveOnDragOut"
          @change="cart.setAutoRemove($event)"
        >
          {{ t('songCart.autoRemove') }}
        </singleCheckbox>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="span"
        class="song-cart-panel__status song-cart-clip"
        role="status"
        :class="{ 'is-warn': visibleToast?.tone === 'warn' }"
        :title="statusText"
        only-when-overflow
      >
        {{ statusText }}
      </bubbleBoxTrigger>
    </footer>
  </section>
</template>

<style scoped lang="scss" src="./SongCartOverlay.scss"></style>
