<script lang="ts">
import type { SetAutoOrderUndo } from '@shared/setAutoOrder'

const undoByPlaylist = new Map<string, SetAutoOrderUndo>()
</script>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue'
import { useFixedVirtualList } from '@renderer/components/customFileSelector/useFixedVirtualList'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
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
const previewOrderIds = ref<string[] | null>(null)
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

const orderedPreviewIds = computed(
  () => previewOrderIds.value ?? plans.value?.modes[mode.value]?.orderedIds ?? []
)
const preview = computed(() => {
  const plan = plans.value?.modes[mode.value]
  const orderedIds = orderedPreviewIds.value
  if (!plan || !orderedIds.length) return []
  const manual = previewOrderIds.value !== null
  const hints = manual ? new Set<string>() : new Set(plan.tempoHintBefore)
  const byId = new Map(tracks.value.map((song, index) => [song.setItemId, { song, index }]))
  return orderedIds
    .flatMap((id) => {
      const row = byId.get(id)
      return row ? [row] : []
    })
    .map((row, i) => {
      const previous = i > 0 ? byId.get(orderedIds[i - 1]!)?.song : undefined
      const hint =
        hints.has(row.song.setItemId) && previous
          ? t('playlist.setAutoOrderTempoGap', {
              from: previous.bpmDisplay,
              to: row.song.bpmDisplay
            })
          : ''
      return { ...row, hint }
    })
})
const blockByItem = computed(() => {
  const map = new Map<string, string>()
  for (const block of blocks.value) {
    for (const id of block.itemIds) map.set(id, block.id)
  }
  return map
})
const blockAction = computed(() =>
  setOrderBlockActionForOrderedIds(orderedPreviewIds.value, selectedIds.value, blocks.value)
)
const blockGuide = computed(() => {
  if (blockAction.value === 'unlock') return t('playlist.setAutoOrderUnlockHint')
  if (blockAction.value === 'lock') return t('playlist.setAutoOrderBlockHint')
  if (selectedIds.value.length >= 2) return t('playlist.setAutoOrderBlockNeedRun')
  return t('playlist.setAutoOrderDragLockGuide')
})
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
// Inter-track notes are rows in the same window, so their heights are
// included in scroll offsets even when they're outside the viewport.
const tableRows = computed(() =>
  preview.value
    .flatMap((row, position) => {
      const blockId = blockByItem.value.get(row.song.setItemId) || ''
      const previousId =
        position > 0 ? blockByItem.value.get(preview.value[position - 1].song.setItemId) : ''
      const nextId =
        position + 1 < preview.value.length
          ? blockByItem.value.get(preview.value[position + 1].song.setItemId)
          : ''
      const continuesUp = !!blockId && previousId === blockId
      const continuesDown = !!blockId && nextId === blockId
      const blockEdge = !blockId
        ? ''
        : !continuesUp && !continuesDown
          ? 'single'
          : !continuesUp
            ? 'start'
            : !continuesDown
              ? 'end'
              : 'mid'
      const track = {
        ...row,
        position,
        isHint: false,
        blockId,
        blockEdge,
        selected: selectedIds.value.includes(row.song.setItemId)
      }
      return row.hint
        ? [{ ...track, isHint: true, blockEdge: continuesUp ? 'mid' : '', selected: false }, track]
        : [track]
    })
    .map((row, rowIndex) => ({ ...row, rowIndex }))
)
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

async function restorePreviewPosition(view: SetAutoOrderView) {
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
  if (busy.value || loading.value) return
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

const rowKeys = () =>
  tableRows.value.map((row) => (row.isHint ? 'hint:' : 'track:') + row.song.setItemId)

/** 行索引 → 曲目序号：这一行之前有多少首曲目。 */
function rowIndexToTrackIndex(rowIndex: number) {
  const rows = tableRows.value
  const limit = Math.max(0, Math.min(rowIndex, rows.length))
  let count = 0
  for (let index = 0; index < limit; index += 1) if (!rows[index]!.isHint) count += 1
  return count
}

/** 曲目序号 → 行索引：缝隙开在这一行之前；落在末尾时返回总行数。 */
function trackIndexToRowIndex(trackIndex: number) {
  const rows = tableRows.value
  let seen = 0
  for (let index = 0; index < rows.length; index += 1) {
    if (rows[index]!.isHint) continue
    if (seen === trackIndex) return index
    seen += 1
  }
  return rows.length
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
}

const rowsBody = useTemplateRef<HTMLElement>('rowsBody')
const {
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
  if (next === mode.value || busy.value || loading.value) return
  const keepBlocks = blocks.value
  mode.value = next
  if (blocksDirty.value || previewOrderIds.value) {
    plans.value = buildSetAutoOrderPlans(tracks.value, keepBlocks)
    previewOrderIds.value = null
  }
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
      @keydown.esc.stop.prevent="close"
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
        <p class="set-auto-order-guide" role="note">
          {{ t('playlist.setAutoOrderDragLockGuide') }}
        </p>
        <p
          v-if="selectionHint"
          class="set-auto-order-guide set-auto-order-selection-hint"
          role="status"
        >
          {{ selectionHint }}
        </p>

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
                <th scope="col" :aria-label="t('playlist.setAutoOrderLockBlock')"></th>
                <th scope="col" :aria-label="t('search.globalSongLocateNow')"></th>
              </tr>
            </thead>
            <tbody ref="rowsBody" :class="{ 'is-ghost-dragging': ghostTransitionActive }">
              <tr v-if="virtual && offsetTop" aria-hidden="true" class="set-order-spacer">
                <td colspan="9" :style="{ height: offsetTop + 'px' }" />
              </tr>
              <template
                v-for="{
                  song,
                  index,
                  hint,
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
                  <td colspan="9">{{ hint }}</td>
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
                      <span
                        v-if="blockEdge === 'start' || blockEdge === 'single'"
                        class="set-auto-order-block"
                      >
                        <svg
                          class="set-auto-order-block-icon"
                          width="10"
                          height="10"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          aria-hidden="true"
                        >
                          <rect x="5" y="10" width="14" height="11" rx="2" />
                          <path d="M8 10V7a4 4 0 0 1 8 0v3" stroke-linecap="round" />
                        </svg>
                        {{ t('playlist.setAutoOrderBlock') }}
                      </span>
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
                    <button
                      type="button"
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
                    </button>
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
                <td colspan="9" :style="{ height: bottomSpacer + 'px' }" />
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="previewNotice" class="set-auto-order-note" role="status">
          {{ previewNotice }}
        </p>
        <p
          v-else-if="!loading && !previewError && (blocks.length || blocksDirty)"
          class="set-auto-order-note"
        >
          {{ blockGuide }}
        </p>
        <p
          v-if="!loading && !previewError && (blocks.length || blocksDirty)"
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
          :disabled="loading || busy"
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
          :disabled="loading || busy || !changed"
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

<style scoped lang="scss">
@use './ghostDragCard';

.set-auto-order-dialog {
  width: 820px;
  display: flex;
  flex-direction: column;
}

.set-auto-order-content {
  display: flex;
  flex-direction: column;
  min-height: 0;
  gap: 12px;
  padding: 16px;
}

.set-auto-order-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}

.set-auto-order-playlist {
  flex: 1 1 100px;
  min-width: 0;
  font-size: 14px;
  font-weight: 600;
}

.set-auto-order-energy-setting {
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
  font-size: 12px;
  color: var(--text-weak);
}

.set-auto-order-modes {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);

  button {
    padding: 0 10px;
    border: 1px solid transparent;
    border-radius: 4px;
    color: inherit;
    background: transparent;
    font: inherit;
    line-height: 22px;
    text-align: center;
    white-space: nowrap;
    cursor: pointer;
  }

  button:enabled:hover {
    color: var(--text);
    background: var(--hover);
  }

  button[aria-pressed='true'] {
    color: var(--text);
    font-weight: 600;
    border-color: color-mix(in srgb, var(--accent) 54%, var(--border));
    background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
  }

  button:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }

  button:disabled {
    opacity: 0.6;
    cursor: default;
  }
}

.set-auto-order-preview {
  min-height: 0;
  max-height: 390px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
  scrollbar-color: var(--scrollbar) transparent;
}

table {
  position: relative;
  --index-width: 3em;
  --cell-padding-x: 6px;
  width: 100%;
  min-width: 58em;
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.set-auto-order-index {
  width: var(--index-width);
}
.set-auto-order-number {
  width: 62px;
}
.set-auto-order-energy {
  width: 8.5em;
}
.set-auto-order-coverage {
  width: 12em;
}
.set-auto-order-drive {
  width: 8em;
}
.set-auto-order-lock {
  width: 40px;
}
.set-auto-order-action {
  width: 62px;
}
.set-auto-order-locate:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
.set-auto-order-guide {
  margin: 0;
  color: var(--text-weak);
  font-size: 12px;
  line-height: 1.4;
}
.set-auto-order-selection-hint {
  margin-top: -6px;
  color: var(--text);
}

th {
  position: sticky;
  top: 0;
  z-index: 1;
  font-weight: 700;
  color: var(--text);
  background: var(--bg);
}

th,
td {
  padding: 8px var(--cell-padding-x);
  white-space: nowrap;
  vertical-align: middle;
  text-align: center;
  border-bottom: 1px solid var(--border);
}

th:nth-child(2),
td:nth-child(2) {
  text-align: left;
}

tbody tr:last-child td {
  border-bottom: 0;
}

.is-virtual tbody tr:not(.set-order-spacer) {
  height: var(--set-row-height);
}
.is-virtual tbody td {
  padding-block: 2px;
  line-height: 18px;
}
.is-virtual .set-order-spacer td {
  padding: 0;
  border: 0;
}
.set-auto-order-hint td {
  text-align: left;
  padding: 4px var(--cell-padding-x) 4px calc(var(--index-width) + var(--cell-padding-x));
  color: var(--text-weak);
  background: var(--bg-elev);
  font-size: 12px;
}
td.is-moved {
  color: var(--text);
  font-weight: 600;
}

.set-auto-order-track {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.ellipsis {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.set-auto-order-opener,
.set-auto-order-block {
  flex-shrink: 0;
  color: var(--text-weak);
  white-space: nowrap;
}

.set-auto-order-block {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0 4px;
  border: 1px solid color-mix(in srgb, var(--accent) 42%, var(--border));
  border-radius: 3px;
  font-size: 10px;
  line-height: 16px;
  color: color-mix(in srgb, var(--accent) 80%, var(--text));
}

.set-auto-order-block-icon {
  flex-shrink: 0;
}

.set-auto-order-lock-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text-weak);
  background: var(--bg-elev);
  cursor: pointer;
}

.set-auto-order-lock-btn:hover:enabled,
.set-auto-order-lock-btn.is-locked {
  color: color-mix(in srgb, var(--accent) 82%, var(--text));
  border-color: color-mix(in srgb, var(--accent) 46%, var(--border));
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elev));
}

.set-auto-order-lock-btn:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.set-auto-order-lock-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

tbody tr.is-block td {
  background: color-mix(in srgb, var(--accent) 6%, var(--bg));
}

tbody tr.is-block td:first-child {
  box-shadow: inset 2px 0 0 color-mix(in srgb, var(--accent) 58%, var(--border));
}

tbody tr.is-selected td {
  background: color-mix(in srgb, var(--accent) 14%, var(--bg));
}

// 幽灵拖拽期间，行让位只做 transform 位移；松手后这个类还会保留一小段时间，让行平滑归位。
tbody.is-ghost-dragging tr {
  transition: transform 160ms cubic-bezier(0.2, 0, 0, 1);
}

// 原位空槽：内容隐去，只留一圈虚线框，提示这些行被拖走了。
tbody tr.is-ghost-slot td {
  color: transparent;
  background: color-mix(in srgb, var(--accent) 7%, transparent);
  border-top: 1px dashed color-mix(in srgb, var(--accent) 52%, var(--border));
  border-bottom: 1px dashed color-mix(in srgb, var(--accent) 52%, var(--border));
}

tbody tr.is-ghost-slot td:first-child {
  border-left: 1px dashed color-mix(in srgb, var(--accent) 52%, var(--border));
}

tbody tr.is-ghost-slot td:last-child {
  border-right: 1px dashed color-mix(in srgb, var(--accent) 52%, var(--border));
}

tbody tr.is-ghost-slot td * {
  visibility: hidden;
}

tbody tr:not(.set-auto-order-hint, .set-order-spacer) {
  cursor: grab;
}

tbody tr:not(.set-auto-order-hint, .set-order-spacer):active {
  cursor: grabbing;
}

.set-auto-order-artist,
.set-auto-order-note,
.set-auto-order-empty {
  color: var(--text-weak);
  font-size: 12px;
}

.set-auto-order-note {
  margin: 0;
}
.set-auto-order-empty {
  margin: 0;
  padding: 18px 12px;
  text-align: center;
}
.set-auto-order-undo {
  margin-inline-end: auto;
}

.set-auto-order-footer .button {
  min-width: 100px;
  height: 30px;
  line-height: 30px;
  white-space: nowrap;
}

.set-auto-order-footer .button:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 2px;
}
</style>
