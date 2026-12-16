<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { useI18n } from '@renderer/composables/useI18n'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import type { CloudSyncResult } from 'src/types/cloudSync'

const emit = defineEmits<{ cancel: [] }>()
const runtime = useRuntimeStore()
const { t } = useI18n()
const shell = useTemplateRef<HTMLElement>('shell')
const { dialogVisible, closeWithAnimation } = useDialogTransition()
useConfirmDialogPresence()
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, () => closeDialog())
const configured = ref<boolean | null>(null)
const message = ref('')
const starting = ref(false)
const cancelRequested = ref(false)
const alreadyLatest = ref(false)
let disposed = false

const syncing = computed(() => runtime.cloudSync.syncing)
const phase = computed(() => runtime.cloudSync.phase)
const percent = computed(() => (alreadyLatest.value ? 100 : runtime.cloudSync.percent))
const progressDetails = computed(() => runtime.cloudSync.details)
const stages = ['checking', 'diffing', 'analyzing', 'pulling', 'committing', 'finalizing'] as const
const currentPhaseIndex = computed(() => stages.findIndex((stage) => stage === phase.value))
const cancelled = computed(() => runtime.cloudSync.status === 'cancelled')

function closeDialog() {
  if (syncing.value) runtime.setCloudSyncMinimized(true)
  closeWithAnimation(() => emit('cancel'))
}

const openSettings = () => {
  closeWithAnimation(() => {
    emit('cancel')
    window.dispatchEvent(new CustomEvent('openDialogFromChild', { detail: 'cloudSync.settings' }))
  })
}

const startSync = async () => {
  if (starting.value || syncing.value || configured.value !== true) return
  message.value = ''
  alreadyLatest.value = false
  starting.value = true
  shell.value?.focus({ preventScroll: true })
  try {
    const result: CloudSyncResult = await window.electron.ipcRenderer.invoke('cloudSync/start')
    if (disposed) return
    if (result === 'not_configured') configured.value = false
    if (result === 'already_latest') alreadyLatest.value = true
  } catch {
    if (!disposed) message.value = t('cloudSync.errors.syncFailed')
  } finally {
    starting.value = false
  }
}

const cancelSync = async () => {
  if (cancelRequested.value || !runtime.cloudSync.cancelable) return
  cancelRequested.value = true
  shell.value?.focus({ preventScroll: true })
  message.value = ''
  try {
    const accepted = await window.electron.ipcRenderer.invoke('cloudSync/cancel')
    if (!accepted) cancelRequested.value = false
  } catch {
    cancelRequested.value = false
    if (!disposed) message.value = t('cloudSync.errors.cancelFailed')
  }
}
watch(
  [syncing, () => runtime.cloudSync.cancelable, starting],
  ([active]) => {
    if (!active) cancelRequested.value = false
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null
    if (!activeEl || !shell.value?.contains(activeEl)) {
      shell.value?.focus({ preventScroll: true })
    }
  },
  { flush: 'post' }
)

onMounted(async () => {
  runtime.setCloudSyncMinimized(false)
  try {
    const config = await window.electron.ipcRenderer.invoke('cloudSync/config/get')
    if (!disposed) configured.value = !!config?.userKey
  } catch {
    if (!disposed) {
      configured.value = false
      message.value = t('cloudSync.errors.loadConfigFailed')
    }
  }
})
onUnmounted(() => {
  disposed = true
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      :aria-labelledby="titleId"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">
        {{ t('cloudSync.syncFingerprints') }}
      </div>
      <div class="body">
        <p v-if="configured === false && !syncing && !message" class="hint">
          {{ t('cloudSync.notConfigured') }}
        </p>
        <div v-if="configured || syncing" class="status">
          <ol class="stages">
            <li
              v-for="(stage, index) in stages"
              :key="stage"
              :class="{ active: index <= currentPhaseIndex }"
              :aria-current="index === currentPhaseIndex ? 'step' : undefined"
            >
              {{ t(`cloudSync.phases.${stage}`) }}
            </li>
          </ol>
          <div class="progress">
            <progress :value="percent" max="100" :aria-label="t('cloudSync.syncFingerprints')" />
            <span>{{ percent }}%</span>
          </div>
          <div class="progress-details" role="status">
            <template v-if="cancelRequested">{{ t('cloudSync.canceling') }}</template>
            <template v-else-if="alreadyLatest">{{ t('cloudSync.alreadyLatest') }}</template>
            <template v-else-if="cancelled">{{ t('cloudSync.syncCancelled') }}</template>
            <template v-else-if="phase === 'waiting'">{{ t('cloudSync.waiting') }}</template>
            <template v-else-if="phase === 'checking' && progressDetails.clientCount != null">
              <span>{{ t('cloudSync.clientCount') }} {{ progressDetails.clientCount }}</span>
              <span>{{ t('cloudSync.serverCount') }} {{ progressDetails.serverCount ?? '—' }}</span>
            </template>
            <template v-else-if="phase === 'diffing'">
              <span>{{ t('cloudSync.toUpload') }} {{ progressDetails.toAddCount ?? 0 }}</span>
            </template>
            <template v-else-if="phase === 'pulling' && progressDetails.totalPages">
              <span>
                {{ t('cloudSync.pulledPages') }} {{ progressDetails.pulledPages }} /
                {{ progressDetails.totalPages }}
              </span>
            </template>
          </div>
        </div>
        <p v-if="message" class="error selectable" role="alert">{{ message }}</p>
      </div>
      <div v-if="syncing" class="dialog-footer">
        <button
          v-if="runtime.cloudSync.cancelable"
          type="button"
          class="button"
          :disabled="cancelRequested"
          @click="cancelSync"
        >
          {{ t(cancelRequested ? 'cloudSync.canceling' : 'cloudSync.cancelSync') }}
        </button>
        <button type="button" class="button" @click="closeDialog">
          {{ t('cloudSync.minimize') }}
        </button>
      </div>
      <DialogActionFooter
        v-else
        :action-label="t(configured === false ? 'cloudSync.settings' : 'cloudSync.startSync')"
        action-shortcut=""
        :cancel-label="t('common.close')"
        :action-disabled="starting || configured === null"
        :action-disabled-hint="
          configured === null ? t('common.loading') : starting ? t('cloudSync.waiting') : ''
        "
        :aria-busy="starting || configured === null"
        @confirm="configured === false ? openSettings() : startSync()"
        @cancel="closeDialog"
      />
    </div>
  </div>
</template>

<style scoped>
.inner {
  width: 520px;
  display: flex;
  flex-direction: column;
}
.body {
  min-height: 0;
  overflow: auto;
  overflow-wrap: anywhere;
  padding: 20px;
}
.status {
  display: grid;
  gap: 12px;
}
.stages {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px 12px;
  list-style: none;
  padding: 0;
  margin: 0;
}
.stages li {
  display: flex;
  gap: 6px;
  color: var(--text-weak);
  font-size: 12px;
}
.stages li::before {
  content: '';
  width: 7px;
  height: 7px;
  margin-top: 4px;
  flex: none;
  border-radius: 50%;
  background: var(--border);
}
.stages li.active {
  color: var(--text);
}
.stages li.active::before {
  background: var(--accent);
}
.stages li[aria-current='step'] {
  font-weight: 600;
}
.progress {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.progress progress {
  flex: 1;
  min-width: 0;
  height: 10px;
  appearance: none;
}
.progress progress::-webkit-progress-bar {
  border-radius: 5px;
  background: var(--bg);
  border: 1px solid var(--border);
}
.progress progress::-webkit-progress-value {
  border-radius: 5px;
  background: var(--accent);
  transition: width 0.2s ease;
}
.progress-details {
  color: var(--text-weak);
  font-size: 12px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
}
.progress-details:empty {
  display: none;
}
.hint,
.error {
  margin: 0;
  font-size: 13px;
}
.error {
  margin-top: 8px;
  color: var(--danger-text);
}
.dialog-footer .button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
