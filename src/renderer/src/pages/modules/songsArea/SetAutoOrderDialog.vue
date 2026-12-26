<script lang="ts">
import type { SetAutoOrderUndo } from '@shared/setAutoOrder'

const undoByPlaylist = new Map<string, SetAutoOrderUndo>()
</script>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch
} from 'vue'
import { useFixedVirtualList } from '@renderer/components/customFileSelector/useFixedVirtualList'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import PlaylistFlow from '@renderer/components/PlaylistFlow.vue'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import utils from '@renderer/utils/utils'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import rightClickMenu from '@renderer/components/rightClickMenu'
import type { IMenu } from '../../../../../types/globals'
import { getKeyDisplayText } from '@shared/keyDisplay'
import {
  type SetAutoOrderPlans,
  type SetAutoOrderView,
  buildSetAutoOrderPlans,
  getSetAutoOrderEnergy,
  SET_AUTO_ORDER_MODES,
  type SetAutoOrderMode,
  type SetAutoOrderRequest,
  type SetAutoOrderResult,
  type SetAutoOrderSong
} from '@shared/setAutoOrder'
import {
  applySetOrderBlockEdit,
  expandBlockMemberIds,
  setOrderBlockActionForOrderedIds,
  snapBlockInsertIndex,
  type SetOrderBlock
} from '@shared/setOrderBlocks'
import { useSetOrderGhostDrag } from './SetAutoOrderDialog/useSetOrderGhostDrag'
import { useSetOrderRows } from './SetAutoOrderDialog/useSetOrderRows'
import SetOrderTools from './SetAutoOrderDialog/SetOrderTools.vue'
import SetTransitionMarker from './SetAutoOrderDialog/SetTransitionMarker.vue'
import SetTransitionPanel from './SetAutoOrderDialog/SetTransitionPanel.vue'

const props = defineProps<{
  playlistUuid: string
  playlistName: string
}>()
const emit = defineEmits<{ close: []; locate: [rowKey: string] }>()
const runtime = useConfirmDialogPresence()
const scope = 'setAutoOrderDialog'
const undoKey = JSON.stringify([runtime.libraryTree.uuid, props.playlistUuid])
const undo = shallowRef(undoByPlaylist.get(undoKey))
const mode = ref<SetAutoOrderMode>('steady')
const tracks = shallowRef<SetAutoOrderSong[]>([])
const blocks = shallowRef<SetOrderBlock[]>([])
const selectedIds = ref<string[]>([])
const selectionAnchor = ref(-1)
const previewOrderIds = shallowRef<string[] | null>(null)
const draggingIds = ref<string[]>([])
const blocksDirty = ref(false)
const suppressRowClickUntil = ref(0)
const plans = shallowRef<SetAutoOrderPlans>()
const loading = ref(true)
const busy = ref(false)
const notice = ref('')
const previewError = ref<'retry' | 'restart' | null>(null)
const panel = useTemplateRef<HTMLElement>('panel')
const { dialogVisible, closeWithAnimation } = useDialogTransition()

const {
  orderedPreviewIds,
  orderedSongs,
  songsInOrder,
  preview,
  transitions,
  blockByItem,
  tableRows,
  rowKeys,
  rowIndexToTrackIndex,
  trackIndexToRowIndex
} = useSetOrderRows({ tracks, mode, plans, blocks, selectedIds, previewOrderIds })
const blockAction = computed(() =>
  setOrderBlockActionForOrderedIds(orderedPreviewIds.value, selectedIds.value, blocks.value)
)
const inspecting = ref(-1)
const rangeRunning = ref(false)
const inspectedPair = computed(() => transitions.value[inspecting.value])
watch([orderedPreviewIds, mode, busy, loading], () => {
  inspecting.value = -1
})

function updateRangeOrder(ids: string[] | null) {
  if (busy.value || loading.value || draggingIds.value.length) return
  previewOrderIds.value = ids
  const selected = new Set(selectedIds.value)
  selectedIds.value = orderedPreviewIds.value.filter((id) => selected.has(id))
  selectionAnchor.value = orderedPreviewIds.value.indexOf(selectedIds.value[0])
  notice.value = ''
}

function startOriginal() {
  if (previewOrderIds.value || blocksDirty.value) return
  selectedIds.value = []
  updateRangeOrder(tracks.value.map((song) => song.setItemId))
}
const selectionHint = computed(() => {
  if (blockAction.value === 'lock') {
    return t('playlist.setAutoOrderSelectedLockHint', { count: selectedIds.value.length })
  }
  if (blockAction.value === 'unlock') return t('playlist.setAutoOrderSelectedUnlockHint')
  if (selectedIds.value.length >= 2) return t('playlist.setAutoOrderBlockNeedRun')
  if (selectedIds.value.length === 1) {
    return t('playlist.setAutoOrderSelectedCount', { count: 1 })
  }
  return ''
})
const rowHeight = 48
const bindViewport = (element: unknown) =>
  attachViewport(element instanceof HTMLElement ? element : null)
const { viewport, visibleEntries, offsetTop, totalHeight, attachViewport, syncViewportMetrics } =
  useFixedVirtualList(tableRows, {
    rowHeight
  })
const virtual = computed(() => tableRows.value.length > 60)
const visibleRows = computed(() =>
  virtual.value ? visibleEntries.value.map((entry) => entry.item) : tableRows.value
)
const bottomSpacer = computed(
  () => totalHeight.value - offsetTop.value - visibleRows.value.length * rowHeight
)

const changed = computed(
  () => blocksDirty.value || preview.value.some(({ index }, position) => index !== position)
)
const previewNotice = computed(() => {
  if (previewError.value || loading.value) return ''
  if (notice.value || !preview.value.length) return notice.value
  const count = plans.value?.comparableEnergyCount ?? 0
  if (!count) return t('playlist.setAutoOrderNoEnergy')
  if (count < tracks.value.length / 2 || (count === 2 && tracks.value.length > 2)) {
    return t('playlist.setAutoOrderPartialEnergy', { count, total: tracks.value.length })
  }
  if (
    new Set(
      tracks.value
        .filter((song) => getSetAutoOrderEnergy(song) !== undefined)
        .map((song) => song.energyAlgorithmVersion)
        .filter(Boolean)
    ).size > 1
  )
    return t('playlist.setAutoOrderMixedEnergy')
  return changed.value ? '' : t('playlist.setAutoOrderUnchanged')
})
const displayKey = (song: SetAutoOrderSong) =>
  getKeyDisplayText(
    song.key || '',
    runtime.setting.keyDisplayStyle === 'Camelot' ? 'Camelot' : 'Classic'
  ) || '—'

const invoke = (
  request:
    | { action: 'preview' }
    | Omit<Extract<SetAutoOrderRequest, { action: 'set-blocks' }>, 'playlistUuid'>
    | Omit<Extract<SetAutoOrderRequest, { action: 'remember-view' }>, 'playlistUuid'>
    | Omit<Extract<SetAutoOrderRequest, { action: 'apply' }>, 'playlistUuid'>
    | Omit<Extract<SetAutoOrderRequest, { action: 'undo' }>, 'playlistUuid'>
): Promise<SetAutoOrderResult> =>
  window.electron.ipcRenderer.invoke('setList:auto-order', {
    playlistUuid: props.playlistUuid,
    ...request
  })

async function loadPreview(message = '') {
  let viewToRestore = captureView()
  loading.value = true
  previewError.value = null
  notice.value = message
  try {
    const result = await invoke({ action: 'preview' })
    if (result.status !== 'preview') {
      previewError.value = 'retry'
      notice.value = t(
        result.status === 'conflict'
          ? 'playlist.setAutoOrderPreviewConflict'
          : 'playlist.setAutoOrderPreviewFailed'
      )
      return
    }
    if (!result.plans || !Object.hasOwn(result, 'savedView')) {
      previewError.value = 'restart'
      notice.value = t('playlist.setAutoOrderRestartRequired')
      return
    }
    plans.value = result.plans
    tracks.value = result.tracks
    blocks.value = result.blocks ?? []
    blocksDirty.value = false
    previewOrderIds.value = null
    draggingIds.value = []
    selectedIds.value = selectedIds.value.filter((id) =>
      result.tracks.some((song) => song.setItemId === id)
    )
    viewToRestore ??= result.savedView ?? undefined
    if (viewToRestore) mode.value = viewToRestore.mode
  } catch (error) {
    console.error('[setList] load auto-order preview failed', error)
    previewError.value = 'retry'
    notice.value = t('playlist.setAutoOrderPreviewFailed')
  } finally {
    loading.value = false
  }
  if (viewToRestore) {
    await nextTick()
    await restorePreviewPosition(viewToRestore)
  }
}

function captureView(selectedRow?: HTMLTableRowElement): SetAutoOrderView | undefined {
  const host = viewport.value
  if (!host || !plans.value || loading.value || previewError.value) return
  const contentTop = host.scrollTop + (host.querySelector('thead')?.offsetHeight ?? 0)
  const row =
    selectedRow ??
    Array.from(host.querySelectorAll<HTMLTableRowElement>('tr[data-set-item-id]')).find(
      (item) => item.offsetTop + item.offsetHeight > contentTop
    )
  return {
    mode: mode.value,
    rowKey: row?.dataset.setItemId ?? '',
    rowOffset: row ? row.offsetTop - host.scrollTop : 0,
    scrollTop: host.scrollTop,
    scrollLeft: host.scrollLeft
  }
}

function finish(view?: SetAutoOrderView, locateKey?: string) {
  if (busy.value || !dialogVisible.value) return
  busy.value = true
  if (view) {
    void invoke({ action: 'remember-view', view })
      .then((result) => {
        if (result.status !== 'remembered') throw new Error(result.status)
      })
      .catch((error) => {
        console.error('[setList] save auto-order view failed', error)
        emitter.emit('songsArea/clipboardHint', {
          message: t('playlist.setAutoOrderViewSaveFailed')
        })
      })
  }
  closeWithAnimation(() => (locateKey ? emit('locate', locateKey) : emit('close')))
}

const close = () => finish(captureView())

async function restorePreviewPosition(view: SetAutoOrderView, focus = true) {
  const host = viewport.value
  const table = host?.querySelector('table')
  if (!host || !table) return
  const selector = `tr[data-set-item-id="${CSS.escape(view.rowKey)}"]`
  let top = view.scrollTop
  if (virtual.value) {
    const index = tableRows.value.findIndex(
      (row) => !row.isHint && row.song.setItemId === view.rowKey
    )
    if (index >= 0) top = (table.tHead?.offsetHeight ?? 0) + index * rowHeight - view.rowOffset
  } else {
    const row = table.querySelector<HTMLTableRowElement>(selector)
    if (row) top = row.offsetTop - view.rowOffset
  }
  host.scrollLeft = view.scrollLeft
  host.scrollTop = top
  syncViewportMetrics()
  if (!focus) return
  await nextTick()
  table.querySelector<HTMLButtonElement>(selector + ' button')?.focus({ preventScroll: true })
}

function locate(song: SetAutoOrderSong, event: MouseEvent) {
  const row = event.currentTarget instanceof HTMLElement ? event.currentTarget.closest('tr') : null
  if (row) finish(captureView(row), song.setItemId)
}

function auxiliaryScore(song: SetAutoOrderSong, field: 'highEnergyCoverageScore' | 'drivingScore') {
  const score = song.energyAnalysis?.[field]
  return getSetAutoOrderEnergy(song) !== undefined &&
    typeof score === 'number' &&
    Number.isFinite(score)
    ? score
    : '—'
}

async function save(request: Extract<Parameters<typeof invoke>[0], { action: 'apply' | 'undo' }>) {
  if (busy.value || loading.value || rangeRunning.value) return
  const view = captureView()
  busy.value = true
  notice.value = ''
  try {
    const result = await invoke({ ...request, view })
    if (result.status === 'ordered' || result.status === 'restored') {
      if (result.status === 'ordered') undoByPlaylist.set(undoKey, result.undo)
      else undoByPlaylist.delete(undoKey)
      emitter.emit('setList/itemsChanged', { uuids: [props.playlistUuid] })
      emitter.emit('songsArea/clipboardHint', {
        message: t(
          result.status === 'ordered'
            ? 'playlist.setAutoOrderDone'
            : 'playlist.setAutoOrderRestored'
        )
      })
      busy.value = false
      finish()
    } else if (result.status === 'conflict' || result.status === 'unchanged') {
      if (request.action === 'undo') {
        undoByPlaylist.delete(undoKey)
        undo.value = undefined
      }
      await loadPreview(
        t(
          request.action === 'undo'
            ? 'playlist.setAutoOrderUndoConflict'
            : 'playlist.setAutoOrderConflict'
        )
      )
    } else {
      notice.value = t('playlist.setAutoOrderFailed')
    }
  } catch (error) {
    console.error('[setList] save auto-order failed', error)
    notice.value = t('playlist.setAutoOrderFailed')
  } finally {
    busy.value = false
  }
}

const apply = () => {
  if (!changed.value || previewError.value) return
  void save({
    action: 'apply',
    mode: mode.value,
    order: {
      previousIds: tracks.value.map((song) => song.setItemId),
      orderedIds: preview.value.map(({ song }) => song.setItemId)
    },
    blocks: blocks.value.map((block) => ({ id: block.id, itemIds: [...block.itemIds] }))
  })
}
const restore = () => {
  if (undo.value) void save({ action: 'undo', undo: undo.value })
}

function currentPreviewIds() {
  return preview.value.map((row) => row.song.setItemId)
}

function selectRange(ids: string[], from: number, to: number) {
  const start = Math.min(from, to)
  const end = Math.max(from, to)
  selectedIds.value = ids.slice(start, end + 1)
  selectionAnchor.value = from
}

function selectPreviewRow(event: MouseEvent, position: number) {
  if (event.target instanceof Element && event.target.closest('button')) return
  if (Date.now() < suppressRowClickUntil.value) return
  selectPosition(event, position)
}

async function selectFromFlow(id: string, event: MouseEvent | KeyboardEvent) {
  const index = orderedPreviewIds.value.indexOf(id)
  if (index < 0 || busy.value || draggingIds.value.length) return
  selectPosition(event, index)
  await centerPreviewRow(id)
}

function inspectTransition(position: number) {
  if (busy.value || draggingIds.value.length) return
  inspecting.value = position
  if (inspectedPair.value) void centerPreviewRow(inspectedPair.value.to.setItemId)
}

async function centerPreviewRow(id: string) {
  await nextTick()
  const host = viewport.value
  if (!host) return
  const header = host.querySelector('thead')?.offsetHeight ?? 0
  const rowOffset = Math.max(header, (host.clientHeight + header - rowHeight) / 2)
  await restorePreviewPosition(
    {
      mode: mode.value,
      rowKey: id,
      rowOffset,
      scrollTop: host.scrollTop,
      scrollLeft: host.scrollLeft
    },
    false
  )
}

function selectPosition(event: MouseEvent | KeyboardEvent, position: number) {
  const ids = currentPreviewIds()
  const id = ids[position]
  if (!id) return
  if (event.shiftKey && selectionAnchor.value >= 0) {
    selectRange(ids, selectionAnchor.value, position)
    return
  }
  selectionAnchor.value = position
  if (event.metaKey || event.ctrlKey) {
    const next = new Set(selectedIds.value)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    selectedIds.value = [...next]
    return
  }
  selectedIds.value = [id]
}

function previewBlockRows() {
  return preview.value.map(({ song }) => ({
    id: song.setItemId,
    blockId: blockByItem.value.get(song.setItemId)
  }))
}

/** 按当前预览顺序算出移动后的曲目顺序；顺序不变时返回 null。 */
function buildReorderedIds(sourceIds: readonly string[], targetIndex: number) {
  const ids = currentPreviewIds()
  const moving = expandBlockMemberIds(
    ids.map((id) => ({ id, blockId: blockByItem.value.get(id) })),
    sourceIds
  )
  const movingSet = new Set(moving)
  const remaining = ids.filter((id) => !movingSet.has(id))
  const beforeCount = ids.slice(0, targetIndex).filter((id) => !movingSet.has(id)).length
  const next = [
    ...remaining.slice(0, beforeCount),
    ...ids.filter((id) => movingSet.has(id)),
    ...remaining.slice(beforeCount)
  ]
  if (next.length !== ids.length || next.every((id, index) => id === ids[index])) return null
  return { next, movingSet }
}

function reorderPreview(sourceIds: readonly string[], targetIndex: number) {
  const built = buildReorderedIds(sourceIds, targetIndex)
  if (!built) return
  previewOrderIds.value = built.next
  selectedIds.value = built.next.filter((id) => built.movingSet.has(id))
  selectionAnchor.value = built.next.indexOf(selectedIds.value[0])
}

const rowsBody = useTemplateRef<HTMLElement>('rowsBody')
const {
  insertRowIndex,
  ghostTransitionActive,
  isGhostSlotRow,
  resolveRowTransform,
  startGhostDrag,
  clearGhostDrag,
  hideNativeDragImage
} = useSetOrderGhostDrag({
  rowsRoot: rowsBody,
  viewportElement: viewport,
  resolveRowKeys: rowKeys,
  resolveTarget: (rawRowIndex, movingIds) => {
    if (rawRowIndex === null || !movingIds.length) return null
    const snapped = snapBlockInsertIndex(
      previewBlockRows(),
      movingIds,
      rowIndexToTrackIndex(rawRowIndex)
    )
    // 落回原位等于顺序没变，不该裂开缝隙。
    if (!buildReorderedIds(movingIds, snapped)) return null
    return { insertRowIndex: trackIndexToRowIndex(snapped), targetIndex: snapped }
  },
  onDrop: (target) => {
    const moving = draggingIds.value
    draggingIds.value = []
    suppressRowClickUntil.value = Date.now() + 400
    if (!target) return
    reorderPreview(moving, target.targetIndex)
  },
  countLabel: (count) => t('tracks.dragGhostCount', { count })
})

// 只在图上试排，拖出列表或取消时，原预览和提示行都保持不变。
const flowSongs = computed(() => {
  const index = insertRowIndex.value
  const trial =
    index === null ? null : buildReorderedIds(draggingIds.value, rowIndexToTrackIndex(index))
  return songsInOrder(trial?.next ?? orderedPreviewIds.value)
})

function onRowDragStart(event: DragEvent, position: number) {
  if (busy.value || loading.value || event.shiftKey || event.ctrlKey || event.metaKey) {
    event.preventDefault()
    return
  }
  const ids = currentPreviewIds()
  const id = ids[position]
  if (!id || !event.dataTransfer) {
    event.preventDefault()
    return
  }
  const selected = selectedIds.value.includes(id) ? selectedIds.value : [id]
  const moving = expandBlockMemberIds(previewBlockRows(), selected)
  draggingIds.value = moving
  selectedIds.value = moving.filter((itemId) => ids.includes(itemId))
  selectionAnchor.value = position
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', moving.join(','))
  startGhostDrag(event, {
    itemIds: moving,
    grabbedKey: 'track:' + id,
    sourceRowElement: event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  })
  if (event.isTrusted) hideNativeDragImage(event)
}

function onRowDragEnd() {
  clearGhostDrag()
  draggingIds.value = []
  suppressRowClickUntil.value = Date.now() + 400
}

function chooseMode(next: SetAutoOrderMode) {
  if ((next === mode.value && !previewOrderIds.value) || busy.value || loading.value) return
  if (previewOrderIds.value) {
    // 新锁块只保证在当前草稿里连续，原曲序仍用于对比和提交校验。
    plans.value = buildSetAutoOrderPlans(songsInOrder(previewOrderIds.value), blocks.value)
    previewOrderIds.value = null
  }
  mode.value = next
  selectedIds.value = []
  selectionAnchor.value = -1
}

function rangeIdsBetween(a: string, b: string) {
  const ids = currentPreviewIds()
  const start = ids.indexOf(a)
  const end = ids.indexOf(b)
  if (start < 0 || end < 0) return []
  return ids.slice(Math.min(start, end), Math.max(start, end) + 1)
}

function applyPreviewBlockEdit(op: 'lock' | 'unlock', itemIds: readonly string[]) {
  if (busy.value || loading.value) return
  notice.value = ''
  const next = applySetOrderBlockEdit(orderedPreviewIds.value, blocks.value, op, itemIds)
  if (!next) {
    notice.value = t(
      op === 'lock' && itemIds.length >= 2
        ? 'playlist.setAutoOrderBlockNeedRun'
        : 'playlist.setAutoOrderBlockFailed'
    )
    return
  }
  blocks.value = next
  blocksDirty.value = true
  previewOrderIds.value = currentPreviewIds()
  if (op === 'lock') selectedIds.value = [...itemIds]
  emitter.emit('songsArea/clipboardHint', {
    message: t(
      op === 'lock' ? 'playlist.setAutoOrderBlockSaved' : 'playlist.setAutoOrderBlockRemoved'
    )
  })
}

async function onPreviewContextMenu(event: MouseEvent, position: number) {
  event.preventDefault()
  event.stopPropagation()
  if (busy.value || loading.value) return
  const ids = currentPreviewIds()
  const id = ids[position]
  if (!id) return
  if (!selectedIds.value.includes(id)) {
    selectedIds.value = [id]
    selectionAnchor.value = position
  }
  const op = setOrderBlockActionForOrderedIds(
    orderedPreviewIds.value,
    selectedIds.value,
    blocks.value
  )
  const item: IMenu =
    op === 'unlock'
      ? { menuName: 'playlist.setAutoOrderUnlockBlock' }
      : {
          menuName: 'playlist.setAutoOrderLockBlock',
          disabled: op !== 'lock',
          disabledReasonKey:
            selectedIds.value.length >= 2
              ? 'playlist.setAutoOrderBlockNeedRun'
              : 'playlist.setAutoOrderBlockSelectHint'
        }
  const result = await rightClickMenu({ menuArr: [[item]], clickEvent: event })
  if (result === 'cancel' || result.disabled) return
  if (result.menuName === 'playlist.setAutoOrderUnlockBlock') {
    applyPreviewBlockEdit('unlock', selectedIds.value)
  } else if (result.menuName === 'playlist.setAutoOrderLockBlock') {
    applyPreviewBlockEdit('lock', selectedIds.value)
  }
}

function runRowLock(songId: string) {
  if (busy.value || loading.value) return
  notice.value = ''
  if (blockByItem.value.get(songId)) {
    applyPreviewBlockEdit('unlock', [songId])
    return
  }
  let itemIds: string[]
  if (selectedIds.value.includes(songId) && selectedIds.value.length >= 2) {
    itemIds = [...selectedIds.value]
  } else if (selectedIds.value.length === 1 && selectedIds.value[0] !== songId) {
    itemIds = rangeIdsBetween(selectedIds.value[0]!, songId)
  } else if (selectedIds.value.length >= 2) {
    itemIds = rangeIdsBetween(selectedIds.value[0]!, songId)
    if (itemIds.length < 2) itemIds = [...selectedIds.value, songId]
  } else {
    notice.value = t('playlist.setAutoOrderBlockSelectHint')
    selectedIds.value = [songId]
    selectionAnchor.value = currentPreviewIds().indexOf(songId)
    return
  }
  if (
    itemIds.length < 2 ||
    setOrderBlockActionForOrderedIds(orderedPreviewIds.value, itemIds, blocks.value) !== 'lock'
  ) {
    notice.value = t(
      itemIds.length >= 2
        ? 'playlist.setAutoOrderBlockNeedRun'
        : 'playlist.setAutoOrderBlockSelectHint'
    )
    selectedIds.value = [songId]
    return
  }
  applyPreviewBlockEdit('lock', itemIds)
}

function keepTabWithinDialog(event: KeyboardEvent) {
  const container = panel.value
  const ordered = container?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
  if (!ordered?.length) {
    event.preventDefault()
    return
  }
  const first = ordered[0]
  const last = ordered[ordered.length - 1]
  if (event.shiftKey && [container, first].includes(document.activeElement as HTMLElement)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

onMounted(() => {
  utils.setHotkeysScpoe(scope)
  panel.value?.focus()
  void loadPreview()
})

onUnmounted(() => {
  utils.delHotkeysScope(scope)
})
</script>

<template>
  <div class="dialog unselectable" :class="{ 'dialog-visible': dialogVisible }">
    <section
      ref="panel"
      v-dialog-drag="'.dialog-title'"
      class="inner set-auto-order-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="set-auto-order-title"
      tabindex="-1"
      @keydown.esc.stop.prevent="inspectedPair ? inspectTransition(-1) : close()"
      @keydown.tab="keepTabWithinDialog"
    >
      <header id="set-auto-order-title" class="dialog-title dialog-header">
        {{ t('playlist.setAutoOrder') }}
      </header>
      <div class="set-auto-order-content">
        <div class="set-auto-order-controls">
          <bubbleBoxTrigger
            class="set-auto-order-playlist ellipsis"
            :title="playlistName"
            only-when-overflow
          >
            {{ playlistName }}
          </bubbleBoxTrigger>
          <div class="set-auto-order-energy-setting">
            <span id="set-auto-order-energy-label">{{ t('playlist.setAutoOrderEnergy') }}</span>
            <div
              class="set-auto-order-modes"
              role="group"
              aria-labelledby="set-auto-order-energy-label"
            >
              <button
                v-for="option in SET_AUTO_ORDER_MODES"
                :key="option"
                type="button"
                :aria-pressed="mode === option"
                :disabled="busy || loading"
                @click="chooseMode(option)"
              >
                {{ t(`playlist.setAutoOrderModes.${option}`) }}
              </button>
            </div>
          </div>
        </div>
        <PlaylistFlow
          v-if="!loading && !previewError && preview.length"
          :songs="flowSongs"
          :original="tracks"
          :transition-position="ghostTransitionActive ? -1 : inspecting"
          :selected-ids="selectedIds"
          :block-ids="blockByItem"
          :disabled="busy"
          @select="selectFromFlow"
        />
        <SetOrderTools
          v-if="!loading && !previewError && preview.length"
          :songs="orderedSongs"
          :mode="mode"
          :draft="previewOrderIds"
          :blocks="blocks"
          :selected-ids="selectedIds"
          :transitions="transitions"
          :inspecting="inspecting"
          :disabled="busy || ghostTransitionActive"
          :hint="selectionHint || t('playlist.setAutoOrderDragLockGuide')"
          :can-start-original="!previewOrderIds && !blocksDirty && changed"
          @inspect="inspectTransition"
          @running="rangeRunning = $event"
          @order="updateRangeOrder"
          @original="startOriginal"
        />
        <SetTransitionPanel
          v-if="inspectedPair"
          :transition="inspectedPair"
          :playlist-uuid="playlistUuid"
          @close="inspectTransition(-1)"
        />

        <div :ref="bindViewport" class="set-auto-order-preview">
          <p
            v-if="loading || previewError || !preview.length"
            class="set-auto-order-empty"
            role="status"
          >
            {{
              loading
                ? t('common.loading')
                : previewError
                  ? notice
                  : t('playlist.setAutoOrderEmpty')
            }}
          </p>
          <table
            v-else
            :class="{ 'is-virtual': virtual }"
            :style="{ '--set-row-height': rowHeight + 'px' }"
            :aria-label="t('playlist.setAutoOrderPreview')"
          >
            <colgroup>
              <col class="set-auto-order-index" />
              <col />
              <col class="set-auto-order-number" />
              <col class="set-auto-order-number" />
              <col class="set-auto-order-energy" />
              <col class="set-auto-order-coverage" />
              <col class="set-auto-order-drive" />
              <col class="set-auto-order-transition" />
              <col class="set-auto-order-lock" />
              <col class="set-auto-order-action" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">{{ t('columns.title') }}</th>
                <th scope="col">BPM</th>
                <th scope="col">{{ t('columns.key') }}</th>
                <th scope="col">{{ t('columns.energy') }}</th>
                <th scope="col">
                  <bubbleBoxTrigger :title="t('playlist.setAutoOrderCoverageHint')">{{
                    t('columns.highEnergyCoverageScore')
                  }}</bubbleBoxTrigger>
                </th>
                <th scope="col">
                  <bubbleBoxTrigger :title="t('playlist.setAutoOrderDriveHint')">{{
                    t('columns.drivingScore')
                  }}</bubbleBoxTrigger>
                </th>
                <th scope="col">{{ t('playlist.transition.name') }}</th>
                <th scope="col" :aria-label="t('playlist.setAutoOrderLockBlock')"></th>
                <th scope="col" :aria-label="t('search.globalSongLocateNow')"></th>
              </tr>
            </thead>
            <tbody ref="rowsBody" :class="{ 'is-ghost-dragging': ghostTransitionActive }">
              <tr v-if="virtual && offsetTop" aria-hidden="true" class="set-order-spacer">
                <td colspan="10" :style="{ height: offsetTop + 'px' }" />
              </tr>
              <template
                v-for="{
                  song,
                  index,
                  hint,
                  transition,
                  position,
                  isHint,
                  blockEdge,
                  selected,
                  rowIndex
                } in visibleRows"
                :key="(isHint ? 'hint:' : 'track:') + song.setItemId"
              >
                <tr
                  v-if="isHint"
                  class="set-auto-order-hint"
                  :data-row-key="'hint:' + song.setItemId"
                  :style="{ transform: resolveRowTransform(rowIndex) }"
                  :class="{
                    'is-block': !!blockEdge,
                    'is-block-mid': blockEdge === 'mid'
                  }"
                >
                  <td colspan="10">{{ hint }}</td>
                </tr>
                <tr
                  v-else
                  :data-set-item-id="song.setItemId"
                  :data-row-key="'track:' + song.setItemId"
                  draggable="true"
                  :aria-selected="selected"
                  :style="{ transform: resolveRowTransform(rowIndex) }"
                  :class="{
                    'is-block': !!blockEdge,
                    'is-block-start': blockEdge === 'start' || blockEdge === 'single',
                    'is-block-end': blockEdge === 'end' || blockEdge === 'single',
                    'is-block-mid': blockEdge === 'mid',
                    'is-selected': selected,
                    'is-ghost-slot': isGhostSlotRow('track:' + song.setItemId)
                  }"
                  @click="selectPreviewRow($event, position)"
                  @contextmenu.prevent="onPreviewContextMenu($event, position)"
                  @dragstart="onRowDragStart($event, position)"
                  @dragend="onRowDragEnd"
                >
                  <td :class="{ 'is-moved': index !== position }">{{ position + 1 }}</td>
                  <td>
                    <div class="set-auto-order-track">
                      <bubbleBoxTrigger
                        class="ellipsis"
                        :title="song.title || ''"
                        only-when-overflow
                      >
                        {{ song.title }}
                      </bubbleBoxTrigger>
                      <span v-if="position === 0" class="set-auto-order-opener">{{
                        t('playlist.setAutoOrderOpener')
                      }}</span>
                    </div>
                    <bubbleBoxTrigger
                      v-if="song.artist"
                      class="set-auto-order-artist ellipsis"
                      :title="song.artist"
                      only-when-overflow
                    >
                      {{ song.artist }}
                    </bubbleBoxTrigger>
                  </td>
                  <td>
                    <bubbleBoxTrigger
                      class="ellipsis"
                      :title="song.bpmDisplay || ''"
                      only-when-overflow
                    >
                      {{ song.bpmDisplay || '—' }}
                    </bubbleBoxTrigger>
                  </td>
                  <td>{{ displayKey(song) }}</td>
                  <td>{{ getSetAutoOrderEnergy(song) ?? '—' }}</td>
                  <td>{{ auxiliaryScore(song, 'highEnergyCoverageScore') }}</td>
                  <td>{{ auxiliaryScore(song, 'drivingScore') }}</td>
                  <td>
                    <SetTransitionMarker
                      v-if="transition"
                      :transition="transition"
                      :active="inspecting === position"
                      :disabled="busy"
                      @inspect="inspectTransition(inspecting === position ? -1 : position)"
                    />
                  </td>
                  <td>
                    <bubbleBoxTrigger
                      tag="button"
                      type="button"
                      wrapper-tag="span"
                      class="set-auto-order-lock-btn"
                      :class="{ 'is-locked': !!blockEdge }"
                      :disabled="busy || loading"
                      :aria-label="
                        blockEdge
                          ? t('playlist.setAutoOrderUnlockRow')
                          : t('playlist.setAutoOrderLockRow')
                      "
                      :title="
                        blockEdge
                          ? t('playlist.setAutoOrderUnlockHint')
                          : selected && blockAction === 'lock'
                            ? t('playlist.setAutoOrderBlockHint')
                            : t('playlist.setAutoOrderBlockSelectHint')
                      "
                      @pointerdown.stop
                      @click.stop="runRowLock(song.setItemId)"
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        aria-hidden="true"
                      >
                        <rect x="5" y="10" width="14" height="11" rx="2" />
                        <path
                          :d="blockEdge ? 'M8 10V7a4 4 0 0 1 8 0v3' : 'M8 10V7a4 4 0 0 1 7.5-2'"
                          stroke-linecap="round"
                        />
                      </svg>
                    </bubbleBoxTrigger>
                  </td>
                  <td>
                    <button
                      type="button"
                      class="button button--compact set-auto-order-locate"
                      :disabled="busy || loading"
                      :aria-label="
                        t('horizontalBrowse.nextTrack.locateNamed', {
                          track: song.title || position + 1
                        })
                      "
                      @click="locate(song, $event)"
                    >
                      {{ t('horizontalBrowse.nextTrack.locate') }}
                    </button>
                  </td>
                </tr>
              </template>
              <tr v-if="virtual && bottomSpacer > 0" aria-hidden="true" class="set-order-spacer">
                <td colspan="10" :style="{ height: bottomSpacer + 'px' }" />
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="previewNotice" class="set-auto-order-note" role="status">
          {{ previewNotice }}
        </p>
        <p
          v-if="!loading && !previewError && !inspectedPair && (blocks.length || blocksDirty)"
          class="set-auto-order-note"
        >
          {{ t('playlist.setAutoOrderBlockNote') }}
        </p>
      </div>

      <footer class="dialog-footer set-auto-order-footer">
        <button
          v-if="undo"
          type="button"
          class="button set-auto-order-undo"
          :disabled="loading || busy || rangeRunning"
          @click="restore"
        >
          {{ t('playlist.undoSetAutoOrder') }}
        </button>
        <button
          v-if="previewError === 'retry'"
          type="button"
          class="button button--primary"
          @click="loadPreview()"
        >
          {{ t('common.retry') }}
        </button>
        <button
          v-else-if="!previewError"
          type="button"
          class="button button--primary"
          :disabled="loading || busy || rangeRunning || !changed"
          @click="apply"
        >
          {{ t('playlist.setAutoOrderApply') }}
        </button>
        <button type="button" class="button" :disabled="busy" @click="close">
          {{ t('common.cancel') }} <kbd aria-hidden="true">Esc</kbd>
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped lang="scss" src="./SetAutoOrderDialog.scss"></style>
