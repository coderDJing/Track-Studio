<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import type { UsbArtworkApplyRequest, UsbCleanupKind } from '@shared/pioneerUsbCleanup'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import type { PioneerDriveIcon } from '../useRekordboxSourceIcons'
import UsbCleanupActions from './UsbCleanupActions.vue'
import UsbCleanupReview from './UsbCleanupReview.vue'
import UsbCleanupList from './UsbCleanupList.vue'
import UsbArtworkRepair from './UsbArtworkRepair.vue'
import UsbMediaRepairReview from './UsbMediaRepairReview.vue'
import { useUsbCleanup } from './useUsbCleanup'
import { tr, art, artworkRows, formatSpace, changeSelection, isResidue } from './usbCleanupRows'

const props = defineProps<{ drive: PioneerDriveIcon }>()
const emit = defineEmits<{ close: [changed: boolean] }>()
const shell = useTemplateRef<HTMLElement>('shell')
const list = useTemplateRef<InstanceType<typeof UsbCleanupList>>('list')
const back = useTemplateRef<HTMLButtonElement>('back')
const preview = useTemplateRef<HTMLButtonElement>('preview')
const { dialogVisible, closing, closeWithAnimation } = useDialogTransition()
const runtime = useConfirmDialogPresence()
const {
  items,
  report,
  progress,
  error,
  notice,
  mode,
  busy,
  actionBusy,
  scanning,
  complete,
  runId,
  checked,
  summary,
  selectedTracks,
  plan,
  canPrepare,
  changed,
  scan,
  stopScan,
  release,
  prepare,
  apply,
  repairing,
  repairArtwork,
  mediaPlan,
  identifyMedia,
  stopIdentifying,
  applyMedia,
  notifyChanged
} = useUsbCleanup(props.drive)
const kind = ref<UsbCleanupKind>('unassigned')
const artwork = computed(() => artworkRows(items.value))
const hasMissing = computed(
  () =>
    complete.value &&
    items.value.some(
      (i) => i.issue === 'missingAudio' || (i.issue === 'missingArtwork' && i.issueTracks?.length)
    )
)
const driveLabel = computed(() => props.drive.tooltip + ' · ' + props.drive.path)
const usedSpace = computed(() =>
  report.value ? Math.max(0, report.value.totalBytes - report.value.freeBytes) : 0
)
const readOnly = computed(() => !complete.value || busy.value || runtime.isProgressing)
const disabledHint = computed(() => {
  if (runtime.isProgressing) return t('import.waitForTask')
  if (!complete.value) return tr(scanning.value ? 'wait' : 'incomplete')
  if (!summary.value.selection.length) return tr('choose')
  return ''
})
const phaseLabel = computed(() => {
  const update = progress.value
  if (!update) return ''
  const count = update.total ? update.checked + ' / ' + update.total : update.checked || ''
  const phase = update.phase === 'repair' ? art('writing') : tr('phase.' + update.phase)
  return [phase, count].filter(Boolean).join(' · ')
})
const selectedLabel = computed(() => {
  const { selection, bytes, localBytes } = summary.value
  return [
    tr('estimate', { count: selection.length, size: formatSpace(bytes) }),
    localBytes && tr('local', { size: formatSpace(localBytes) })
  ]
    .filter(Boolean)
    .join(' · ')
})
let manualCategory = false
watch(report, (result) => {
  if (!result || manualCategory) return
  const groups = summary.value.groups
  if (!groups.some((group) => group.kind === kind.value && group.count))
    kind.value = groups.find((group) => group.count)?.kind ?? 'unassigned'
})
function chooseCategory(next: UsbCleanupKind) {
  manualCategory = true
  kind.value = next
}

function requestClose() {
  if (closing.value) return
  if (mode.value === 'identifying') {
    stopIdentifying()
    return
  }
  if (busy.value) return
  if (mediaPlan.value) {
    mediaPlan.value = undefined
    return
  }
  if (repairing.value) {
    repairing.value = false
    return
  }
  if (plan.value) {
    plan.value = undefined
    return
  }
  list.value?.stop()
  release()
  closeWithAnimation(() => emit('close', changed.value))
}
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, requestClose)
watch(repairing, async () => {
  await nextTick()
  shell.value?.focus({ preventScroll: true })
})
function openRepair() {
  if (readOnly.value || plan.value || !artwork.value.repairable.length) return
  list.value?.stop()
  notice.value = ''
  repairing.value = true
}
function openMedia() {
  if (readOnly.value || !hasMissing.value) return
  list.value?.stop()
  void identifyMedia()
}
async function confirmMedia() {
  if (readOnly.value || !mediaPlan.value?.token) return
  runtime.isProgressing = true
  try {
    await applyMedia()
  } finally {
    runtime.isProgressing = false
  }
}
async function confirmRepair(selections: UsbArtworkApplyRequest['selections'], paths: string[]) {
  if (!repairing.value || readOnly.value || !selections.length) return
  runtime.isProgressing = true
  try {
    await repairArtwork(selections, paths)
  } finally {
    runtime.isProgressing = false
  }
}
watch(
  () => plan.value ?? mediaPlan.value,
  async (next) => {
    await nextTick()
    const button = next ? back.value : preview.value
    if (button && !button.disabled) button.focus({ preventScroll: true })
    else shell.value?.focus({ preventScroll: true })
  }
)
function setActionBusy(value: boolean) {
  if (value) {
    list.value?.stop()
    progress.value = undefined
  }
  actionBusy.value = value
}
let pendingRefresh: boolean | undefined
function onOrganized(succeeded: boolean) {
  // A USB playlist write consumes the main-process session, including on failure.
  release()
  notifyChanged()
  pendingRefresh = succeeded
  void nextTick(refreshAfterAction)
}
function refreshAfterAction() {
  if (!busy.value && pendingRefresh !== undefined) {
    const status = pendingRefresh ? tr('organized') : ''
    pendingRefresh = undefined
    void scan(status)
  }
}
watch(actionBusy, refreshAfterAction)
function rescan() {
  list.value?.stop()
  manualCategory = false
  void scan()
}
function prepareCleanup() {
  if (!canPrepare.value || runtime.isProgressing) return
  list.value?.stop()
  void prepare()
}
async function deleteConfirmed() {
  if (runtime.isProgressing || busy.value || !plan.value || !complete.value) return
  runtime.isProgressing = true
  try {
    await apply()
  } finally {
    runtime.isProgressing = false
  }
}
</script>
<template>
  <div
    class="dialog"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <section
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner cleanup"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      :inert="closing"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">
        {{ repairing ? art('title') : tr(mediaPlan ? 'media.title' : plan ? 'review' : 'title') }}
      </div>
      <div class="overview">
        <BubbleBoxTrigger class="source" :title="driveLabel" :only-when-overflow="true">{{
          driveLabel
        }}</BubbleBoxTrigger>
        <div v-if="report?.totalBytes" class="capacity">
          <span>{{
            tr('capacity', { used: formatSpace(usedSpace), total: formatSpace(report.totalBytes) })
          }}</span>
          <span>{{ tr('free', { size: formatSpace(report.freeBytes) }) }}</span>
          <div class="meter">
            <div :style="{ width: (usedSpace / report.totalBytes) * 100 + '%' }" />
          </div>
        </div>
        <button v-if="scanning" type="button" class="button" @click="stopScan">
          {{ tr('stop') }}
        </button>
        <button
          v-else-if="mode === 'identifying'"
          type="button"
          class="button"
          @click="stopIdentifying"
        >
          {{ tr('media.stop') }}
        </button>
        <template v-else-if="!busy && !plan && !repairing && !mediaPlan">
          <BubbleBoxTrigger
            v-if="hasMissing"
            tag="span"
            :title="readOnly ? disabledHint : tr('media.openHint')"
          >
            <button type="button" class="button" :disabled="readOnly" @click="openMedia">
              {{ tr('media.open') }}
            </button>
          </BubbleBoxTrigger>
          <button type="button" class="button" @click="rescan">{{ tr('refresh') }}</button>
        </template>
      </div>
      <div v-if="mode !== 'idle' || (actionBusy && progress)" class="status" role="status">
        <span>{{ phaseLabel }}</span>
        <progress
          :aria-label="phaseLabel"
          :max="progress?.total || 1"
          :value="progress?.total ? progress.checked : undefined"
        />
        <span>{{
          scanning || mode === 'identifying' ? tr('readOnly') : t('pioneerUsb.keepConnected')
        }}</span>
      </div>
      <div v-if="error" role="alert" class="status failure">
        {{ error }} · {{ tr('incomplete') }}
      </div>
      <div v-else-if="report && !report.complete" class="status warning" role="alert">
        {{ tr('incomplete') }}
      </div>
      <div v-if="notice" class="status" role="status">{{ notice }}</div>
      <UsbCleanupReview v-if="plan" class="content" :plan="plan" :summary="summary" />
      <UsbMediaRepairReview v-if="mediaPlan" class="content" :plan="mediaPlan" />
      <UsbArtworkRepair
        v-if="repairing"
        class="content"
        :groups="artwork.repairable"
        :run-id="runId"
        :busy="busy"
        :disabled="readOnly"
        @back="requestClose"
        @confirm="confirmRepair"
      />
      <div
        v-show="!plan && !repairing && !mediaPlan"
        class="content workspace"
        :inert="busy || !!plan || repairing || !!mediaPlan"
      >
        <nav :aria-label="tr('categories')">
          <button
            v-for="group in summary.groups"
            :key="group.kind"
            type="button"
            :aria-pressed="kind === group.kind"
            @click="chooseCategory(group.kind)"
          >
            <span class="category">{{ tr('category.' + group.kind) }}</span>
            <span class="count">{{
              group.kind === 'issue' ? artwork.rows.length : group.count
            }}</span>
            <small v-if="group.kind === 'issue'">{{
              artwork.repairable.length
                ? art('groups', { count: artwork.repairable.length })
                : tr('readOnly')
            }}</small>
            <small v-else>
              {{ formatSpace(group.bytes) }}
              <span v-if="group.selected">{{ tr('checked', { count: group.selected }) }}</span>
            </small>
          </button>
        </nav>
        <UsbCleanupList
          ref="list"
          :items="kind === 'issue' ? artwork.rows : items"
          :kind="kind"
          :checked="checked"
          :drive="drive"
          :run-id="runId"
          :busy="busy || !!plan || repairing || !!mediaPlan"
          :scanning="scanning"
          :repair-count="artwork.repairable.length"
          :repair-disabled="readOnly ? disabledHint || tr('wait') : ''"
          @repair="openRepair"
          @select="checked = $event"
        />
      </div>
      <div v-if="!plan && !repairing && !mediaPlan" class="selection">
        <BubbleBoxTrigger tag="span" :title="tr('residueHint')">
          <button
            type="button"
            class="button"
            :disabled="busy || scanning || !summary.remaining"
            @click="checked = changeSelection(checked, items.filter(isResidue), true)"
          >
            {{ tr('residue') }}
          </button>
        </BubbleBoxTrigger>
        <button
          type="button"
          class="button"
          :disabled="busy || !checked.size"
          @click="checked = new Set()"
        >
          {{ tr('clear') }}
        </button>
        <strong>{{ selectedLabel }}</strong>
      </div>
      <div v-if="!repairing" class="dialog-footer">
        <template v-if="mediaPlan">
          <span v-if="mediaPlan.token" class="warning">{{ t('pioneerUsb.keepConnected') }}</span>
          <button ref="back" class="button" type="button" :disabled="busy" @click="requestClose">
            {{ tr('back') }}
          </button>
          <BubbleBoxTrigger v-if="mediaPlan.token" tag="span" :title="readOnly ? disabledHint : ''">
            <button
              class="button button--primary"
              type="button"
              :disabled="readOnly"
              @click="confirmMedia"
            >
              {{ tr('media.apply') }}
            </button>
          </BubbleBoxTrigger>
        </template>
        <template v-else-if="plan">
          <span class="warning">{{ t('pioneerUsb.keepConnected') }}</span>
          <button
            ref="back"
            class="button"
            type="button"
            :disabled="busy"
            @click="plan = undefined"
          >
            {{ tr('back') }}
          </button>
          <BubbleBoxTrigger tag="span" :title="readOnly ? disabledHint : ''">
            <button
              class="button danger"
              type="button"
              :disabled="readOnly"
              @click="deleteConfirmed"
            >
              {{ tr('delete') }}
            </button>
          </BubbleBoxTrigger>
        </template>
        <template v-else>
          <UsbCleanupActions
            :drive="drive"
            :run-id="runId"
            :tracks="selectedTracks"
            :disabled="readOnly"
            @busy="setActionBusy"
            @changed="onOrganized"
            @notice="notice = $event"
          />
          <span class="spacer"></span>
          <BubbleBoxTrigger tag="span" :title="disabledHint">
            <button
              ref="preview"
              class="button button--primary"
              type="button"
              :disabled="!canPrepare || readOnly"
              @click="prepareCleanup"
            >
              {{ tr('preview') }}
            </button>
          </BubbleBoxTrigger>
          <button type="button" class="button" :disabled="busy" @click="requestClose">
            {{ t('common.close') }}
          </button>
        </template>
      </div>
    </section>
  </div>
</template>
<style scoped lang="scss">
.cleanup {
  display: flex;
  flex-direction: column;
  overflow: auto;
  width: min(1120px, calc(100vw - 36px));
  height: min(736px, calc(100vh - 76px));
  font-size: 12px;
  color: var(--text);
}
.overview,
.selection,
.status {
  display: flex;
  align-items: center;
  flex: none;
  gap: 8px;
  border-bottom: 1px solid var(--border);
  padding: 10px 14px;
}
.source {
  flex: 1;
  color: var(--text-bright);
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
  font-weight: 600;
}
.capacity {
  display: grid;
  grid-template-columns: auto auto;
  gap: 5px 15px;
  font-variant-numeric: tabular-nums;
  margin: 0 8px;
}
.meter {
  grid-column: 1 / -1;
  height: 4px;
  background: var(--border-strong);
  border-radius: 2px;
  overflow: hidden;
  div {
    height: 100%;
    background: var(--accent);
  }
}
.status {
  background: var(--bg-elev);
  max-height: 14vh;
  overflow: auto;
  overflow-wrap: anywhere;
  padding: 7px 14px;
  progress {
    flex: 1;
    min-width: 45px;
    height: 8px;
    accent-color: var(--accent);
  }
}
.content {
  flex: 1;
  min-height: 160px;
}
.workspace {
  display: grid;
  grid-template-columns: clamp(156px, 21%, 218px) minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
}
nav {
  overflow-y: auto;
  border-right: 1px solid var(--border);
  background-color: var(--bg-chrome);
  padding-block: 6px;
  button {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 3px 6px;
    width: 100%;
    color: var(--text);
    border: 0;
    background: none;
    padding: 8px 12px;
    text-align: left;
    font-size: 12px;
    font-family: inherit;
    cursor: pointer;
    &:hover {
      background: var(--hover);
    }
    &[aria-pressed='true'] {
      box-shadow: inset 3px 0 var(--accent);
      background: color-mix(in srgb, var(--accent) 16%, var(--bg));
      color: var(--text-bright);
      .category {
        font-weight: 600;
      }
    }
    small {
      grid-column: 1 / -1;
      color: var(--text-weak);
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      font-size: 11px;
      span {
        color: var(--accent-text);
      }
    }
    .count {
      font-variant-numeric: tabular-nums;
    }
    &:focus-visible {
      outline: 1px solid var(--accent);
      outline-offset: -1px;
    }
  }
}
.selection {
  border-top: 1px solid var(--border);
  border-bottom: none;
  flex-wrap: wrap;
  strong {
    margin-left: auto;
    font-weight: 500;
    color: var(--text-bright);
  }
}
.dialog-footer {
  padding: 10px 14px;
  align-items: center;
  gap: 8px;
}
.warning {
  color: var(--warning-text);
  margin-right: auto;
}
.failure,
.button.danger {
  color: color-mix(in srgb, var(--danger-text) 78%, var(--text-bright));
}
.button.danger {
  border-color: var(--danger-text);
  background: color-mix(in srgb, var(--danger-text) 14%, var(--bg-elev));
  &:hover {
    background: color-mix(in srgb, var(--danger-text) 26%, var(--bg-elev));
  }
}
.spacer {
  flex: 1;
}
</style>
