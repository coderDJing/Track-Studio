<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import { t } from '@renderer/utils/translate'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { LibraryRelocateProgress } from 'src/main/services/libraryRelocate/types'

type RelocateAction = 'continue' | 'abort' | 'retry' | 'cancel' | 'enter-library' | 'get-state'
type ActionFailure = {
  code?: string
  message?: string
}

const progress = ref<LibraryRelocateProgress | null>(null)
const action = ref<RelocateAction | null>(null)
const actionFailure = ref<ActionFailure | null>(null)
const mainRef = useTemplateRef<HTMLElement>('mainRef')
const actionsRef = useTemplateRef<HTMLElement>('actionsRef')
let progressRevision = 0
let disposed = false

const phase = computed(() => progress.value?.phase || 'preparing')
const percent = computed(() => {
  const state = progress.value
  if (state?.phase !== 'copying') return undefined
  const byBytes = state.totalBytes > 0
  const total = byBytes ? state.totalBytes : state.totalFiles
  if (total <= 0) return undefined
  const copied = byBytes ? state.copiedBytes : state.copiedFiles
  return Math.max(0, Math.min(100, Math.round((copied / total) * 100)))
})
const sizeText = computed(() => {
  if (percent.value === undefined) return ''
  const copied = progress.value?.copiedBytes || 0
  const total = progress.value?.totalBytes || 0
  if (total <= 0) return ''
  return `${formatBytes(copied)} / ${formatBytes(total)}`
})
const phaseI18nKey = computed(() => {
  if (phase.value === 'abort-only') return 'abortOnly'
  if (phase.value === 'deleting-source') return 'deletingSource'
  if (phase.value === 'source-cleanup-failed') return 'sourceCleanupFailed'
  return phase.value
})
const phaseTitle = computed(() => t(`migration.movePhase.${phaseI18nKey.value}`))
const formatError = (code?: string, message?: string) => {
  if (!code) return message || ''
  const key = `migration.moveDialog.issues.${code}`
  const translated = t(key, { path: message || '' })
  return translated === key ? message || '' : translated
}
const errorText = computed(() =>
  formatError(progress.value?.errorCode, progress.value?.errorMessage)
)
const actionErrorText = computed(() => {
  const failure = actionFailure.value
  return failure
    ? formatError(failure.code, failure.message) || t('migration.moveHint.actionFailed')
    : ''
})
const showProgressBar = computed(() =>
  [
    'copying',
    'renaming',
    'verifying',
    'switching',
    'deleting-source',
    'cleanup',
    'preparing'
  ].includes(phase.value)
)
const showCancel = computed(() => progress.value?.canCancel === true)
const showPromptActions = computed(() => phase.value === 'prompt')
const showAbortOnly = computed(() => phase.value === 'abort-only')
const showFailedActions = computed(() => phase.value === 'failed')
const showAbort = computed(
  () =>
    showPromptActions.value ||
    showAbortOnly.value ||
    (showFailedActions.value && progress.value?.canAbort !== false)
)
const showEnterLibrary = computed(() => phase.value === 'source-cleanup-failed')

const formatBytes = (value: number) => {
  const bytes = Math.max(0, Number(value) || 0)
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let index = 0
  let result = bytes
  while (result >= 1024 && index < units.length - 1) {
    result /= 1024
    index += 1
  }
  const precision = index === 0 || result >= 100 ? 0 : 1
  return `${result.toFixed(precision)} ${units[index]}`
}

const applyProgress = (payload: unknown) => {
  if (payload && typeof payload !== 'object') return
  const next = (payload || null) as LibraryRelocateProgress | null
  const prevPhase = progress.value?.phase
  const prevCanCancel = progress.value?.canCancel
  if (prevPhase !== next?.phase) actionFailure.value = null
  progress.value = next
  if ((prevPhase !== next?.phase || prevCanCancel !== next?.canCancel) && action.value === null) {
    void nextTick(restoreActionFocus)
  }
}

const loadState = async () => {
  const revision = progressRevision
  const state: { progress: LibraryRelocateProgress | null } =
    await window.electron.ipcRenderer.invoke('library-relocate:get-state')
  if (disposed) return
  if (revision === progressRevision) applyProgress(state.progress)
}

const restoreActionFocus = () => {
  if (disposed || typeof document === 'undefined') return
  const active = document.activeElement
  if (active && active !== document.body && active !== mainRef.value) return
  const nextTarget =
    actionsRef.value?.querySelector<HTMLButtonElement>('button.button--primary:not(:disabled)') ??
    actionsRef.value?.querySelector<HTMLButtonElement>('button:not(:disabled)') ??
    mainRef.value
  nextTarget?.focus({ preventScroll: true })
}

const invokeAction = async (next: RelocateAction) => {
  if (action.value || disposed) return
  if (
    typeof document !== 'undefined' &&
    document.activeElement &&
    actionsRef.value?.contains(document.activeElement)
  ) {
    mainRef.value?.focus({ preventScroll: true })
  }
  action.value = next
  actionFailure.value = null
  try {
    if (next === 'get-state') {
      await loadState()
      return
    }
    const result: { success: boolean; code?: string; message?: string } =
      await window.electron.ipcRenderer.invoke(`library-relocate:${next}`)
    if (disposed) return
    if (!result.success) actionFailure.value = result
  } catch (error) {
    console.error('[library-relocate] action failed', next, error)
    if (!disposed && (next !== 'get-state' || !progress.value)) actionFailure.value = {}
  } finally {
    if (!disposed) {
      action.value = null
      void nextTick(restoreActionFocus)
    }
  }
}

const handleProgress = (_event: unknown, payload: unknown) => {
  progressRevision += 1
  applyProgress(payload)
}

onMounted(() => {
  window.electron.ipcRenderer.on('library-relocate:progress', handleProgress)
  void invokeAction('get-state')
})

onBeforeUnmount(() => {
  disposed = true
  window.electron.ipcRenderer.removeListener('library-relocate:progress', handleProgress)
})
</script>

<template>
  <div class="relocate-root">
    <div class="relocate-titlebar canDrag">
      <span class="title unselectable">{{ t('migration.moveDialog.title') }}</span>
    </div>
    <main
      ref="mainRef"
      class="relocate-body"
      tabindex="0"
      :aria-label="t('migration.moveDialog.title')"
    >
      <div id="relocate-status" class="relocate-status" role="status">{{ phaseTitle }}</div>

      <div v-if="showPromptActions" class="relocate-hint">{{ t('migration.moveHint.prompt') }}</div>
      <div v-else-if="showAbortOnly" class="relocate-hint">
        {{ t('migration.moveHint.abortOnly') }}
      </div>
      <div v-else-if="showProgressBar" class="relocate-hint">
        {{ t('migration.moveHint.locked') }}
      </div>

      <bubbleBoxTrigger
        v-if="progress?.sourcePath"
        class="relocate-path relocate-path-summary"
        :title="progress.sourcePath"
        :max-width="480"
        only-when-overflow
        tabindex="0"
      >
        {{ t('migration.moveDialog.currentPath', { path: progress.sourcePath }) }}
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        v-if="progress?.destPath"
        class="relocate-path relocate-path-summary"
        :title="progress.destPath"
        :max-width="480"
        only-when-overflow
        tabindex="0"
      >
        {{ t('migration.moveDialog.newPath', { path: progress.destPath }) }}
      </bubbleBoxTrigger>

      <div
        v-if="showProgressBar"
        class="relocate-progress"
        :class="{ 'relocate-progress--indeterminate': percent === undefined }"
        role="progressbar"
        aria-labelledby="relocate-status"
        :aria-valuenow="percent"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div
          class="relocate-progress-fill"
          :style="percent === undefined ? undefined : { width: `${percent}%` }"
        />
      </div>
      <div v-if="percent !== undefined" class="relocate-percent">
        {{ percent }}%
        <span v-if="sizeText"> · {{ sizeText }}</span>
      </div>
      <bubbleBoxTrigger
        v-if="progress?.currentPath && phase === 'copying'"
        class="relocate-current"
        tag="div"
        :title="progress.currentPath"
        :only-when-overflow="true"
      >
        {{ progress.currentPath }}
      </bubbleBoxTrigger>

      <div
        v-if="errorText && (showFailedActions || showAbortOnly || showEnterLibrary)"
        class="relocate-error"
        role="alert"
      >
        {{ errorText }}
      </div>
      <div v-if="progress?.leftoverSourcePath" class="relocate-path">
        {{ t('migration.moveHint.sourceCleanupFailed') }}
        {{ progress.leftoverSourcePath }}
      </div>
    </main>
    <footer
      v-if="
        showPromptActions ||
        showAbortOnly ||
        showFailedActions ||
        showCancel ||
        showEnterLibrary ||
        actionErrorText
      "
      class="relocate-footer canNotDrag"
    >
      <div v-if="actionErrorText" class="relocate-error" role="alert">{{ actionErrorText }}</div>
      <div ref="actionsRef" class="relocate-actions" :aria-busy="action !== null">
        <button
          v-if="showAbort"
          type="button"
          class="button"
          :disabled="action !== null"
          @click="invokeAction('abort')"
        >
          {{ t('migration.moveHint.abort') }}
        </button>
        <button
          v-if="showPromptActions"
          type="button"
          class="button button--primary"
          :disabled="action !== null"
          @click="invokeAction('continue')"
        >
          {{ t('migration.moveHint.continue') }}
        </button>
        <button
          v-if="showFailedActions"
          type="button"
          class="button button--primary"
          :disabled="action !== null"
          @click="invokeAction('retry')"
        >
          {{ t('migration.moveHint.retry') }}
        </button>
        <button
          v-if="!progress && actionErrorText"
          type="button"
          class="button"
          :disabled="action !== null"
          @click="invokeAction('get-state')"
        >
          {{ t('common.retry') }}
        </button>
        <button
          v-if="showCancel"
          type="button"
          class="button"
          :disabled="action !== null"
          @click="invokeAction('cancel')"
        >
          {{ t('common.cancel') }}
        </button>
        <button
          v-if="showEnterLibrary"
          type="button"
          class="button button--primary"
          :disabled="action !== null"
          @click="invokeAction('enter-library')"
        >
          {{ t('migration.moveHint.enterLibrary') }}
        </button>
      </div>
    </footer>
  </div>
</template>

<style lang="scss">
html,
body {
  width: 100%;
  height: 100%;
  overflow: hidden;
}

#app {
  color: var(--text);
  background-color: var(--bg);
  width: 100vw;
  height: 100vh;
  overflow: hidden;
}

body {
  margin: 0px;
  background-color: var(--bg);
}
</style>

<style scoped>
.relocate-root {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  overflow: hidden;
  color: var(--text);
  background: var(--bg);
}

.relocate-titlebar {
  flex-shrink: 0;
  height: 34px;
  line-height: 34px;
  text-align: center;
  font-size: 13px;
  color: var(--text-bright, var(--text));
  background-color: var(--bg-chrome);
  border-bottom: 1px solid var(--border);
}

.relocate-titlebar .title {
  font-weight: bold;
}

.relocate-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  padding: 12px 20px 18px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  user-select: text;
}

.relocate-status {
  color: var(--accent-text, var(--accent));
}

.relocate-hint,
.relocate-path,
.relocate-percent,
.relocate-current,
.relocate-error {
  margin-top: 10px;
  color: var(--text-weak);
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.relocate-current,
.relocate-path-summary {
  flex-shrink: 0;
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.relocate-error {
  color: var(--danger-text);
}

.relocate-progress {
  flex: 0 0 8px;
  margin-top: 14px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--bg-elev);
}

.relocate-progress-fill {
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
  transition: width 180ms ease-out;
}

.relocate-progress--indeterminate .relocate-progress-fill {
  width: 32%;
}

@media (prefers-reduced-motion: no-preference) {
  .relocate-progress--indeterminate .relocate-progress-fill {
    animation: relocate-progress 1.2s ease-in-out infinite alternate;
  }

  @keyframes relocate-progress {
    to {
      transform: translateX(212.5%);
    }
  }
}

.relocate-footer {
  flex-shrink: 0;
  display: grid;
  gap: 10px;
  padding: 12px 20px;
  border-top: 1px solid var(--border);
  background: var(--bg);
}

.relocate-footer .relocate-error {
  max-height: 4.8em;
  overflow-y: auto;
  margin: 0;
}

.relocate-body:focus-visible,
.relocate-path-summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.relocate-actions .button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.relocate-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}

.relocate-actions .button {
  min-width: 88px;
  text-align: center;
}
</style>
