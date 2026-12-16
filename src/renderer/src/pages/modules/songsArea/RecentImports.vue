<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { v4 as uuidV4 } from 'uuid'
import { useRuntimeStore } from '@renderer/stores/runtime'
import utils from '@renderer/utils/utils'
import type { usePlaylistImports } from './composables/usePlaylistImports'

const props = defineProps<{ model: ReturnType<typeof usePlaylistImports>; ready: boolean }>()
const { t, locale } = useI18n()
const runtime = useRuntimeStore()
const dialog = ref<HTMLDialogElement | null>(null)
const scopeId = `recent-imports-${uuidV4()}`
let modalSessionActive = false
let opener: HTMLElement | null = null

const enterModalSession = () => {
  if (modalSessionActive) return
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  utils.setHotkeysScpoe(scopeId)
  runtime.openConfirmDialogCount++
  modalSessionActive = true
}

const leaveModalSession = (restoreFocus: boolean) => {
  if (!modalSessionActive) return
  modalSessionActive = false
  utils.delHotkeysScope(scopeId)
  runtime.openConfirmDialogCount = Math.max(0, runtime.openConfirmDialogCount - 1)
  if (restoreFocus && opener?.isConnected) {
    opener.focus({ preventScroll: true })
  }
  opener = null
}

watchEffect(
  () => {
    if (props.model.picker.value) {
      enterModalSession()
      if (!dialog.value?.open) dialog.value?.showModal()
    } else {
      if (dialog.value?.open) dialog.value.close()
      leaveModalSession(true)
    }
  },
  { flush: 'post' }
)

onBeforeUnmount(() => {
  leaveModalSession(false)
})

function handleDialogClick(event: MouseEvent) {
  if (event.target === dialog.value) {
    props.model.picker.value = false
  }
}

async function handleClear(event: Event) {
  const button = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  const host = button?.closest('.songs-area-root') as HTMLElement | null
  const wasFocused =
    typeof document !== 'undefined' && button !== null && document.activeElement === button
  props.model.clear()
  if (!wasFocused) return
  await nextTick()
  if (document.activeElement && document.activeElement !== document.body) return
  const target =
    host?.querySelector<HTMLElement>(
      '.songs-area-list-viewport [tabindex="0"], .songs-area-shell [tabindex="0"], button:not(:disabled), input:not(:disabled)'
    ) ?? host
  target?.focus?.({ preventScroll: true })
}

function formatTime(ms: number) {
  const d = new Date(ms),
    today = new Date(),
    yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  const time = d.toLocaleTimeString(locale.value, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  })
  if (d.toDateString() === today.toDateString()) return t('playlist.batchToday', { time })
  if (d.toDateString() === yesterday.toDateString()) return t('playlist.batchYesterday', { time })
  return (
    d.toLocaleDateString(locale.value, { year: 'numeric', month: 'short', day: 'numeric' }) +
    ' ' +
    time
  )
}
function count(id: string, total: number) {
  return t('playlist.batchCount', {
    remaining: props.ready ? (props.model.remaining.value.get(id) ?? 0) : '…',
    total
  })
}
</script>
<template>
  <div v-if="model.active.value" class="import-batch-toolbar">
    <span
      >{{ t('playlist.batchTime', { time: formatTime(model.active.value.startedAt) }) }} ·
      {{ count(model.active.value.id, model.active.value.imported) }}</span
    >
    <button type="button" class="button" @click="model.open">
      {{ t('playlist.switchBatch') }}
    </button>
    <button v-if="model.marked.value" type="button" class="button" @click="handleClear">
      {{ t('playlist.clearBatch') }}
    </button>
    <button v-else type="button" class="button" @click="model.showFull">
      {{ t('playlist.locateBatch') }}
    </button>
  </div>
  <dialog
    ref="dialog"
    class="import-batch-dialog"
    :aria-label="t('playlist.recentImports')"
    @cancel.prevent="model.picker.value = false"
    @click="handleDialogClick"
    @keydown.stop
  >
    <header>
      <h2>{{ t('playlist.recentImports') }}</h2>
      <button type="button" class="button" @click="model.picker.value = false">
        {{ t('common.close') }}
      </button>
    </header>
    <div v-if="model.error.value" class="import-batch-error" role="alert">
      {{ t('playlist.batchError') }}
      <button type="button" class="button" :disabled="model.busy.value" @click="model.refresh">
        {{ t('savedFilters.retry') }}
      </button>
    </div>
    <p v-if="model.busy.value" class="import-batch-status" role="status">
      {{ t('playlist.batchLoading') }}
    </p>
    <p v-else-if="!model.error.value && !model.batches.value.length" role="status">
      {{ t('playlist.noBatches') }}
    </p>
    <p v-if="!ready && model.batches.value.length" class="import-batch-status" role="status">
      {{ t('playlist.batchWaitingForTracks') }}
    </p>
    <div v-if="model.picker.value && model.batches.value.length" class="import-batch-list">
      <button
        v-for="batch in model.batches.value"
        :key="batch.id"
        type="button"
        :disabled="!ready"
        @click="model.choose(batch.id)"
      >
        <span>{{ formatTime(batch.startedAt) }}</span
        ><small>{{ count(batch.id, batch.imported) }}</small>
      </button>
    </div>
  </dialog>
</template>
<style scoped>
.import-batch-toolbar,
.import-batch-dialog header,
.import-batch-list button {
  display: flex;
  align-items: center;
  gap: 8px;
}
.import-batch-toolbar {
  flex-wrap: wrap;
  background: var(--bg-elev);
  color: var(--text);
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
  font-size: 12px;
}
.import-batch-toolbar span {
  margin-right: auto;
}
.import-batch-dialog {
  width: min(400px, 82vw);
  max-height: 70vh;
  box-sizing: border-box;
  padding: 0;
  border: 1px solid var(--border-strong, var(--border));
  border-radius: 6px;
  background: var(--bg);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  color: var(--text);
  overflow: hidden;
}
.import-batch-dialog[open] {
  display: flex;
  flex-direction: column;
}
.import-batch-dialog::backdrop {
  background: rgba(0, 0, 0, 0.45);
}
.import-batch-dialog header {
  flex: none;
  justify-content: space-between;
  padding: 10px 16px;
  background: var(--bg-chrome);
  border-bottom: 1px solid var(--border);
}
.import-batch-error,
.import-batch-status,
.import-batch-dialog > p[role='status'] {
  flex: none;
  margin: 0;
  padding: 12px 16px;
}
.import-batch-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 12px 12px;
}
h2 {
  font-size: 16px;
  margin: 0;
}
.import-batch-list button {
  background: transparent;
  color: var(--text);
  border: 0;
  border-bottom: 1px solid var(--border);
  padding: 12px 6px;
  width: 100%;
  justify-content: space-between;
  cursor: pointer;
  font: inherit;
}
.import-batch-list button:hover,
.import-batch-list button:focus-visible {
  background: var(--hover);
}
small {
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}
.import-batch-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  color: var(--danger-text);
}
.import-batch-status {
  color: var(--text-secondary);
  font-size: 12px;
}
.import-batch-list button:disabled {
  color: var(--text-weak);
  cursor: default;
  background: transparent;
}
.import-batch-toolbar .button:focus-visible,
.import-batch-dialog .button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
</style>
