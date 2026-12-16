<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue'
import hotkeys from 'hotkeys-js'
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
import type { HarmonyMode } from '@shared/mixtapeHarmony'
import MixtapeHarmonyMode from '@renderer/components/mixtape/MixtapeHarmonyMode.vue'
import {
  type SetAutoOrderPlans,
  getSetAutoOrderEnergy,
  SET_AUTO_ORDER_MODES,
  type SetAutoOrderMode,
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
import { useSetAutoOrderSession } from './SetAutoOrderDialog/useSetAutoOrderSession'
import {
  buildReorderedSetPreviewIds,
  buildSetPreviewBlockRows,
  rangeSetPreviewIdsBetween,
  stepSetAutoOrderMode,
  stepSetPreviewOrder,
  stepSetPreviewSelection
} from './SetAutoOrderDialog/setAutoOrderInteraction'

const props = defineProps<{
  playlistUuid: string
  playlistName: string
}>()
const emit = defineEmits<{ close: []; locate: [rowKey: string] }>()
const runtime = useConfirmDialogPresence()
const scope = 'setAutoOrderDialog'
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

const { undo, loadPreview, close, locate, apply, restore, chooseMode, chooseHarmonyMode } =
  useSetAutoOrderSession({
    playlistUuid: props.playlistUuid,
    libraryTreeUuid: runtime.libraryTree.uuid,
    rowHeight,
    dialogVisible,
    closeWithAnimation,
    onClose: () => emit('close'),
    onLocate: (rowKey) => emit('locate', rowKey),
    panel,
    viewport,
    syncViewportMetrics,
    mode,
    harmonyMode,
    tracks,
    blocks,
    selectedIds,
    selectionAnchor,
    previewOrderIds,
    draggingIds,
    blocksDirty,
    plans,
    loading,
    busy,
    confirmingDiscard,
    notice,
    previewError,
    virtual,
    changed,
    hasUnsavedManualEdits,
    preview,
    tableRows
  })

const handleEscape = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  event.stopPropagation()
  void close()
}

function auxiliaryScore(song: SetAutoOrderSong, field: 'highEnergyCoverageScore' | 'drivingScore') {
  const score = song.energyAnalysis?.[field]
  return getSetAutoOrderEnergy(song) !== undefined &&
    typeof score === 'number' &&
    Number.isFinite(score)
    ? score
    : '—'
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
  return buildSetPreviewBlockRows(currentPreviewIds(), blockByItem.value)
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
  return buildReorderedSetPreviewIds(currentPreviewIds(), blockByItem.value, sourceIds, targetIndex)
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

function rangeIdsBetween(a: string, b: string) {
  return rangeSetPreviewIdsBetween(currentPreviewIds(), a, b)
}

function onModesWheel(event: WheelEvent) {
  if (busy.value || loading.value || confirmingDiscard.value) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  void chooseMode(stepSetAutoOrderMode(mode.value, delta > 0 ? 1 : -1))
}

function scrollPositionIntoView(position: number) {
  const host = viewport.value
  if (!host) return
  const rowIdx = trackIndexToRowIndex(position)
  const top = (host.querySelector('thead')?.offsetHeight ?? 0) + rowIdx * rowHeight
  if (top < host.scrollTop) host.scrollTop = top
  else if (top + rowHeight > host.scrollTop + host.clientHeight) {
    host.scrollTop = top + rowHeight - host.clientHeight
  }
  syncViewportMetrics()
}

function onPanelKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    handleEscape(event)
    return
  }
  if (event.key === 'Tab') {
    keepTabWithinDialog(event)
    return
  }
  if (event.defaultPrevented || event.isComposing || busy.value || loading.value) return
  const mod = event.ctrlKey || event.metaKey
  if (mod && !event.altKey && !event.shiftKey && event.key === 'Enter') {
    if (changed.value && !previewError.value) {
      event.preventDefault()
      apply()
    }
    return
  }
  if (mod && !event.altKey && !event.shiftKey && event.code === 'KeyZ' && undo.value) {
    event.preventDefault()
    restore()
    return
  }
  if (event.target instanceof Element && event.target.closest('button, input, select, textarea'))
    return
  const ids = currentPreviewIds()
  if (!ids.length) return
  if (mod && !event.altKey && !event.shiftKey && event.code === 'KeyA') {
    event.preventDefault()
    selectedIds.value = [...ids]
    selectionAnchor.value = 0
    return
  }
  if (
    event.altKey &&
    !mod &&
    !event.shiftKey &&
    (event.key === 'ArrowUp' || event.key === 'ArrowDown')
  ) {
    const moved = stepSetPreviewOrder(
      ids,
      blockByItem.value,
      selectedIds.value,
      event.key === 'ArrowUp' ? -1 : 1
    )
    if (moved) {
      event.preventDefault()
      previewOrderIds.value = moved.next
      selectedIds.value = moved.next.filter((id) => moved.movingSet.has(id))
      const firstMoved = moved.next.findIndex((id) => moved.movingSet.has(id))
      if (firstMoved >= 0) scrollPositionIntoView(firstMoved)
    }
    return
  }
  if (!mod && !event.altKey && !event.shiftKey && !event.repeat && event.code === 'KeyL') {
    if (blockAction.value) {
      event.preventDefault()
      applyPreviewBlockEdit(blockAction.value, selectedIds.value)
    }
    return
  }
  if (
    !mod &&
    !event.altKey &&
    (event.key === 'ArrowUp' ||
      event.key === 'ArrowDown' ||
      event.key === 'Home' ||
      event.key === 'End')
  ) {
    const next = stepSetPreviewSelection(
      ids,
      selectedIds.value,
      selectionAnchor.value,
      event.key,
      event.shiftKey
    )
    if (next) {
      event.preventDefault()
      selectedIds.value = next.selectedIds
      selectionAnchor.value = next.anchorIndex
      scrollPositionIntoView(next.focusIndex)
    }
  }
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
  utils.delHotkeysScope(scope)
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @mousedown.self="panel?.focus({ preventScroll: true })"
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
      @keydown="onPanelKeydown"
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
              @wheel.prevent="onModesWheel"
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
                  @dblclick="locate(song, $event)"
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
