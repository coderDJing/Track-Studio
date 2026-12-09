<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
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
import rightClickMenu from '@renderer/components/rightClickMenu'
import WaveformPreviewCell from '@renderer/pages/modules/songsArea/SongListRows/WaveformPreviewCell.vue'
import { focusSongFromGlobalSearch } from '@renderer/utils/focusSongFromGlobalSearch'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import { formatBpmDisplay } from '@renderer/utils/bpm'
import {
  canPreviewSongCartItem,
  resolveCoreLibraryNameByUuid
} from '@renderer/utils/songCart/songCartOrigin'
import {
  canDropIntoSongCart,
  extractSongCartDraftsFromDrop
} from '@renderer/utils/songCart/songCartDragIn'
import {
  isSongCartDrag,
  loadSongCartItem,
  songCartDragSession,
  startSongCartDrag
} from '@renderer/utils/songCart/songCartDragOut'
import { CART_PANEL_WIDTH, useSongCartPosition } from './useSongCartPosition'
import { useSongCartWaveformPreview } from './useSongCartWaveformPreview'

const runtime = useRuntimeStore()
const cart = useSongCartStore()
const listRef = ref<HTMLElement | null>(null)
const panelRef = ref<HTMLElement | null>(null)
const ballDragOver = ref(false)
const panelDragOver = ref(false)
const panelGhosted = ref(false)
const insertIndex = ref<number | null>(null)
const flashingIds = ref<Set<string>>(new Set())
const visibleToast = ref<{ text: string; tone: 'ok' | 'warn' } | null>(null)
const anchorId = ref('')
let flashTimer: ReturnType<typeof setTimeout> | null = null
let toastTimer: ReturnType<typeof setTimeout> | null = null

const {
  expanded,
  ballX,
  ballY,
  panelX,
  panelY,
  moving,
  toggleExpanded,
  startBallPointer,
  startPanelHeaderPointer
} = useSongCartPosition()

const renderWidth = computed(() => CART_PANEL_WIDTH - 28)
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
  transform: `translate3d(${panelX.value}px, ${panelY.value}px, 0)`
}))

const insertLineStyle = computed(() => {
  if (insertIndex.value === null) return null
  const rowStride = 46
  const top = 4 + insertIndex.value * rowStride
  return { top: `${top}px` }
})

const hasUnavailable = computed(() => Object.keys(cart.unavailable).length > 0)

const itemDisplayTitle = (item: SongCartItem) =>
  String(item.song.title || item.song.fileName || '').trim()

const itemFullLabel = (item: SongCartItem) => {
  const title = itemDisplayTitle(item)
  const artist = String(item.song.artist || '').trim()
  return artist ? `${title} - ${artist}` : title
}

const itemMetaText = (item: SongCartItem) => {
  const bpm = item.song.bpm ? formatBpmDisplay(item.song.bpm) : ''
  const key = String(item.song.key || '').trim()
  return [bpm, key].filter((part) => part && part !== '-' && part !== '--').join(' · ')
}

const itemOriginFallbackText = (item: SongCartItem) => {
  const reasonKey = cart.unavailable[item.id]
  if (reasonKey) return t(reasonKey)
  return item.originLabel || t('songCart.origin.file')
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
      return
    }
  }
  if (event.ctrlKey || event.metaKey) {
    const exists = cart.selectedIds.includes(id)
    cart.selectedIds = exists
      ? cart.selectedIds.filter((entry) => entry !== id)
      : [...cart.selectedIds, id]
    anchorId.value = id
    return
  }
  cart.selectedIds = [id]
  anchorId.value = id
}

const handleRowDblClick = (item: SongCartItem) => {
  if (cart.unavailable[item.id]) return
  if (item.originKind === 'icloud') {
    cart.showToast(t('songCart.reason.downloadToLibraryFirst'), 'warn')
    return
  }
  loadSongCartItem(item, { kind: 'player' })
}

const handleRowDragStart = (item: SongCartItem, event: DragEvent) => {
  const selected = cart.selectedIds.includes(item.id) ? cart.selectedIds : [item.id]
  if (!cart.selectedIds.includes(item.id)) {
    cart.selectedIds = [item.id]
    anchorId.value = item.id
  }
  const orderedIds = cart.items.map((entry) => entry.id).filter((id) => selected.includes(id))
  const rowEl = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  startSongCartDrag(event, orderedIds, item.id, rowEl)
}

const handlePanelKeyDown = (event: KeyboardEvent) => {
  if (event.key !== 'Delete' && event.key !== 'Backspace') return
  if (!cart.selectedIds.length) return
  event.preventDefault()
  cart.removeItems([...cart.selectedIds])
}

const handleClearClick = async () => {
  if (!cart.count) return
  const res = await confirm({
    title: t('songCart.clear'),
    confirmText: t('common.confirm'),
    content: [t('songCart.clearConfirm', { count: cart.count })]
  })
  if (res === 'confirm') cart.clear()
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
  if (item.originKind === 'recording') {
    runtime.libraryAreaSelected = 'RecordingLibrary'
    runtime.songsArea.songListUUID = RECORDING_LIBRARY_UUID
    return
  }
  const libraryName =
    item.originKind === 'recycle'
      ? ('RecycleBin' as const)
      : resolveCoreLibraryNameByUuid(item.sourceListUuid)
  if (!libraryName) return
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
      songListUUID: item.originKind === 'recycle' ? RECYCLE_BIN_UUID : item.sourceListUuid,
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
  }
  const firstGroup: IMenu[] = []
  if (!cart.unavailable[item.id] && item.originKind !== 'icloud') {
    firstGroup.push({ menuName: 'songCart.menu.play', shortcutKey: '' })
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
  if (picked.menuName === 'songCart.menu.play') handleRowDblClick(item)
  else if (picked.menuName === 'songCart.menu.locate') void locateItem(item)
  else if (picked.menuName === 'songCart.menu.remove') cart.removeItems([...cart.selectedIds])
  else if (picked.menuName === 'songCart.menu.removeUnavailable') cart.removeUnavailable()
}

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
    :class="{
      'is-moving': moving,
      'is-accepting': isIncomingSongDrag,
      'is-drag-over': ballDragOver
    }"
    :style="ballStyle"
    :title="t('songCart.open')"
    :aria-label="t('songCart.open')"
    @mousedown="startBallPointer"
    @dragover="handleBallDragOver"
    @dragleave="handleBallDragLeave"
    @drop="handleBallDrop"
  >
    <svg
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M2.2 3.2h2.2l1.6 7.4h7.8l1.5-5.2H5.1" />
      <circle cx="7.2" cy="14" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="13.2" cy="14" r="1.2" fill="currentColor" stroke="none" />
    </svg>
    <span v-if="cart.count > 0" class="song-cart-ball__badge">{{ cart.count }}</span>
  </bubbleBoxTrigger>

  <section
    v-else
    ref="panelRef"
    class="song-cart-panel"
    :class="{ 'is-drag-over': panelDragOver, 'is-ghosted': panelGhosted }"
    :style="panelStyle"
    :aria-label="t('songCart.title')"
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
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M2.2 3.2h2.2l1.6 7.4h7.8l1.5-5.2H5.1" />
          <circle cx="7.2" cy="14" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="13.2" cy="14" r="1.2" fill="currentColor" stroke="none" />
        </svg>
        <span class="song-cart-panel__title">{{ t('songCart.title') }}</span>
        <span class="song-cart-panel__count">{{ cart.count }}</span>
      </div>
      <div class="song-cart-panel__actions">
        <bubbleBoxTrigger
          tag="button"
          type="button"
          class="song-cart-panel__toggle"
          :class="{ 'is-active': cart.autoRemoveOnDragOut }"
          :title="t('songCart.autoRemoveTip')"
          @click="cart.setAutoRemove(!cart.autoRemoveOnDragOut)"
        >
          {{ t('songCart.autoRemove') }}
        </bubbleBoxTrigger>
        <bubbleBoxTrigger tag="span" :title="t('songCart.clear')">
          <button
            type="button"
            class="song-cart-panel__icon-btn"
            :disabled="cart.count === 0"
            :aria-label="t('songCart.clear')"
            @click="handleClearClick"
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
        <bubbleBoxTrigger
          tag="button"
          type="button"
          class="song-cart-panel__icon-btn"
          :title="t('songCart.collapse')"
          :aria-label="t('songCart.collapse')"
          @click="toggleExpanded(false)"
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

    <div class="song-cart-panel__body" tabindex="0" @keydown="handlePanelKeyDown">
      <div v-if="!cart.items.length" class="song-cart-panel__empty">
        {{ panelDragOver ? t('songCart.dropHere') : t('songCart.empty') }}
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
            v-if="insertLineStyle"
            class="song-cart-panel__insert-line"
            :style="insertLineStyle"
            aria-hidden="true"
          />
          <div
            v-for="item in cart.items"
            :key="item.id"
            class="song-cart-row"
            :class="{
              'is-selected': cart.selectedIds.includes(item.id),
              'is-unavailable': Boolean(cart.unavailable[item.id]),
              'is-flash': flashingIds.has(item.id)
            }"
            draggable="true"
            @click="selectRow(item, $event)"
            @dblclick="handleRowDblClick(item)"
            @contextmenu.stop.prevent="handleRowContextMenu(item, $event)"
            @dragstart.stop="handleRowDragStart(item, $event)"
          >
            <div class="song-cart-row__top">
              <bubbleBoxTrigger
                class="song-cart-row__label"
                :title="itemFullLabel(item)"
                only-when-overflow
              >
                <span>{{ itemDisplayTitle(item) }}</span>
                <span v-if="item.song.artist" class="song-cart-row__artist">
                  – {{ item.song.artist }}
                </span>
              </bubbleBoxTrigger>
              <span v-if="itemMetaText(item)" class="song-cart-row__meta">
                {{ itemMetaText(item) }}
              </span>
              <bubbleBoxTrigger
                v-if="cart.unavailable[item.id]"
                tag="span"
                class="song-cart-row__warn"
                :title="t(cart.unavailable[item.id])"
              >
                <svg
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="8" cy="8" r="6" />
                  <path d="M8 5.2v3.3" />
                  <circle cx="8" cy="10.9" r=".65" fill="currentColor" stroke="none" />
                </svg>
              </bubbleBoxTrigger>
              <bubbleBoxTrigger
                tag="button"
                type="button"
                class="song-cart-row__remove"
                :title="t('songCart.menu.remove')"
                :aria-label="t('songCart.menu.remove')"
                @click.stop="cart.removeItems([item.id])"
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
            <div
              class="song-cart-row__wave-wrap"
              draggable="false"
              @mousedown.stop
              @dblclick.stop
              @dragstart.stop.prevent
            >
              <WaveformPreviewCell
                v-if="canPreviewSongCartItem(item) && !cart.unavailable[item.id]"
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
              <div v-else class="song-cart-row__origin-pill">
                {{ itemOriginFallbackText(item) }}
              </div>
            </div>
          </div>
        </div>
      </OverlayScrollbarsComponent>
    </div>

    <footer
      v-if="visibleToast"
      class="song-cart-panel__toast"
      :class="{ 'is-warn': visibleToast.tone === 'warn' }"
    >
      {{ visibleToast.text }}
    </footer>
  </section>
</template>

<style scoped lang="scss" src="./SongCartOverlay.scss"></style>
