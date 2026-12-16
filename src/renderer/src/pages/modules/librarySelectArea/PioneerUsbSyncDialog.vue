<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch
} from 'vue'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import type {
  UsbInspectionProgress,
  UsbSyncReport,
  UsbSyncAction,
  UsbSyncChoice
} from '@shared/pioneerUsbSync'
import type { PioneerUsbWritePreview, PioneerUsbWriteResponse } from '@shared/pioneerUsbWrite'
import { usbSyncTitleKey } from './usbSyncTitle'
import PioneerUsbSyncProgress from './PioneerUsbSyncProgress.vue'
import PioneerUsbConflicts from './PioneerUsbConflicts.vue'
import type { PioneerDriveIcon } from './useRekordboxSourceIcons'

const props = defineProps<{ drive: PioneerDriveIcon }>()
const emit = defineEmits<{ close: [changed: boolean] }>()
useConfirmDialogPresence()
const shell = useTemplateRef<HTMLElement>('shell')
const closeButtonRef = useTemplateRef<HTMLButtonElement>('closeButtonRef')
const conflictsRef = useTemplateRef<InstanceType<typeof PioneerUsbConflicts>>('conflictsRef')
const { dialogVisible, closing, closeWithAnimation } = useDialogTransition()
const report = shallowRef<UsbSyncReport>()
const title = computed(() => t(usbSyncTitleKey(report.value?.state ?? props.drive.syncState)))
const review = ref(false)
const selected = computed(() => Object.keys(choices.value).length)
const remainingCount = computed(() =>
  report.value ? report.value.conflicts.filter((row) => !choices.value[row.key]).length : 0
)
const errorSource = ref<'inspect' | 'execute' | ''>('')
const comparing = computed(
  () =>
    !!report.value?.actions.length &&
    !busy.value &&
    !success.value &&
    !(error.value && errorSource.value === 'inspect') &&
    !!(report.value.conflicts.length || report.value.exclusive)
)
const choices = ref<Record<string, UsbSyncChoice>>({})
const initialChoices = ref<Record<string, UsbSyncChoice>>({})
const hasModifiedChoices = computed(() => {
  const keys = new Set([...Object.keys(choices.value), ...Object.keys(initialChoices.value)])
  for (const key of keys) {
    if (choices.value[key] !== initialChoices.value[key]) return true
  }
  return false
})
const busy = ref(false),
  error = ref(''),
  success = ref('')
const completedAction = ref<UsbSyncAction | ''>('')
const successTitle = computed(() => {
  if (completedAction.value === 'restore' || completedAction.value === 'undo') {
    return tr('restoredTitle')
  }
  if (completedAction.value === 'complete') return tr('completeTitle')
  if (completedAction.value === 'sync') return tr('syncTitle')
  if (completedAction.value === 'repair') return tr('repairTitle')
  if (completedAction.value === 'continue') return tr('savedTitle')
  return tr('mergeTitle')
})
const ipc = window.electron.ipcRenderer
const progress = shallowRef<UsbInspectionProgress>({ stage: 'detect' })
let inspectionId = ''
let writeId = ''
const cancelInspection = () => {
  if (!inspectionId) return
  ipc.send('pioneer-device-library:cancel-inspect-sync', inspectionId)
  inspectionId = ''
}
const confirmCloseOpen = ref(false)
const close = () => {
  if (closing.value || (busy.value && report.value)) return
  cancelInspection()
  closeWithAnimation(() => emit('close', !!success.value))
}
const requestClose = async () => {
  if (closing.value || (busy.value && report.value) || confirmCloseOpen.value) return
  if (hasModifiedChoices.value && !success.value && !busy.value) {
    confirmCloseOpen.value = true
    try {
      const result = await confirm({
        title: tr('compare.discardChoicesTitle'),
        content: [tr('compare.discardChoicesBody')],
        confirmText: tr('compare.discardChoicesConfirm'),
        cancelText: t('common.cancel'),
        destructive: true
      })
      if (result !== 'confirm') return
    } finally {
      confirmCloseOpen.value = false
    }
  }
  close()
}
const handleEscapeClose = () => {
  if (closing.value || (busy.value && report.value)) return
  if (conflictsRef.value?.dismissOverlay()) return
  if (review.value) {
    review.value = false
    return
  }
  void requestClose()
}
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, handleEscapeClose)
const ready = computed(() => report.value?.conflicts.every((row) => !!choices.value[row.key]))
const tr = (key: string, values?: Record<string, unknown>) => t('pioneerUsb.' + key, values)
const onProgress = (_event: unknown, id: string, update: UsbInspectionProgress) => {
  if (id && (id === inspectionId || id === writeId)) progress.value = update
}
const stopProgress = ipc.on('pioneer-device-library:inspect-sync-progress', onProgress)
onBeforeUnmount(() => {
  cancelInspection()
  stopProgress()
})
async function run(source: 'inspect' | 'execute', task: () => Promise<void>) {
  busy.value = true
  error.value = ''
  errorSource.value = ''
  try {
    await task()
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
    errorSource.value = source
  } finally {
    writeId = ''
    busy.value = false
  }
}
async function load() {
  if (closing.value) return
  review.value = false
  report.value = undefined
  success.value = ''
  completedAction.value = ''
  await run('inspect', async () => {
    progress.value = { stage: 'detect' }
    const id = crypto.randomUUID()
    inspectionId = id
    let data: UsbSyncReport | null
    try {
      data = await ipc.invoke('pioneer-device-library:inspect-sync', props.drive.path, id)
      if (!data || id !== inspectionId) return
    } finally {
      inspectionId = ''
    }
    const defaults = Object.fromEntries(
      data.conflicts.filter((c) => c.allowBoth).map((c) => [c.key, 'both' as UsbSyncChoice])
    )
    choices.value = { ...defaults }
    initialChoices.value = { ...defaults }
    report.value = data
  })
}
async function execute(action: UsbSyncAction) {
  const current = report.value
  if (closing.value || busy.value || !current || !ready.value || (comparing.value && !review.value))
    return
  await run('execute', async () => {
    writeId = crypto.randomUUID()
    progress.value = { stage: 'saving' }
    const drive = props.drive
    if (action === 'undo' || action === 'restore' || action === 'continue') {
      await ipc.invoke(
        'pioneer-device-library:resolve-recovery',
        drive.path,
        action,
        current.revision,
        writeId
      )
    } else {
      const request = {
        rootPath: drive.path,
        usbUuid: drive.usbUuid,
        libraryType: drive.libraryType,
        operation: {
          kind: 'manage-library',
          action,
          revision: current.revision,
          choices: { ...choices.value }
        }
      }
      const response = (await ipc.invoke(
        'pioneer-device-library:prepare-write',
        request,
        writeId
      )) as PioneerUsbWriteResponse<PioneerUsbWritePreview>
      if (!response.ok) throw new Error(response.error)
      const result = (await ipc.invoke(
        'pioneer-device-library:apply-write',
        response.result.token,
        writeId
      )) as PioneerUsbWriteResponse
      if (!result.ok) throw new Error(result.error)
    }
    completedAction.value = action
    success.value = tr(action === 'restore' || action === 'undo' ? 'restored' : 'verified')
  })
}
function dismissExecuteError() {
  error.value = ''
  errorSource.value = ''
  shell.value?.focus({ preventScroll: true })
}
watch(
  [review, busy, success, comparing],
  async ([isReview, isBusy, hasSuccess, isComparing]) => {
    if (closing.value || typeof document === 'undefined' || !shell.value) return
    await nextTick()
    if (closing.value || !shell.value) return
    const active = document.activeElement
    if (active && shell.value.contains(active)) return
    if (hasSuccess) {
      closeButtonRef.value?.focus({ preventScroll: true })
      return
    }
    if (isBusy) {
      shell.value.focus({ preventScroll: true })
      return
    }
    if (isComparing && isReview) {
      const firstReviewRow = shell.value.querySelector<HTMLElement>('.review-row')
      ;(firstReviewRow ?? shell.value).focus({ preventScroll: true })
      return
    }
    if (isComparing && !isReview) {
      const activeEntry = shell.value.querySelector<HTMLElement>('.entry.active')
      ;(activeEntry ?? shell.value).focus({ preventScroll: true })
      return
    }
    shell.value.focus({ preventScroll: true })
  },
  { flush: 'post' }
)
onMounted(() => {
  void load()
})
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
      class="inner usb-sync"
      :class="{ comparing }"
      :inert="closing || confirmCloseOpen"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">{{ title }}</div>
      <main :class="{ summary: comparing }">
        <div class="source">{{ drive.tooltip }}</div>
        <template v-if="success">
          <div class="usb-sync-result-title" role="status">{{ successTitle }}</div>
          <p class="usb-sync-result-copy">{{ success }}</p>
        </template>
        <PioneerUsbSyncProgress v-else-if="busy" :progress="progress" :saving="!!report" />
        <p v-else-if="error && errorSource === 'inspect'" class="usb-sync-error" role="alert">
          {{ error }}
        </p>
        <template v-else-if="report">
          <div v-if="error && errorSource === 'execute'" class="usb-sync-error-banner" role="alert">
            <span>{{ error }}</span>
            <button
              type="button"
              class="usb-sync-error-dismiss"
              :aria-label="t('common.close')"
              @click="dismissExecuteError"
            >
              ×
            </button>
          </div>
          <strong v-if="!comparing || report.state === 'repair'">{{
            tr('state.' + report.state)
          }}</strong>
          <p
            v-if="
              report.state !== 'interrupted' &&
              report.state !== 'protected' &&
              report.mergedTracks === undefined
            "
          >
            {{ tr('counts', { tracks: report.tracks, lists: report.playlists }) }}
          </p>
          <p v-if="report.deviceOnly !== undefined">
            {{
              tr('exclusive', {
                device: report.deviceOnly,
                one: report.oneOnly,
                tracks: report.mergedTracks
              })
            }}
          </p>
          <p v-if="report.detail">{{ report.detail }}</p>
          <p v-if="report.actions.includes('undo')">{{ tr('undoNote') }}</p>
          <p v-if="report.actions.length && (!comparing || review)" class="hint">
            {{ tr('keepConnected') }}
          </p>
        </template>
      </main>
      <PioneerUsbConflicts
        v-if="comparing && report"
        ref="conflictsRef"
        :report="report"
        :choices="choices"
        :review="review"
        @choose="(key, side) => (choices[key] = side)"
        @back="review = false"
      />
      <div class="dialog-footer">
        <span v-if="comparing && report?.conflicts.length" class="progress">{{
          tr('compare.progress', { n: selected, total: report.conflicts.length })
        }}</span>
        <button v-if="comparing && review" type="button" class="button" @click="review = false">
          {{ tr('compare.back') }}
        </button>
        <button
          v-if="error || report?.state === 'protected'"
          type="button"
          class="button"
          @click="load"
        >
          {{ tr('checkAgain') }}
        </button>
        <BubbleBoxTrigger
          v-if="comparing && !review"
          tag="span"
          class="action-anchor"
          :title="
            !ready && remainingCount ? tr('compare.reviewDisabledHint', { n: remainingCount }) : ''
          "
        >
          <button
            type="button"
            class="button button--primary"
            :disabled="!ready"
            @click="review = true"
          >
            {{ tr('compare.review') }}
          </button>
        </BubbleBoxTrigger>
        <template v-else-if="!busy && !(error && errorSource === 'inspect') && !success">
          <button
            v-for="action in report?.actions"
            :key="action"
            type="button"
            class="button"
            :class="{ 'button--primary': action !== 'restore' && action !== 'undo' }"
            :disabled="!ready"
            @click="execute(action)"
          >
            {{ tr('action.' + action) }}
          </button>
        </template>
        <button
          ref="closeButtonRef"
          type="button"
          class="button"
          :class="{ 'button--primary': !!success }"
          :disabled="closing || (busy && !!report)"
          @click="requestClose"
        >
          {{
            t(
              busy && !report
                ? 'common.cancel'
                : success || !report?.actions.length
                  ? 'common.close'
                  : 'pioneerUsb.later'
            )
          }}
        </button>
      </div>
    </section>
  </div>
</template>
<style scoped lang="scss">
.usb-sync {
  display: flex;
  flex-direction: column;
  width: min(580px, calc(100vw - 32px));
  max-height: calc(100vh - 48px);
  color: var(--text);
}
main {
  padding: 12px 16px;
  overflow: auto;
  overflow-wrap: anywhere;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-line;
}
p {
  margin: 6px 0;
}
.usb-sync-result-title {
  color: var(--text);
  font-size: 17px;
  font-weight: 600;
  line-height: 1.45;
}
.usb-sync-result-copy {
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.55;
}
.source,
.hint {
  color: var(--text-weak);
}
.source {
  margin-bottom: 8px;
}
.usb-sync-error {
  color: var(--danger-text);
}
.usb-sync-error-banner {
  flex-basis: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 4px;
  border: 1px solid var(--danger-text);
  background: color-mix(in srgb, var(--danger-text) 10%, var(--bg-elev));
  color: var(--danger-text);
}
.usb-sync-error-dismiss {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.usb-sync-error-dismiss:hover {
  background: var(--hover);
}
.usb-sync-error-dismiss:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.action-anchor {
  display: inline-flex;
}
.comparing {
  width: min(1150px, calc(100vw - 44px));
  height: min(752px, calc(100vh - 84px));
}
.summary {
  flex-shrink: 0;
  padding: 8px 14px;
  display: flex;
  align-items: center;
  gap: 4px 20px;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--border);
  max-height: 22%;
  font-size: 12px;
  .source {
    font-weight: 600;
    color: var(--text-bright);
  }
  .source,
  p {
    margin: 0;
  }
}
.progress {
  margin-right: auto;
  font-size: 12px;
  color: var(--text-weak);
  align-self: center;
}
button:focus-visible,
input:focus-visible {
  outline: 1px solid var(--accent);
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
