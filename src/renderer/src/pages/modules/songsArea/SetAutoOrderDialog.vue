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
import confirm from '@renderer/components/confirmDialog'
import OrderJourney from './SetAutoOrderDialog/OrderJourney.vue'
import WaveformPreviewCell from './SongListRows/WaveformPreviewCell.vue'
import { useOrderMedia } from './SetAutoOrderDialog/useOrderMedia'
import hotkeys from 'hotkeys-js'
import { useFixedVirtualList } from '@renderer/components/customFileSelector/useFixedVirtualList'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { keepTabInContainer } from '@renderer/composables/useDialogFocus'
import utils from '@renderer/utils/utils'
import { t } from '@renderer/utils/translate'
import { getKeyDisplayText } from '@shared/keyDisplay'
import {
  DEFAULT_SET_AUTO_ORDER_PRIORITY,
  getSetAutoOrderEnergy,
  type SetAutoOrderHarmonyOption,
  type SetAutoOrderMode,
  type SetAutoOrderPlans,
  type SetAutoOrderPriority,
  type SetAutoOrderSong
} from '@shared/setAutoOrder'
import { setOrderBlockActionForOrderedIds, type SetOrderBlock } from '@shared/setOrderBlocks'
import SetAutoOrderControls from './SetAutoOrderDialog/SetAutoOrderControls.vue'
import SetBridgeControls from './SetAutoOrderDialog/SetBridgeControls.vue'
import { useSetOrderBridge } from './SetAutoOrderDialog/useSetOrderBridge'
import PlaylistFlow from '@renderer/components/PlaylistFlow.vue'
import { useSetOrderRows } from './SetAutoOrderDialog/useSetOrderRows'
import SetOrderTools from './SetAutoOrderDialog/SetOrderTools.vue'
import SetTransitionMarker from './SetAutoOrderDialog/SetTransitionMarker.vue'
import SetTransitionPanel from './SetAutoOrderDialog/SetTransitionPanel.vue'
import {
  stepSetPreviewOrder,
  stepSetPreviewSelection
} from './SetAutoOrderDialog/setAutoOrderInteraction'
import { useSetAutoOrderManualEdit } from './SetAutoOrderDialog/useSetAutoOrderManualEdit'
import { useSetAutoOrderSession } from './SetAutoOrderDialog/useSetAutoOrderSession'

const props = defineProps<{
  playlistUuid: string
  playlistName: string
  usb?: import('../pioneerSongsArea/usbOrderSession').UsbOrderSession
  pane?: import('@renderer/stores/runtime').SongsAreaPaneKey
  initialSelection?: string[]
}>()
const emit = defineEmits<{ close: []; locate: [rowKey: string] }>()
const runtime = useConfirmDialogPresence()
const scope = 'setAutoOrderDialog'
const mode = ref<SetAutoOrderMode>('steady')
const priority = ref<SetAutoOrderPriority>(DEFAULT_SET_AUTO_ORDER_PRIORITY)
const keepFirst = ref(false)
const keepLast = ref(false)
const harmonyMode = ref<SetAutoOrderHarmonyOption>('auto')
const tracks = shallowRef<SetAutoOrderSong[]>([])
const blocks = shallowRef<SetOrderBlock[]>([])
const selectedIds = ref<string[]>(props.initialSelection ?? [])
const selectionAnchor = ref(-1)
const selectionFocus = ref(-1)
const previewOrderIds = shallowRef<string[] | null>(null)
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

const {
  bridgeOpen,
  source,
  limit,
  preserve,
  bridge,
  bridgeOrder,
  bridgeSlots,
  addedCount,
  bridgeNotice,
  resetBridgeResult,
  resetBridge,
  openBridge,
  replaceBridge
} = useSetOrderBridge(selectedIds, notice)
const {
  baseOrder,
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
} = useSetOrderRows({
  tracks,
  mode,
  plans,
  blocks,
  selectedIds,
  previewOrderIds,
  bridge,
  bridgeOrder
})
const blockAction = computed(() =>
  setOrderBlockActionForOrderedIds(orderedPreviewIds.value, selectedIds.value, blocks.value)
)
const selectionHint = computed(() => {
  if (blockAction.value === 'lock') {
    return t('playlist.setAutoOrderSelectedLockHint', { count: selectedIds.value.length })
  }
  if (blockAction.value === 'unlock') return t('playlist.setAutoOrderSelectedUnlockHint')
  if (selectedIds.value.length >= 2)
    return t('playlist.setBridge.selection', { count: selectedIds.value.length })
  if (selectedIds.value.length === 1) {
    return t('playlist.setAutoOrderSelectedCount', { count: 1 })
  }
  return ''
})
const inspecting = ref(-1)
const rangeRunning = ref(false)
const inspectedPair = computed(() => transitions.value[inspecting.value])

function updateRangeOrder(ids: string[] | null) {
  if (busy.value || loading.value || bridgeOpen.value || draggingIds.value.length) return
  previewOrderIds.value = ids
  const selected = new Set(selectedIds.value)
  selectedIds.value = orderedPreviewIds.value.filter((id) => selected.has(id))
  selectionAnchor.value = selectionFocus.value = orderedPreviewIds.value.indexOf(
    selectedIds.value[0]
  )
  notice.value = ''
}

function startOriginal() {
  if (previewOrderIds.value || blocksDirty.value) return
  selectedIds.value = []
  updateRangeOrder(tracks.value.map((song) => song.setItemId))
}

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
  () =>
    (!bridgeOpen.value || (!!bridge.value && !bridge.value.plan.issue)) &&
    (!!props.usb ||
      blocksDirty.value ||
      preview.value.some(({ index }, position) => index !== position))
)
const hasUnsavedManualEdits = computed(() => blocksDirty.value || previewOrderIds.value !== null)
const applyDisabledHint = computed(() => {
  if (loading.value || busy.value) return t('common.loading')
  if (bridgeOpen.value && (!bridge.value || bridge.value.plan.issue)) return bridgeNotice.value
  if (!changed.value) return t('playlist.setAutoOrderUnchanged')
  return ''
})
const previewNotice = computed(() => {
  if (previewError.value || loading.value) return ''
  if (notice.value || !preview.value.length) return notice.value
  if (bridgeOpen.value) return bridgeNotice.value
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

const {
  undo,
  currentOrderOptions,
  centerPreviewRow,
  loadPreview,
  requestBridge,
  close,
  locate,
  apply,
  restore,
  chooseMode,
  choosePriority,
  chooseKeepFirst,
  chooseKeepLast,
  chooseHarmonyMode,
  disposeSession
} = useSetAutoOrderSession({
  usb: props.usb,
  playlistUuid: props.playlistUuid,
  libraryTreeUuid: runtime.libraryTree.uuid,
  rowHeight,
  dialogVisible,
  closeWithAnimation,
  onClose: () => emit('close'),
  onResetBridge: resetBridge,
  onLocate: (rowKey) => emit('locate', rowKey),
  panel,
  viewport,
  syncViewportMetrics,
  mode,
  priority,
  keepFirst,
  keepLast,
  harmonyMode,
  tracks,
  blocks,
  selectedIds,
  selectionAnchor,
  selectionFocus,
  previewOrderIds,
  baseOrder,
  songsInOrder,
  rangeRunning,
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

const rangeOptions = computed(currentOrderOptions)
const rowsBody = useTemplateRef<HTMLElement>('rowsBody')
const {
  ghostTransitionActive,
  isGhostSlotRow,
  resolveRowTransform,
  currentPreviewIds,
  flowOrder,
  selectPosition,
  selectPreviewRow,
  onRowDragStart,
  onRowDragEnd,
  applyPreviewBlockEdit,
  onPreviewContextMenu,
  runRowLock
} = useSetAutoOrderManualEdit({
  blocks,
  selectedIds,
  selectionAnchor,
  selectionFocus,
  previewOrderIds,
  draggingIds,
  blocksDirty,
  suppressRowClickUntil,
  busy,
  loading,
  notice,
  orderedPreviewIds,
  rowKeys,
  rowIndexToTrackIndex,
  trackIndexToRowIndex,
  blockByItem,
  rowsRoot: rowsBody,
  viewportElement: viewport
})
const flowSongs = computed(() =>
  flowOrder.value === orderedPreviewIds.value ? orderedSongs.value : songsInOrder(flowOrder.value)
)

function selectFromFlow(id: string, event: MouseEvent | KeyboardEvent) {
  const index = orderedPreviewIds.value.indexOf(id)
  if (index < 0 || blocked.value || bridgeOpen.value || draggingIds.value.length) return
  selectPosition(event, index)
  void centerPreviewRow(id)
}

function inspectTransition(position: number) {
  if (blocked.value || draggingIds.value.length) return
  inspecting.value = position
  if (inspectedPair.value) void centerPreviewRow(inspectedPair.value.to.setItemId)
}

const handleEscape = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  event.stopPropagation()
  if (inspectedPair.value) inspecting.value = -1
  else void close()
}

function auxiliaryScore(song: SetAutoOrderSong, field: 'highEnergyCoverageScore' | 'drivingScore') {
  const score = song.energyAnalysis?.[field]
  return getSetAutoOrderEnergy(song) !== undefined &&
    typeof score === 'number' &&
    Number.isFinite(score)
    ? score
    : '—'
}

function keepTabWithinDialog(event: KeyboardEvent) {
  keepTabInContainer(panel.value, event)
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

async function generateBridge() {
  if (busy.value || loading.value || !selectedIds.value.length) return
  resetBridgeResult()
  const result = await requestBridge(baseOrder.value, {
    source: source.value,
    limit: limit.value,
    preserveOrder: preserve.value,
    anchorIds: [...selectedIds.value],
    mode: mode.value,
    priority: priority.value,
    harmonyMode: harmonyMode.value,
    keepFirst: keepFirst.value,
    keepLast: keepLast.value
  })
  if (!result) return
  bridgeOrder.value = result.plan.orderedIds
  bridge.value = result
  await nextTick()
  const first = preview.value.findIndex(
    ({ song }) =>
      selectedIds.value.includes(song.setItemId) || bridgeSlots.value.has(song.setItemId)
  )
  if (first >= 0) scrollPositionIntoView(first)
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
  if (event.defaultPrevented || event.isComposing || blocked.value) return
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
  if (
    bridgeOpen.value ||
    (event.target instanceof Element && event.target.closest('button, input, select, textarea'))
  )
    return
  const ids = currentPreviewIds()
  if (!ids.length) return
  if (mod && !event.altKey && !event.shiftKey && event.code === 'KeyA') {
    event.preventDefault()
    selectedIds.value = [...ids]
    selectionAnchor.value = 0
    selectionFocus.value = ids.length - 1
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
      if (firstMoved >= 0) {
        selectionAnchor.value = firstMoved
        selectionFocus.value = firstMoved
        scrollPositionIntoView(firstMoved)
      }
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
      event.shiftKey,
      selectionFocus.value
    )
    if (next) {
      event.preventDefault()
      selectedIds.value = next.selectedIds
      selectionAnchor.value = next.anchorIndex
      selectionFocus.value = next.focusIndex
      scrollPositionIntoView(next.focusIndex)
    }
  }
}

const {
  bindings,
  media,
  suspended,
  analyzing,
  switching,
  missing,
  pair,
  pairIndex,
  audition,
  stopWaveform,
  analyze
} = useOrderMedia(props, preview, visibleRows, selectedIds, inspecting, notice, () =>
  loadPreview('', true)
)
const mediaBusy = computed(() => busy.value || loading.value || switching.value || analyzing.value)
const blocked = computed(() => mediaBusy.value || rangeRunning.value)
watch([orderedPreviewIds, mode, mediaBusy, bridgeOpen], () => {
  inspecting.value = -1
})
async function chooseEnergyMode(next: SetAutoOrderMode) {
  if (next === 'steady' || (plans.value?.comparableEnergyCount ?? 0) >= 2 || !missing.value.length)
    return chooseMode(next)
  if (blocked.value || confirmingDiscard.value) return
  confirmingDiscard.value = true
  let approved: boolean
  try {
    approved =
      (await confirm({
        title: t('playlist.orderEnergy'),
        content: [
          t('playlist.orderEnergyPrompt', { mode: t('playlist.setAutoOrderModes.' + next) })
        ],
        confirmText: t('playlist.orderAnalyze', { count: missing.value.length }),
        cancelText: t('common.cancel'),
        confirmOnEnter: false
      })) === 'confirm'
  } finally {
    confirmingDiscard.value = false
  }
  if (!approved || !dialogVisible.value) return
  await analyze()
  if (analyzing.value) pendingMode = next
  else if ((plans.value?.comparableEnergyCount ?? 0) >= 2) await chooseMode(next)
}
let pendingMode: SetAutoOrderMode | undefined
watch(analyzing, (inProgress) => {
  if (inProgress || !pendingMode) return
  const next = pendingMode
  pendingMode = undefined
  if ((plans.value?.comparableEnergyCount ?? 0) >= 2) void chooseMode(next)
})
function locateCurve(i: number) {
  const song = preview.value[i]?.song
  if (!song || blocked.value) return
  selectedIds.value = [song.setItemId]
  selectionAnchor.value = selectionFocus.value = i
  scrollPositionIntoView(i)
}
function activateDialog() {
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
    handleEscape(event)
    return false
  })
  panel.value?.focus()
}
watch(suspended, async (minimized) => {
  if (minimized) {
    utils.delHotkeysScope(scope)
    runtime.openConfirmDialogCount--
  } else {
    runtime.openConfirmDialogCount++
    await nextTick()
    activateDialog()
    syncViewportMetrics()
  }
})
onMounted(() => {
  activateDialog()
  void loadPreview()
})

onUnmounted(() => {
  disposeSession()
  if (suspended.value) runtime.openConfirmDialogCount++
  else utils.delHotkeysScope(scope)
})
</script>

<template>
  <button
    v-if="suspended"
    class="button button--primary order-resume"
    type="button"
    @click="suspended = false"
  >
    {{ t('playlist.orderReturn') }}
  </button>
  <div
    v-show="!suspended"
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
      :inert="confirmingDiscard || switching"
      aria-labelledby="set-auto-order-title"
      tabindex="-1"
      @keydown="onPanelKeydown"
    >
      <header id="set-auto-order-title" class="dialog-title dialog-header">
        {{ t('playlist.setAutoOrder') }}
      </header>
      <div class="set-auto-order-content" :class="{ 'has-inspection': !!inspectedPair }">
        <SetAutoOrderControls
          :playlist-name="playlistName"
          :mode="mode"
          :priority="priority"
          :keep-first="keepFirst"
          :keep-last="keepLast"
          :harmony-mode="harmonyMode"
          :disabled="blocked || bridgeOpen"
          @choose-mode="chooseEnergyMode"
          @choose-priority="choosePriority"
          @choose-keep-first="chooseKeepFirst"
          @choose-keep-last="chooseKeepLast"
          @choose-harmony-mode="chooseHarmonyMode"
        />
        <SetBridgeControls
          v-if="bridgeOpen"
          v-model:source="source"
          v-model:limit="limit"
          v-model:preserve="preserve"
          :count="selectedIds.length"
          :disabled="busy || loading"
          @search="generateBridge"
          @back="resetBridge"
        />
        <div v-else class="set-auto-order-tools">
          <bubbleBoxTrigger
            v-if="!usb"
            tag="button"
            wrapper-tag="span"
            type="button"
            class="button button--compact"
            :title="t('playlist.setBridge.hint')"
            :disabled="blocked || !selectedIds.length || !!previewError"
            @click="openBridge"
          >
            {{ t('playlist.setBridge.title') }}
          </bubbleBoxTrigger>
          <SetOrderTools
            v-if="preview.length && !previewError"
            :songs="orderedSongs"
            :mode="mode"
            :options="rangeOptions"
            :draft="previewOrderIds"
            :blocks="blocks"
            :selected-ids="selectedIds"
            :transitions="transitions"
            :inspecting="inspecting"
            :disabled="mediaBusy || ghostTransitionActive"
            :hint="
              selectionHint ||
              t(
                playlistUuid === 'setLibraryDemo1'
                  ? 'playlist.orderDemoGuide'
                  : 'playlist.setAutoOrderDragLockGuide'
              )
            "
            :can-start-original="
              !previewOrderIds && !blocksDirty && preview.some((row, index) => row.index !== index)
            "
            @inspect="inspectTransition"
            @running="rangeRunning = $event"
            @order="updateRangeOrder"
            @original="startOriginal"
          />
        </div>
        <PlaylistFlow
          v-if="preview.length && !previewError"
          :songs="flowSongs"
          :original="addedCount ? undefined : tracks"
          :transition-position="ghostTransitionActive ? -1 : inspecting"
          :selected-ids="selectedIds"
          :block-ids="blockByItem"
          :disabled="blocked || bridgeOpen || ghostTransitionActive"
          @select="selectFromFlow"
        />
        <div v-if="preview.length && !previewError && !bridgeOpen" class="order-summary">
          <OrderJourney :preview="preview" :disabled="blocked" @locate="locateCurve" />
          <button
            v-if="missing.length || analyzing"
            type="button"
            class="button button--compact"
            :disabled="blocked"
            @click="analyze"
          >
            {{
              analyzing
                ? t('playlist.orderAnalyzing')
                : t('playlist.orderAnalyze', { count: missing.length })
            }}
          </button>
          <bubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="button button--compact"
            :disabled="blocked || pair.length !== 2"
            :title="t('playlist.orderDeckHint')"
            @click="audition"
          >
            {{ t('playlist.orderDeck', { a: pairIndex + 1, b: pairIndex + 2 }) }}
          </bubbleBoxTrigger>
        </div>
        <SetTransitionPanel
          v-if="inspectedPair"
          :transition="inspectedPair"
          :playlist-uuid="playlistUuid"
          :usb="!!usb"
          @stop-waveform="stopWaveform"
          @close="inspectTransition(-1)"
        />
        <div
          :ref="bindViewport"
          :inert="analyzing || rangeRunning"
          class="set-auto-order-preview"
          :class="{
            'is-bridging': bridgeOpen,
            'is-recalculating': loading && preview.length > 0 && !previewError
          }"
        >
          <p v-if="previewError || !preview.length" class="set-auto-order-empty" role="status">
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
              <col style="width: 128px" />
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
                <th scope="col">{{ t('columns.waveformPreview') }}</th>
                <th scope="col">BPM</th>
                <th scope="col">{{ t('columns.key') }}</th>
                <th scope="col">
                  <bubbleBoxTrigger :title="t('columns.energy')">{{
                    t('columns.short.energy')
                  }}</bubbleBoxTrigger>
                </th>
                <th scope="col">
                  <bubbleBoxTrigger :title="t('playlist.setAutoOrderCoverageHint')">{{
                    t('columns.short.highEnergyCoverageScore')
                  }}</bubbleBoxTrigger>
                </th>
                <th scope="col">
                  <bubbleBoxTrigger :title="t('playlist.setAutoOrderDriveHint')">{{
                    t('columns.short.drivingScore')
                  }}</bubbleBoxTrigger>
                </th>
                <th scope="col">{{ t('playlist.transition.name') }}</th>
                <th
                  scope="col"
                  :aria-label="
                    t(bridgeOpen ? 'playlist.setBridge.replace' : 'playlist.setAutoOrderLockBlock')
                  "
                ></th>
                <th scope="col" :aria-label="t('search.globalSongLocateNow')"></th>
              </tr>
            </thead>
            <tbody ref="rowsBody" :class="{ 'is-ghost-dragging': ghostTransitionActive }">
              <tr v-if="virtual && offsetTop" aria-hidden="true" class="set-order-spacer">
                <td colspan="11" :style="{ height: offsetTop + 'px' }" />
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
                  <td colspan="11">{{ hint }}</td>
                </tr>
                <tr
                  v-else
                  :data-set-item-id="song.setItemId"
                  :data-row-key="'track:' + song.setItemId"
                  :draggable="!bridgeOpen"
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
                  @click="!bridgeOpen && selectPreviewRow($event, position)"
                  @dblclick="!bridgeOpen && locate(song, $event)"
                  @contextmenu.prevent="!bridgeOpen && onPreviewContextMenu($event, position)"
                  @dragstart="!bridgeOpen && onRowDragStart($event, position)"
                  @dragend="onRowDragEnd"
                >
                  <td :class="{ 'is-moved': index !== position }">{{ position + 1 }}</td>
                  <td>
                    <div class="set-auto-order-track">
                      <span v-if="bridgeOpen && selected" class="set-bridge-anchor">
                        {{ t('playlist.setBridge.anchor') }}
                      </span>
                      <span v-else-if="bridgeSlots.has(song.setItemId)" class="set-bridge-via">
                        {{ t(index < 0 ? 'playlist.setBridge.new' : 'playlist.setBridge.via') }}
                      </span>
                      <bubbleBoxTrigger
                        class="ellipsis"
                        :title="song.title || ''"
                        only-when-overflow
                      >
                        {{ song.title }}
                      </bubbleBoxTrigger>
                      <span v-if="keepFirst && position === 0" class="set-auto-order-opener">{{
                        t('playlist.setAutoOrderOpener')
                      }}</span>
                      <span
                        v-else-if="
                          keepLast && preview.length > 1 && position === preview.length - 1
                        "
                        class="set-auto-order-opener"
                        >{{ t('playlist.setAutoOrderCloser') }}</span
                      >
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
                  <td
                    class="order-wave"
                    @click.stop
                    @dblclick.stop
                    @mousedown.stop
                    @dragstart.stop.prevent
                  >
                    <WaveformPreviewCell
                      v-if="media.has(song.setItemId)"
                      v-bind="bindings"
                      :song="media.get(song.setItemId)!"
                      :row-key="song.setItemId"
                    />
                    <span v-else>—</span>
                  </td>
                  <td class="order-bpm">
                    <bubbleBoxTrigger
                      class="ellipsis"
                      :title="song.bpmDisplay || ''"
                      only-when-overflow
                    >
                      {{ song.bpmDisplay || '—' }}
                    </bubbleBoxTrigger>
                  </td>
                  <td class="order-key">{{ displayKey(song) }}</td>
                  <td>{{ getSetAutoOrderEnergy(song) ?? '—' }}</td>
                  <td>{{ auxiliaryScore(song, 'highEnergyCoverageScore') }}</td>
                  <td>{{ auxiliaryScore(song, 'drivingScore') }}</td>
                  <td>
                    <SetTransitionMarker
                      v-if="transition"
                      :transition="transition"
                      :active="inspecting === position"
                      :disabled="blocked"
                      @inspect="inspectTransition(inspecting === position ? -1 : position)"
                    />
                  </td>
                  <td>
                    <template v-if="bridgeOpen">
                      <bubbleBoxTrigger
                        v-if="(bridgeSlots.get(song.setItemId)?.length ?? 0) > 1"
                        tag="button"
                        wrapper-tag="span"
                        type="button"
                        class="set-auto-order-lock-btn"
                        :disabled="busy || loading"
                        :title="t('playlist.setBridge.replace')"
                        :aria-label="t('playlist.setBridge.replace')"
                        @click.stop="replaceBridge(song.setItemId)"
                      >
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          aria-hidden="true"
                        >
                          <path
                            d="M3 8h17l-5-5M21 16H4l5 5"
                            stroke-linejoin="round"
                            stroke-linecap="round"
                          />
                        </svg>
                      </bubbleBoxTrigger>
                    </template>
                    <bubbleBoxTrigger
                      v-else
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
                      v-if="index >= 0"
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
                <td colspan="11" :style="{ height: bottomSpacer + 'px' }" />
              </tr>
            </tbody>
          </table>
        </div>
        <div class="set-auto-order-status-slot">
          <p
            v-if="loading && preview.length > 0 && !previewError"
            class="set-auto-order-note"
            role="status"
          >
            {{
              t(
                bridgeOpen && source === 'curated'
                  ? 'playlist.setBridge.scanning'
                  : 'common.loading'
              )
            }}
          </p>
          <p v-else-if="previewNotice" class="set-auto-order-note" role="status">
            {{ previewNotice }}
          </p>
          <p
            v-else-if="
              !loading && !previewError && !inspectedPair && (blocks.length || blocksDirty)
            "
            class="set-auto-order-note"
          >
            {{ t('playlist.setAutoOrderBlockNote') }}
          </p>
        </div>
      </div>

      <footer class="dialog-footer set-auto-order-footer">
        <button
          v-if="undo"
          type="button"
          class="button set-auto-order-undo"
          :disabled="blocked"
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
            :disabled="blocked || !changed"
            @click="apply"
          >
            {{
              addedCount
                ? t('playlist.setBridge.apply', { count: addedCount })
                : t(usb ? 'playlist.usbApply' : 'playlist.setAutoOrderApply')
            }}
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
