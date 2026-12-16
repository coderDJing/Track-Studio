<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { audioConversionErrorLabel } from '@renderer/utils/audioConvertActions'
import type { AudioConversionIssue, AudioConversionSummary } from '@shared/audioConversion'
import type { OverlayScrollbars } from 'overlayscrollbars'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { t } from '@renderer/utils/translate'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'

const props = defineProps<{
  summary: AudioConversionSummary
  errors: AudioConversionIssue[]
}>()
const emits = defineEmits(['close'])
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const close = () => closeWithAnimation(() => emits('close'))

const shell = useTemplateRef<HTMLElement>('shell')
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, close)
useConfirmDialogPresence()
const makeResultsScrollableWithKeyboard = (instance: OverlayScrollbars) => {
  const { viewport } = instance.elements()
  const scrollable = instance.state().overflowAmount.y > 0
  viewport.tabIndex = scrollable ? 0 : -1
  if (scrollable) {
    viewport.setAttribute('role', 'region')
    viewport.setAttribute('aria-labelledby', titleId)
  } else {
    viewport.removeAttribute('role')
    viewport.removeAttribute('aria-labelledby')
  }
}

const formatDurationSec = (ms?: number) => {
  const s = (ms || 0) / 1000
  if (s >= 10) return String(Math.round(s))
  return String(Math.round(s * 10) / 10)
}
const getFileName = (filePath?: string) => {
  const raw = String(filePath || '')
  if (!raw) return ''
  const parts = raw.split(/[/\\\\]/)
  return parts[parts.length - 1] || raw
}

const expanded = ref(false)
const detailsId = `${titleId}-details`
const detailList = ref<HTMLElement | null>(null)
const toggleDetails = async () => {
  expanded.value = !expanded.value
  if (expanded.value) {
    await nextTick()
    detailList.value?.scrollIntoView({ block: 'nearest' })
  }
}
const failed = computed(() => props.summary.failed)
const warning = computed(() =>
  Boolean(
    failed.value ||
    props.summary.cancelled ||
    props.summary.libraryUpdateFailed ||
    props.summary.metadataUpdateFailed
  )
)
const headline = computed(() => {
  const result = props.summary
  const parts: string[] = []
  if (result.cancelled) parts.push(t('convert.userCancelled'))
  if (result.success > 0) parts.push(t('convert.resultConverted', { count: result.success }))
  if (failed.value > 0) parts.push(t('convert.resultFailed', { count: failed.value }))
  if (!parts.length && result.skipped) return t('convert.resultSkipped', { count: result.skipped })
  return parts.join(t('convert.resultSeparator')) || t('convert.completed')
})
const detailRows = computed(() => {
  const result = props.summary
  return [
    { label: t('convert.createdNew'), value: result.renamed },
    { label: t('convert.replaced'), value: result.overwritten },
    { label: t('convert.backupFiles'), value: result.backupCount },
    { label: t('import.newFingerprints'), value: result.fingerprintAddedCount },
    { label: t('convert.skippedSameFormat'), value: result.skipped },
    ...(result.cancelled
      ? [{ label: t('convert.userCancelled'), value: result.cancelledCount ?? 0 }]
      : [])
  ]
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      v-dialog-drag="'.dialog-title'"
      class="inner"
      ref="shell"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">{{ t('convert.title') }}</div>
      <OverlayScrollbarsComponent
        class="stats-body"
        @os-initialized="makeResultsScrollableWithKeyboard"
        @os-updated="makeResultsScrollableWithKeyboard"
        :options="{
          scrollbars: { autoHide: 'leave', autoHideDelay: 50, clickScroll: true },
          overflow: { x: 'hidden', y: 'scroll' }
        }"
      >
        <div :id="detailsId" class="stats">
          <div class="result">
            <span
              class="status-mark"
              :class="{
                warning,
                success: !warning && summary.success
              }"
              aria-hidden="true"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path v-if="warning" d="M12 6v7m0 4v.2" />
                <path v-else-if="summary.success" d="m5 12 4.5 4.5L19 7" />
                <path v-else d="M7 12h10" />
              </svg>
            </span>
            <div>
              <h2>{{ headline }}</h2>
              <span v-if="summary.durationMs != null" class="elapsed">{{
                t('convert.resultDuration', { seconds: formatDurationSec(summary.durationMs) })
              }}</span>
            </div>
          </div>
          <p v-if="summary.libraryUpdateFailed" class="result-warning">
            {{ t('convert.libraryUpdateFailed') }}
          </p>
          <p v-if="summary.metadataUpdateFailed" class="result-warning">
            {{ t('convert.metadataUpdateFailed') }}
          </p>
          <dl v-if="expanded && detailRows.length" ref="detailList" class="detail-list">
            <div v-for="row in detailRows" :key="row.label">
              <dt>{{ row.label }}</dt>
              <dd>{{ row.value }}</dd>
            </div>
          </dl>
          <ul
            v-if="errors?.length"
            class="error-list selectable"
            :aria-label="t('convert.errorDetails')"
          >
            <li v-for="(item, index) in errors" :key="index">
              <div v-if="expanded" class="error-file">{{ item.filePath }}</div>
              <bubbleBoxTrigger v-else class="error-file" :title="item.filePath">{{
                getFileName(item.filePath)
              }}</bubbleBoxTrigger>
              <div class="error-msg">{{ audioConversionErrorLabel(item.message) }}</div>
              <div v-if="item.retainedOutputPath" class="retained-output selectable">
                {{ t('convert.retainedOutput', { path: item.retainedOutputPath }) }}
              </div>
              <div v-if="expanded && item.stderr" class="error-stderr">{{ item.stderr }}</div>
            </li>
          </ul>
        </div>
      </OverlayScrollbarsComponent>
      <div class="dialog-footer">
        <button
          v-if="detailRows.length || errors?.length"
          class="details-toggle"
          type="button"
          :aria-expanded="expanded"
          :aria-controls="detailsId"
          @click="toggleDetails"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" /></svg>
          {{ t('convert.resultDetails') }}
        </button>
        <button class="button" type="button" @click="close">{{ t('common.close') }}</button>
      </div>
    </div>
  </div>
</template>
<style scoped lang="scss">
.inner {
  width: 465px;
  padding: 0;
  display: flex;
  flex-direction: column;
}
.stats-body {
  flex: 0 1 auto;
  min-height: 0;
}
.stats {
  padding: 18px;
  overflow-wrap: anywhere;
  color: var(--text);
}
.result {
  display: flex;
  align-items: center;
  gap: 12px;
}
.status-mark {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex: none;
  border-radius: 50%;
  color: var(--text-weak);
  background: color-mix(in srgb, currentColor 12%, transparent);
}
.status-mark svg {
  width: 19px;
  height: 19px;
}
.status-mark.success {
  color: var(--success-text);
}
.status-mark.warning {
  color: var(--warning-text);
}
h2 {
  margin: 0;
  font-size: 19px;
  font-weight: 600;
  line-height: 1.4;
}
.result-warning,
.retained-output {
  color: var(--warning-text);
  font-size: 12px;
}
.elapsed,
.error-msg,
.error-stderr {
  color: var(--text-weak);
  font-size: 12px;
}
.detail-list,
.error-list {
  margin: 14px 0 0;
  padding: 10px 0 0;
  border-top: 1px solid var(--border);
}
.detail-list div {
  display: flex;
  justify-content: space-between;
  padding: 2px 0;
  font-size: 12px;
}
dt {
  color: var(--text-weak);
}
dd {
  margin: 0;
  font-variant-numeric: tabular-nums;
}
.error-list {
  list-style: none;
}
.error-list li + li {
  margin-top: 8px;
}
.error-file {
  font-size: 13px;
  font-weight: 600;
}
.error-stderr {
  white-space: pre-wrap;
  margin-top: 4px;
}
.dialog-footer {
  align-items: center;
  padding: 10px 16px;
}
.details-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-inline-end: auto;
  padding: 3px 0;
  border: 0;
  background: transparent;
  color: var(--text-weak);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.details-toggle:hover {
  color: var(--text);
}
.details-toggle svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
}
.details-toggle[aria-expanded='true'] svg {
  transform: rotate(90deg);
}
.stats-body :deep([data-overlayscrollbars-viewport]:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.dialog-footer button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
