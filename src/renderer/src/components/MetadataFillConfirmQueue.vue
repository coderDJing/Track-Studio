<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import type { IMetadataAutoFillItemResult, IMetadataAutoFillSummary } from 'src/types/globals'
import {
  clickMetadataFillRow,
  emptyMetadataFillSelection,
  moveMetadataFillSelection,
  selectAllMetadataFillRows,
  toggleMetadataFillActive,
  type MetadataFillSelection
} from '@shared/metadataFillSelection'
import { t } from '@renderer/utils/translate'
import MetadataFillDiffList from './MetadataFillDiffList.vue'
import bubbleBox from './bubbleBox.vue'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import singleCheckbox from './singleCheckbox.vue'
import {
  isCurrentRendererWindowsPathPlatform,
  normalizeFilePathForComparison
} from '@shared/filePathComparison'

const props = defineProps<{
  items: IMetadataAutoFillItemResult[]
  summary: IMetadataAutoFillSummary | null
}>()
const emit = defineEmits<{ back: [] }>()

const pending = computed(() =>
  props.items.filter((item) => item.status === 'confirm' && item.pendingUpdate)
)
const ids = computed(() => pending.value.map((item) => item.filePath))
const failedItems = computed(() =>
  props.items.filter((item) => item.status === 'error' && item.pendingUpdate)
)
const selection = ref<MetadataFillSelection>(emptyMetadataFillSelection())
const busy = ref(false)
const error = ref('')
const listRef = ref<HTMLElement | null>(null)
const retryButtonRef = ref<HTMLButtonElement | null>(null)
const backButtonRef = ref<HTMLButtonElement | null>(null)
const hoveredFile = ref<{ anchor: HTMLElement; path: string } | null>(null)

const selectedCount = computed(
  () => selection.value.selectedIds.filter((id) => ids.value.includes(id)).length
)
const allSelected = computed(() => ids.value.length > 0 && selectedCount.value === ids.value.length)
const someSelected = computed(() => selectedCount.value > 0 && !allSelected.value)

watch(
  ids,
  (next) => {
    const allowed = new Set(next)
    selection.value = {
      selectedIds: selection.value.selectedIds.filter((id) => allowed.has(id)),
      anchorId:
        selection.value.anchorId && allowed.has(selection.value.anchorId)
          ? selection.value.anchorId
          : null,
      activeId:
        selection.value.activeId && allowed.has(selection.value.activeId)
          ? selection.value.activeId
          : next[0] || null
    }
  },
  { immediate: true }
)

watch([ids, busy], () => {
  if (!ids.value.length && !busy.value && !error.value && !failedItems.value.length) {
    emit('back')
  }
})

defineExpose({
  isBusy: () => busy.value
})

onMounted(() => {
  listRef.value?.focus()
})

function isSelected(id: string) {
  return selection.value.selectedIds.includes(id)
}

function focusList() {
  listRef.value?.focus({ preventScroll: true })
}

async function restoreQueueFocus() {
  await nextTick()
  if (ids.value.length > 0) {
    focusList()
    return
  }
  if (failedItems.value.length > 0 && retryButtonRef.value) {
    retryButtonRef.value.focus({ preventScroll: true })
    return
  }
  backButtonRef.value?.focus({ preventScroll: true })
}

function onRowClick(event: MouseEvent, id: string) {
  if (busy.value) return
  if (typeof window !== 'undefined' && window.getSelection()?.toString().trim()) return
  selection.value = clickMetadataFillRow(ids.value, selection.value, id, {
    shift: event.shiftKey,
    toggle: event.metaKey || event.ctrlKey
  })
  focusList()
}

function onCheck(id: string) {
  if (busy.value) return
  selection.value = clickMetadataFillRow(ids.value, selection.value, id, {
    shift: false,
    toggle: true
  })
}

function toggleAll() {
  if (busy.value) return
  selection.value = allSelected.value
    ? { selectedIds: [], anchorId: selection.value.activeId, activeId: selection.value.activeId }
    : selectAllMetadataFillRows(ids.value, selection.value)
}

async function scrollActive() {
  await nextTick()
  listRef.value?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
}

async function onKeydown(event: KeyboardEvent) {
  if (busy.value || !ids.value.length || event.isComposing || event.keyCode === 229) return
  const target = event.target
  if (
    (target instanceof HTMLInputElement || target instanceof HTMLButtonElement) &&
    (event.key === ' ' || event.key === 'Enter')
  ) {
    return
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
    if (event.repeat) return
    event.preventDefault()
    selection.value = selectAllMetadataFillRows(ids.value, selection.value)
    return
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    selection.value = moveMetadataFillSelection(
      ids.value,
      selection.value,
      event.key === 'ArrowDown' ? 1 : -1,
      event.shiftKey
    )
    await scrollActive()
    return
  }
  if (event.key === ' ') {
    if (event.repeat) return
    event.preventDefault()
    selection.value = toggleMetadataFillActive(ids.value, selection.value)
  }
}

function selectedItems() {
  const chosen = new Set(selection.value.selectedIds)
  return pending.value.filter((item) => chosen.has(item.filePath))
}

function skipSelected() {
  const targets = selectedItems()
  if (!targets.length) {
    error.value = t('metadata.confirm.noSelection')
    return
  }
  const summary = props.summary
  if (!summary) return
  error.value = ''
  for (const item of targets) {
    item.status = 'skipped'
    item.messageCode = 'CONFIRM_SKIPPED'
    item.pendingUpdate = undefined
    summary.skipped++
  }
  selection.value = emptyMetadataFillSelection()
  void restoreQueueFocus()
}

type MetadataUpdateResponse = {
  success?: boolean
  songInfo?: IMetadataAutoFillItemResult['updatedSongInfo']
  renamedFrom?: string
  errorCode?: string
  errorDetail?: string
  message?: string
}

async function writeItems(targets: IMetadataAutoFillItemResult[], isRetry = false) {
  const summary = props.summary
  if (!summary || !targets.length) return
  focusList()
  busy.value = true
  error.value = ''
  let failed = 0
  try {
    for (const item of targets) {
      const payload = item.pendingUpdate
      if (!payload) continue
      const wasError = item.status === 'error'
      try {
        const response = (await window.electron.ipcRenderer.invoke(
          'audio:metadata:update',
          payload
        )) as MetadataUpdateResponse
        if (response?.success && response.songInfo) {
          if (wasError && summary.errors > 0) summary.errors--
          item.status = 'applied'
          item.updatedSongInfo = response.songInfo
          item.oldFilePath = response.renamedFrom
          item.messageCode = 'SUCCESS'
          item.messageDetail = ''
          item.pendingUpdate = undefined
          summary.applied++
          if (item.method === 'fingerprint') summary.fingerprintApplied++
          else summary.searchApplied++
        } else {
          failed++
          item.status = 'error'
          item.messageCode = 'UPDATE_FAILED'
          item.messageDetail =
            response?.errorCode === 'METADATA_FILE_CHANGED'
              ? t('metadata.review.stale')
              : response?.errorDetail || response?.message || ''
          if (!wasError) summary.errors++
        }
      } catch (reason) {
        failed++
        item.status = 'error'
        item.messageCode = 'UPDATE_FAILED'
        item.messageDetail = reason instanceof Error ? reason.message : String(reason)
        if (!wasError) summary.errors++
      }
    }
    if (!isRetry) selection.value = emptyMetadataFillSelection()
    if (failed) error.value = t('metadata.confirm.writeFailed', { count: failed })
  } finally {
    busy.value = false
    await restoreQueueFocus()
  }
}

async function acceptSelected() {
  const targets = selectedItems()
  if (!targets.length) {
    error.value = t('metadata.confirm.noSelection')
    return
  }
  await writeItems(targets, false)
}

async function retryFailed() {
  if (busy.value || !failedItems.value.length) return
  await writeItems([...failedItems.value], true)
}

function showFilePath(event: MouseEvent, item: IMetadataAutoFillItemResult) {
  const caseInsensitive = isCurrentRendererWindowsPathPlatform()
  if (
    event.currentTarget instanceof HTMLElement &&
    item.displayName &&
    normalizeFilePathForComparison(item.displayName, caseInsensitive) !==
      normalizeFilePathForComparison(item.filePath, caseInsensitive)
  ) {
    hoveredFile.value = { anchor: event.currentTarget, path: item.filePath }
  }
}

function sourceLabel(item: IMetadataAutoFillItemResult) {
  const source = item.confidence?.source
  if (source === 'acoustid' || source === 'musicbrainz' || source === 'discogs') {
    return t(`metadata.autoFillSourceBadge.${source}`)
  }
  return ''
}
</script>

<template>
  <div class="review-body" @keydown="onKeydown">
    <div class="queue-head">
      <div>
        <strong>{{ t('metadata.confirm.title') }}</strong>
        <div class="caption">{{ t('metadata.confirm.hint') }}</div>
        <div class="caption">{{ t('metadata.confirm.keys') }}</div>
      </div>
      <div class="queue-meta">
        <span>{{ t('metadata.confirm.selected', { count: selectedCount }) }}</span>
      </div>
    </div>
    <div
      ref="listRef"
      class="queue-scroll"
      tabindex="0"
      role="listbox"
      aria-multiselectable="true"
      :aria-label="t('metadata.confirm.title')"
    >
      <div v-if="pending.length" class="queue-toolbar">
        <singleCheckbox
          class="check"
          size="compact"
          :model-value="allSelected"
          :indeterminate="someSelected"
          :disabled="busy || !pending.length"
          @change="toggleAll"
        >
          {{ t('metadata.confirm.selectAll') }}
        </singleCheckbox>
      </div>
      <div
        v-for="item in pending"
        :key="item.filePath"
        class="row"
        role="option"
        :aria-selected="isSelected(item.filePath)"
        :data-active="selection.activeId === item.filePath"
        :class="{ 'is-active': selection.activeId === item.filePath }"
        @click="onRowClick($event, item.filePath)"
      >
        <div class="check" @click.stop>
          <singleCheckbox
            size="compact"
            :model-value="isSelected(item.filePath)"
            :disabled="busy"
            :aria-label="item.displayName || item.filePath"
            @change="onCheck(item.filePath)"
          />
        </div>
        <div class="identity">
          <div
            class="name selectable"
            @mouseenter="showFilePath($event, item)"
            @mouseleave="hoveredFile = null"
          >
            {{ item.displayName || item.filePath }}
          </div>
          <div class="tags">
            <span v-if="item.confidence" class="tag tag-pending">
              {{ t('metadata.autoFillConfidence', { percent: item.confidence.percent }) }}
            </span>
            <span v-if="sourceLabel(item)" class="tag tag-muted">{{ sourceLabel(item) }}</span>
          </div>
        </div>
        <div class="diff-box">
          <MetadataFillDiffList
            v-if="item.confidence?.diffs.length"
            :diffs="item.confidence.diffs"
          />
          <div v-else class="caption">{{ t('metadata.confirm.unchanged') }}</div>
        </div>
      </div>
      <div v-if="!pending.length && !failedItems.length" class="empty">
        {{ t('metadata.confirm.empty') }}
      </div>
      <div v-if="failedItems.length" class="failed-section">
        <div class="failed-section__title">
          {{ t('metadata.confirm.failedSectionTitle', { count: failedItems.length }) }}
        </div>
        <div v-for="item in failedItems" :key="`failed-${item.filePath}`" class="failed-row">
          <div class="name selectable">{{ item.displayName || item.filePath }}</div>
          <div class="failed-detail">
            {{ item.messageDetail || t('metadata.autoFillReason.UPDATE_FAILED') }}
          </div>
        </div>
      </div>
    </div>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <bubbleBox v-if="hoveredFile" :dom="hoveredFile.anchor" :title="hoveredFile.path" />
  </div>
  <div class="dialog-footer">
    <button
      ref="backButtonRef"
      class="button back"
      type="button"
      :disabled="busy"
      @click="emit('back')"
    >
      {{ t('metadata.confirm.back') }}
    </button>
    <button
      v-if="failedItems.length"
      ref="retryButtonRef"
      class="button"
      type="button"
      :disabled="busy"
      @click="retryFailed"
    >
      {{ t('metadata.confirm.retryFailed', { count: failedItems.length }) }}
    </button>
    <bubbleBoxTrigger
      tag="span"
      class="action-anchor"
      :title="!busy && !selectedCount ? t('metadata.confirm.noSelection') : ''"
    >
      <button class="button" type="button" :disabled="busy || !selectedCount" @click="skipSelected">
        {{ t('metadata.confirm.skip') }}
      </button>
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      tag="span"
      class="action-anchor"
      :title="!busy && !selectedCount ? t('metadata.confirm.noSelection') : ''"
    >
      <button
        class="button button--primary"
        type="button"
        :disabled="busy || !selectedCount"
        @click="acceptSelected"
      >
        {{ busy ? t('metadata.saving') : t('metadata.confirm.accept') }}
      </button>
    </bubbleBoxTrigger>
  </div>
</template>

<style scoped lang="scss">
.review-body {
  flex: 1;
  min-height: 0;
  padding: 16px 20px 8px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--text);
}
.queue-head,
.queue-toolbar,
.queue-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.queue-head {
  align-items: flex-start;
}
.caption,
.queue-meta {
  font-size: 12px;
  color: var(--text-secondary);
}
.caption + .caption {
  margin-top: 2px;
}
.queue-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar) transparent;
}
.queue-scroll:focus-visible,
.button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.queue-toolbar {
  justify-content: flex-start;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-elev);
  font-size: 12px;
}
.row {
  display: grid;
  grid-template-columns: auto minmax(160px, 0.8fr) minmax(240px, 1.2fr);
  gap: 12px;
  align-items: start;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  cursor: pointer;
}
.row:last-child {
  border-bottom: none;
}
.row.is-active {
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}
.check {
  display: inline-flex;
  align-items: center;
  color: var(--text-secondary);
}
.check :deep(.text) {
  color: inherit;
}
.name {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.tag {
  min-width: 64px;
  height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--border);
  font-size: 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}
.tag-pending {
  color: var(--warning-text);
}
.tag-muted {
  color: var(--text-secondary, #999);
}
.diff-box {
  min-width: 0;
  padding: 8px 10px;
  border-left: 1px solid var(--border);
  border-radius: 6px;
  background: color-mix(in srgb, var(--bg-elev) 88%, var(--bg));
}
.alert,
.empty {
  font-size: 13px;
  color: var(--text-secondary);
}
.alert {
  margin: 0;
  color: var(--warning-text);
}
.empty {
  padding: 28px 16px;
  text-align: center;
}
.back {
  margin-right: auto;
}
.action-anchor {
  display: inline-flex;
  align-items: center;
}
.failed-section {
  border-top: 1px solid var(--border);
  background: color-mix(in srgb, var(--danger-text) 6%, var(--bg));
}
.failed-section__title {
  padding: 8px 12px;
  font-size: 12px;
  font-weight: 600;
  color: var(--danger-text);
  border-bottom: 1px solid var(--border);
}
.failed-row {
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.failed-row:last-child {
  border-bottom: none;
}
.failed-detail {
  font-size: 12px;
  color: var(--danger-text);
  overflow-wrap: anywhere;
}

@media (max-width: 760px) {
  .row {
    grid-template-columns: auto minmax(0, 1fr);
  }
  .diff-box {
    grid-column: 1 / -1;
    border-left: none;
    border-top: 1px solid var(--border);
  }
}
</style>
