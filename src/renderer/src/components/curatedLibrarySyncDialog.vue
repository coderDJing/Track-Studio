<script setup lang="ts">
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { computed, nextTick, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { t } from '@renderer/utils/translate'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { runCuratedLibrarySyncUi } from '@renderer/composables/runCuratedLibrarySyncUi'
import { useCuratedLibrarySyncStatus } from '@renderer/composables/useCuratedLibrarySyncStatus'
import type { CuratedLibrarySyncOverview } from '../../../shared/curatedLibrarySync'

const emits = defineEmits(['cancel'])
const shell = useTemplateRef<HTMLElement>('shell')
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const { status, refreshStatus } = useCuratedLibrarySyncStatus()
const engaged = ref(false)
const invoking = ref(false)
const startError = ref('')
const progressTransitionEnabled = ref(true)
const minimumTerminalUpdatedAt = ref(0)
const overview = ref<CuratedLibrarySyncOverview | null>(null)
let disposed = false
let overviewRevision = 0

onUnmounted(() => {
  disposed = true
})

watch(
  () => status.value.running,
  (running) => {
    if (running) engaged.value = true
  },
  { immediate: true }
)

const cancelDialog = () => closeWithAnimation(() => emits('cancel'))
useConfirmDialogPresence()
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, cancelDialog)
const openCuratedSyncSettings = () => {
  closeWithAnimation(() => {
    emits('cancel')
    window.dispatchEvent(new CustomEvent('openDialogFromChild', { detail: 'cloudSync.settings' }))
  })
}
const syncing = computed(() => engaged.value && status.value.running)
const hasCurrentTerminal = computed(
  () =>
    engaged.value &&
    status.value.terminalStatus !== 'idle' &&
    status.value.updatedAtMs >= minimumTerminalUpdatedAt.value
)

const stages = [
  { key: 'scanning', label: 'cloudSync.curatedLibrary.phases.scanning' },
  { key: 'downloading', label: 'cloudSync.curatedLibrary.phases.downloading' },
  { key: 'uploading', label: 'cloudSync.curatedLibrary.phases.uploading' },
  { key: 'applying', label: 'cloudSync.curatedLibrary.phases.applying' }
] as const

const currentStage = computed(() => {
  if (!engaged.value) return ''
  return status.value.phase === 'waiting-first-snapshot' ? 'downloading' : status.value.phase
})

const progressPercent = computed(() => {
  if (!engaged.value) return 0
  if (!status.value.running) {
    return hasCurrentTerminal.value &&
      (status.value.terminalStatus === 'success' || status.value.terminalStatus === 'up_to_date')
      ? 100
      : 0
  }
  if (status.value.total > 0) {
    return Math.max(0, Math.min(100, Math.round((status.value.now / status.value.total) * 100)))
  }
  if (status.value.phase === 'scanning') return 10
  if (status.value.phase === 'waiting-first-snapshot') return 35
  if (status.value.phase === 'downloading') return 35
  if (status.value.phase === 'uploading') return 65
  if (status.value.phase === 'applying') return 90
  return 0
})

const activityText = computed(() => {
  if (!engaged.value) return ''
  const { phase, now, total } = status.value
  if (phase === 'downloading') {
    return t('cloudSync.curatedLibrary.activityDownloading', { now, total })
  }
  if (phase === 'uploading') {
    return t('cloudSync.curatedLibrary.activityUploading', { now, total })
  }
  if (phase === 'waiting-first-snapshot') {
    return t('cloudSync.curatedLibrary.activityWaitingFirstSnapshot')
  }
  if (phase === 'scanning') return t('cloudSync.curatedLibrary.activityScanning')
  if (phase === 'applying') return t('cloudSync.curatedLibrary.activityApplying')
  return ''
})

const terminalText = computed(() => {
  if (!hasCurrentTerminal.value || status.value.running) return ''
  if (status.value.terminalStatus === 'success') return t('cloudSync.curatedLibrary.syncSuccess')
  if (status.value.terminalStatus === 'up_to_date') {
    return t('cloudSync.curatedLibrary.alreadyLatest')
  }
  if (status.value.terminalStatus === 'cancelled') {
    return t('cloudSync.curatedLibrary.syncCancelled')
  }
  if (status.value.terminalStatus !== 'failed') return ''
  const messageKey =
    status.value.message === 'not_configured'
      ? 'cloudSync.notConfigured'
      : status.value.message === 'busy_library'
        ? 'cloudSync.curatedLibrary.errors.busyLibrary'
        : status.value.message === 'disk_full'
          ? 'cloudSync.curatedLibrary.errors.diskFull'
          : status.value.message === 'paused_offline'
            ? 'cloudSync.errors.cannotConnect'
            : status.value.message || 'cloudSync.curatedLibrary.syncFailed'
  return t(messageKey)
})

const refreshOverview = async () => {
  const revision = ++overviewRevision
  try {
    const nextOverview = (await window.electron.ipcRenderer.invoke(
      'curatedLibrarySync/getOverview'
    )) as CuratedLibrarySyncOverview
    if (disposed || revision !== overviewRevision) return
    overview.value = nextOverview
  } catch {}
}

const waitForPaint = () =>
  new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => resolve())
  })

const startSync = async () => {
  if (invoking.value || syncing.value || disposed) return
  invoking.value = true
  startError.value = ''
  shell.value?.focus({ preventScroll: true })
  try {
    // 先无动画清掉上一次的 100%，避免新任务从旧结果反向过渡到初始阶段。
    progressTransitionEnabled.value = false
    engaged.value = false
    overview.value = null
    await nextTick()
    if (disposed) return
    await refreshStatus()
    if (disposed) return
    minimumTerminalUpdatedAt.value = status.value.running ? 0 : status.value.updatedAtMs + 1
    engaged.value = true
    await nextTick()
    if (disposed) return
    await waitForPaint()
    if (disposed) return
    progressTransitionEnabled.value = true

    // 如果自动同步正在执行，此时直接显示它的当前进度并复用该任务。
    await runCuratedLibrarySyncUi({ trigger: 'manual', allowWhenDisabled: true })
  } catch (error) {
    if (!disposed) {
      startError.value =
        error instanceof Error && error.message
          ? error.message
          : t('cloudSync.curatedLibrary.syncFailed')
    }
  } finally {
    if (!disposed) {
      progressTransitionEnabled.value = true
      await refreshStatus()
      if (!disposed) await refreshOverview()
      if (!disposed) invoking.value = false
    }
  }
}

watch(
  () => status.value.terminalStatus,
  (terminalStatus) => {
    if (hasCurrentTerminal.value && terminalStatus !== 'idle') void refreshOverview()
  }
)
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
      <div :id="titleId" class="title dialog-title dialog-header">
        {{ t('cloudSync.syncCuratedLibrary') }}
      </div>
      <div class="body">
        <div class="hint">{{ t('cloudSync.curatedLibrary.manualHint') }}</div>
        <div class="stages">
          <div
            v-for="stage in stages"
            :key="stage.key"
            class="stage"
            :class="{ active: currentStage === stage.key }"
          >
            <div class="dot" />
            <div class="label">{{ t(stage.label) }}</div>
          </div>
        </div>
        <div class="progress">
          <div class="progress-row">
            <div
              class="bar"
              role="progressbar"
              :aria-valuenow="progressPercent"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-label="t('cloudSync.syncCuratedLibrary')"
            >
              <div
                class="fill"
                :class="{
                  running: syncing && status.total <= 0,
                  'with-transition': progressTransitionEnabled
                }"
                :style="{ width: `${progressPercent}%` }"
              />
            </div>
            <div class="percent-text">{{ progressPercent }}%</div>
          </div>
          <div class="progress-details" role="status">
            {{ syncing ? activityText : terminalText }}
          </div>
        </div>
        <div v-if="startError" class="sync-error selectable" role="alert">{{ startError }}</div>
        <div
          v-if="
            engaged &&
            !syncing &&
            overview &&
            (overview.conflicts.length || overview.failures.length)
          "
          class="result-details"
        >
          <span>
            {{
              t('cloudSync.curatedLibrary.conflictsCountShort', {
                count: overview.conflicts.length
              })
            }}
          </span>
          <span>
            {{
              t('cloudSync.curatedLibrary.failuresCountShort', {
                count: overview.failures.length
              })
            }}
          </span>
          <button type="button" class="result-settings-btn" @click="openCuratedSyncSettings">
            {{ t('cloudSync.settings') }}
          </button>
        </div>
      </div>
      <DialogActionFooter
        :action-label="
          invoking || syncing
            ? t('cloudSync.curatedLibrary.activityScanning')
            : t('cloudSync.startSync')
        "
        action-shortcut=""
        :action-disabled="invoking || syncing"
        :action-disabled-hint="
          invoking || syncing ? t('cloudSync.curatedLibrary.activityScanning') : ''
        "
        :aria-busy="invoking || syncing"
        :cancel-label="t('common.close')"
        @confirm="startSync"
        @cancel="cancelDialog"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.inner {
  width: 520px;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.title {
  color: var(--text);
}

.body {
  min-height: 0;
  overflow-y: auto;
  overflow-wrap: anywhere;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.hint,
.progress-details,
.result-details {
  text-align: center;
  font-size: 12px;
  color: var(--text-weak);
}

.stages {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.stage {
  display: flex;
  align-items: center;
  gap: 6px;
  opacity: 0.6;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--border);
}

.label {
  font-size: 11px;
  color: var(--text-weak);
  white-space: nowrap;
}

.stage.active {
  opacity: 1;
}

.stage.active .dot {
  background: var(--accent);
}

.progress {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.progress-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.bar {
  position: relative;
  flex: 1;
  min-width: 0;
  height: 10px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
}

.fill {
  height: 100%;
  background: var(--accent);
}

.fill.with-transition {
  transition: width 0.3s ease-in-out;
}

.fill.running {
  background-image: repeating-linear-gradient(
    45deg,
    rgba(255, 255, 255, 0.16) 0 8px,
    rgba(255, 255, 255, 0.04) 8px 16px
  );
  animation: move-stripes 1.2s linear infinite;
}

.percent-text {
  flex-shrink: 0;
  min-width: 34px;
  text-align: right;
  font-size: 11px;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

.sync-error {
  text-align: center;
  font-size: 12px;
  color: var(--danger-text);
  overflow-wrap: anywhere;
}

.progress-details {
  min-height: 16px;
  line-height: 16px;
}

.result-details {
  display: flex;
  justify-content: center;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
}

.result-settings-btn {
  padding: 2px 8px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--accent);
  font-size: 12px;
  cursor: pointer;
}

.result-settings-btn:hover {
  border-color: var(--accent);
  background: var(--hover);
}

.result-settings-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

@keyframes move-stripes {
  from {
    background-position: 0 0;
  }
  to {
    background-position: 100px 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .fill.running {
    animation: none;
  }
}
</style>
