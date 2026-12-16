<script lang="ts">
import type { SetAutoOrderUndo } from '@shared/setAutoOrder'

const undoByPlaylist = new Map<string, SetAutoOrderUndo>()
</script>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue'
import hotkeys from 'hotkeys-js'
import { useFixedVirtualList } from '@renderer/components/customFileSelector/useFixedVirtualList'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import confirm from '@renderer/components/confirmDialog'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { keepTabInContainer } from '@renderer/composables/useDialogFocus'
import utils from '@renderer/utils/utils'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import rightClickMenu from '@renderer/components/rightClickMenu'
import type { IMenu } from '../../../../../types/globals'
import { getKeyDisplayText } from '@shared/keyDisplay'
import type { HarmonyMode } from '@shared/mixtapeHarmony'
import MixtapeHarmonyMode from '@renderer/components/mixtape/MixtapeHarmonyMode.vue'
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
const harmonyMode = ref<HarmonyMode>('fuzzy')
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
const confirmingDiscard = ref(false)
const notice = ref('')
const previewError = ref<'retry' | 'restart' | null>(null)
const panel = useTemplateRef<HTMLElement>('panel')
const { dialogVisible, closeWithAnimation } = useDialogTransition()
let disposed = false
let previewRequestSeq = 0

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
const hasUnsavedManualEdits = computed(() => blocksDirty.value || previewOrderIds.value !== null)
const applyDisabledHint = computed(() => {
  if (loading.value || busy.value) return t('common.loading')
  if (!changed.value) return t('playlist.setAutoOrderUnchanged')
  return ''
})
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
  const seq = ++previewRequestSeq
  let viewToRestore = captureView()
  loading.value = true
  previewError.value = null
  notice.value = message
  try {
    const result = await invoke({ action: 'preview' })
    if (disposed || seq !== previewRequestSeq) return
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
    if (disposed || seq !== previewRequestSeq) return
    console.error('[setList] load auto-order preview failed', error)
    previewError.value = 'retry'
    notice.value = t('playlist.setAutoOrderPreviewFailed')
  } finally {
    if (!disposed && seq === previewRequestSeq) loading.value = false
  }
  if (!disposed && seq === previewRequestSeq && viewToRestore) {
    await nextTick()
    if (!disposed && seq === previewRequestSeq) await restorePreviewPosition(viewToRestore)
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

async function confirmDiscardIfNeeded(reason: 'leave' | 'switchMode'): Promise<boolean> {
  if (reason === 'leave' && !hasUnsavedManualEdits.value) return true
  if (reason === 'switchMode' && previewOrderIds.value === null) return true
  if (confirmingDiscard.value) return false
  confirmingDiscard.value = true
  try {
    const result = await confirm({
      title: t('playlist.setAutoOrderDiscardTitle'),
      content: [
        t(
          reason === 'switchMode'
            ? 'playlist.setAutoOrderDiscardModeContent'
            : 'playlist.setAutoOrderDiscardLeaveContent'
        )
      ],
      confirmText: t('playlist.setAutoOrderDiscardConfirm'),
      cancelText: t('playlist.setAutoOrderContinueEdit'),
      confirmOnEnter: false,
      destructive: true
    })
    return result === 'confirm'
  } finally {
    confirmingDiscard.value = false
    await nextTick()
    if (!busy.value) panel.value?.focus({ preventScroll: true })
  }
}

const close = async () => {
  if (busy.value || !dialogVisible.value || confirmingDiscard.value) return
  if (!(await confirmDiscardIfNeeded('leave'))) return
  finish(captureView())
}

const handleEscape = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  event.stopPropagation()
  void close()
}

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

async function locate(song: SetAutoOrderSong, event: MouseEvent) {
  const row = event.currentTarget instanceof HTMLElement ? event.currentTarget.closest('tr') : null
  if (!row || busy.value || !dialogVisible.value || confirmingDiscard.value) return
  const view = captureView(row)
  if (!(await confirmDiscardIfNeeded('leave'))) return
  finish(view, song.setItemId)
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
  if (busy.value || loading.value || !dialogVisible.value) return
  const view = captureView()
  busy.value = true
  notice.value = ''
  let closing = false
  try {
    const result = await invoke({ ...request, view })
    if (disposed) return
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
      closing = true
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
    if (!disposed) notice.value = t('playlist.setAutoOrderFailed')
  } finally {
    if (!closing) busy.value = false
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

async function chooseMode(next: SetAutoOrderMode) {
  if (next === mode.value || busy.value || loading.value || confirmingDiscard.value) return
  if (!(await confirmDiscardIfNeeded('switchMode'))) return
  const keepBlocks = blocks.value
  mode.value = next
  if (blocksDirty.value || previewOrderIds.value) {
    plans.value = buildSetAutoOrderPlans(tracks.value, keepBlocks, harmonyMode.value)
    previewOrderIds.value = null
  }
  selectedIds.value = []
  selectionAnchor.value = -1
}

async function chooseHarmonyMode(next: HarmonyMode) {
  if (next === harmonyMode.value || busy.value || loading.value || confirmingDiscard.value) return
  if (!(await confirmDiscardIfNeeded('switchMode')) || disposed) return
  harmonyMode.value = next
  if (tracks.value.length) {
    plans.value = buildSetAutoOrderPlans(tracks.value, blocks.value, next)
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
  notice.value = t(
    op === 'lock' ? 'playlist.setAutoOrderBlockSaved' : 'playlist.setAutoOrderBlockRemoved'
  )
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
  keepTabInContainer(panel.value, event)
}

onMounted(() => {
  utils.setHotkeysScpoe(scope)
  hotkeys('esc', scope, (event) => {
    if (
      event.isComposing ||
      event.keyCode === 229 ||
      event.repeat ||
      busy.value ||
      confirmingDiscard.value
    ) {
      return false
    }
    event.preventDefault()
    void close()
    return false
  })
  panel.value?.focus()
  void loadPreview()
})

onUnmounted(() => {
  disposed = true
  previewRequestSeq += 1
  utils.delHotkeysScope(scope)
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="panel?.focus({ preventScroll: true })"
  >
    <section
      ref="panel"
      v-dialog-drag="'.dialog-title'"
      class="inner set-auto-order-dialog"
      role="dialog"
      aria-modal="true"
      :inert="confirmingDiscard"
      aria-labelledby="set-auto-order-title"
      tabindex="-1"
      @keydown.esc="handleEscape"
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
            <MixtapeHarmonyMode
              :model-value="harmonyMode"
              @update:model-value="chooseHarmonyMode"
            />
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
        <bubbleBoxTrigger
          v-else-if="!previewError"
          tag="span"
          :title="loading || busy || !changed ? applyDisabledHint : ''"
        >
          <button
            type="button"
            class="button button--primary"
            :disabled="loading || busy || !changed"
            @click="apply"
          >
            {{ t('playlist.setAutoOrderApply') }}
          </button>
        </bubbleBoxTrigger>
        <button type="button" class="button" :disabled="busy" @click="close">
          {{ t('common.cancel') }} <kbd aria-hidden="true">Esc</kbd>
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped lang="scss" src="./SetAutoOrderDialog.scss"></style>
