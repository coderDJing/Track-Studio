<script setup lang="ts">
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import ChoiceDialog from '@renderer/components/choiceDialog.vue'
import confirm from '@renderer/components/confirmDialog'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import PlaylistSearchClearButton from '@renderer/components/PlaylistSearchClearButton.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import emitter from '@renderer/utils/mitt'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { SEARCH_FOCUS_PRIORITY, useSearchFocusTarget } from '@renderer/composables/useSearchFocus'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import openResultDialog from './resultDialog'
import type {
  IBatchRenameExecutionRequestItem,
  IBatchRenameExecutionResult,
  IBatchRenamePreviewItem,
  IBatchRenamePreviewStatus
} from 'src/types/globals'

const props = defineProps<{
  title: string
  items: IBatchRenamePreviewItem[]
}>()

const emits = defineEmits(['close', 'background'])
const runtime = useRuntimeStore()
useConfirmDialogPresence()
const { dialogVisible, closing, closeWithAnimation } = useDialogTransition()

type PreviewFilter = 'all' | 'issues' | 'checked' | 'unchecked'

const previewFilter = ref<PreviewFilter>('all')
const previewSearch = ref('')
const previewSearchInputRef = useTemplateRef<HTMLInputElement>('previewSearchInputRef')
const shell = useTemplateRef<HTMLElement>('shell')
const footer = useTemplateRef<InstanceType<typeof DialogActionFooter>>('footer')
const selectionMap = ref<Record<string, boolean>>(
  Object.fromEntries(props.items.map((item) => [item.id, item.status === 'executable']))
)
const executing = ref(false)
const cancellingExecution = ref(false)
const executionTaskId = ref('')
const backgrounded = ref(false)
const cancelError = ref('')
const choosingCloseAction = ref(false)

const scrollbarOptions = {
  scrollbars: { autoHide: 'leave' as const, autoHideDelay: 50, clickScroll: true },
  overflow: { x: 'hidden', y: 'scroll' } as const
}

const blockedBySelection = computed(() => {
  const dependents = new Map<string, string[]>()
  const unavailable: string[] = []
  for (const item of props.items) {
    if (!selectionMap.value[item.id] || item.status !== 'executable') unavailable.push(item.id)
    if (item.requiresRenameId) {
      const ids = dependents.get(item.requiresRenameId) ?? []
      ids.push(item.id)
      dependents.set(item.requiresRenameId, ids)
    }
  }
  const blocked = new Set<string>()
  for (let i = 0; i < unavailable.length; i++) {
    for (const id of dependents.get(unavailable[i]) ?? []) {
      if (!selectionMap.value[id] || blocked.has(id)) continue
      blocked.add(id)
      unavailable.push(id)
    }
  }
  return blocked
})

const hasIssue = (item: IBatchRenamePreviewItem) =>
  blockedBySelection.value.has(item.id) ||
  (item.status !== 'executable' && item.status !== 'unchanged')
const renameCount = computed(
  () =>
    props.items.filter(
      (item) =>
        selectionMap.value[item.id] &&
        item.status === 'executable' &&
        !blockedBySelection.value.has(item.id)
    ).length
)
const blockingCount = computed(
  () => props.items.filter((item) => selectionMap.value[item.id] && hasIssue(item)).length
)

const matchingItems = computed(() => {
  const keyword = previewSearch.value.trim().toLocaleLowerCase()
  if (!keyword) return props.items
  return props.items.filter(
    (item) =>
      item.originalFileName.toLocaleLowerCase().includes(keyword) ||
      item.targetFileName.toLocaleLowerCase().includes(keyword)
  )
})
const sortedPreviewItems = computed(() => {
  const filtered = matchingItems.value.filter((item) => {
    if (previewFilter.value === 'issues') return hasIssue(item)
    if (previewFilter.value === 'checked') return selectionMap.value[item.id]
    if (previewFilter.value === 'unchecked') return !selectionMap.value[item.id]
    return true
  })
  return [...filtered].sort((left, right) => {
    const leftIssue = hasIssue(left) ? 0 : 1
    const rightIssue = hasIssue(right) ? 0 : 1
    if (leftIssue !== rightIssue) return leftIssue - rightIssue
    return left.order - right.order
  })
})

const pageSize = 50
const page = ref(1)
const pageCount = computed(() => Math.max(1, Math.ceil(sortedPreviewItems.value.length / pageSize)))
const pageStart = computed(() => (page.value - 1) * pageSize)
const pageItems = computed(() =>
  sortedPreviewItems.value.slice(pageStart.value, pageStart.value + pageSize)
)
const previewScroll =
  useTemplateRef<InstanceType<typeof OverlayScrollbarsComponent>>('previewScroll')
watch([previewSearch, previewFilter], () => {
  page.value = 1
})
watch(pageCount, (count) => {
  if (page.value > count) page.value = count
})
watch(
  [page, previewSearch, previewFilter],
  () => {
    const viewport = previewScroll.value?.osInstance()?.elements().viewport
    if (viewport) viewport.scrollTop = 0
  },
  { flush: 'post' }
)

async function turnPage(delta: number) {
  page.value = Math.max(1, Math.min(pageCount.value, page.value + delta))
  await nextTick()
  const next =
    shell.value?.querySelector<HTMLElement>('.preview-row input:enabled') ??
    shell.value?.querySelector<HTMLElement>('.pagination span')
  if (next) next.focus({ preventScroll: true })
  else footer.value?.focusCancel()
}

const canExecute = computed(
  () =>
    !closing.value &&
    !executing.value &&
    !runtime.isProgressing &&
    renameCount.value > 0 &&
    blockingCount.value === 0
)

const actionDisabledHint = computed(() => {
  if (executing.value) return t('batchRename.progressExecuting')
  if (runtime.isProgressing) return t('import.waitForTask')
  if (blockingCount.value > 0) {
    return blockedBySelection.value.size
      ? t('batchRename.renameDependencyHint')
      : t('batchRename.needUncheckInvalidSelection')
  }
  if (renameCount.value === 0) return t('batchRename.selectAtLeastOneValid')
  return ''
})

const bulkActionDisabledHint = computed(() => {
  if (executing.value) return t('batchRename.progressExecuting')
  if (!sortedPreviewItems.value.length) return t('batchRename.previewNoMatches')
  return ''
})

const showBulkScope = computed(
  () => pageCount.value > 1 || previewFilter.value !== 'all' || !!previewSearch.value.trim()
)
const clearPreviewSearch = () => {
  previewSearch.value = ''
  previewSearchInputRef.value?.focus({ preventScroll: true })
}

const filterTabs = computed(() => {
  const items = matchingItems.value
  const checked = items.filter((item) => selectionMap.value[item.id]).length
  return [
    { key: 'all', label: t('batchRename.filterAll'), count: items.length },
    {
      key: 'issues',
      label: t('batchRename.filterIssues'),
      count: items.filter(hasIssue).length
    },
    { key: 'checked', label: t('batchRename.filterChecked'), count: checked },
    { key: 'unchecked', label: t('batchRename.filterUnchecked'), count: items.length - checked }
  ] as const
})

const buildExecutionItemsPayload = (): IBatchRenameExecutionRequestItem[] =>
  props.items.map((item) => ({
    id: String(item.id || ''),
    order: Number(item.order || 0),
    songListUUID: item.songListUUID ? String(item.songListUUID) : undefined,
    filePath: String(item.filePath || ''),
    sourceRevision: item.sourceRevision ? { ...item.sourceRevision } : undefined,
    originalFileName: String(item.originalFileName || ''),
    targetBaseName: String(item.targetBaseName || ''),
    targetFileName: String(item.targetFileName || ''),
    status: item.status,
    selected: !!selectionMap.value[item.id],
    track: {
      order: Number(item.track?.order || 0),
      songListUUID: item.track?.songListUUID ? String(item.track.songListUUID) : undefined,
      songListPath: item.track?.songListPath ? String(item.track.songListPath) : undefined,
      filePath: String(item.track?.filePath || ''),
      fileName: String(item.track?.fileName || ''),
      title: item.track?.title ? String(item.track.title) : undefined,
      artist: item.track?.artist ? String(item.track.artist) : undefined,
      album: item.track?.album ? String(item.track.album) : undefined,
      genre: item.track?.genre ? String(item.track.genre) : undefined,
      label: item.track?.label ? String(item.track.label) : undefined,
      duration: item.track?.duration ? String(item.track.duration) : undefined,
      key: item.track?.key ? String(item.track.key) : undefined,
      bpm: typeof item.track?.bpm === 'number' ? item.track.bpm : undefined
    }
  }))

const resolvePreviewStatusLabel = (status: IBatchRenamePreviewStatus) => {
  switch (status) {
    case 'unchanged':
      return t('batchRename.status.unchanged')
    case 'invalid_chars':
      return t('batchRename.status.invalidChars')
    case 'too_long':
      return t('batchRename.status.tooLong')
    case 'metadata_unreadable':
      return t('batchRename.status.metadataUnreadable')
    case 'source_missing':
      return t('batchRename.status.sourceMissing')
    case 'source_changed':
      return t('batchRename.status.sourceChanged')
    case 'invalid_name':
      return t('batchRename.status.invalidName')
    default:
      return t('batchRename.status.executable')
  }
}

const handlePreviewSelection = async (itemId: string, checked: boolean) => {
  const active = document.activeElement
  const focused = active instanceof HTMLInputElement && active.type === 'checkbox'
  const index = pageStart.value + pageItems.value.findIndex((item) => item.id === itemId)
  selectionMap.value[itemId] = checked
  await nextTick()
  if (!focused || active.isConnected || document.activeElement !== document.body) return
  const remaining = shell.value?.querySelectorAll<HTMLInputElement>('.preview-row input')
  const next =
    remaining?.[Math.min(Math.max(0, index - pageStart.value), remaining.length - 1)] ??
    shell.value?.querySelector<HTMLButtonElement>('.filter-tab.active')
  next?.focus()
}

const applyBulkSelection = async (mode: 'all' | 'none' | 'valid' | 'invert') => {
  const next = { ...selectionMap.value }
  for (const item of sortedPreviewItems.value) {
    if (mode === 'all') next[item.id] = true
    else if (mode === 'none') next[item.id] = false
    else if (mode === 'valid') next[item.id] = item.status === 'executable'
    else next[item.id] = !next[item.id]
  }
  const active = document.activeElement
  selectionMap.value = next
  await nextTick()
  if (
    active instanceof HTMLButtonElement &&
    active.disabled &&
    document.activeElement === document.body
  )
    shell.value?.querySelector<HTMLButtonElement>('.filter-tab.active')?.focus()
}

const finalizeExecution = async (result: IBatchRenameExecutionResult) => {
  if (result.updates.length > 0) {
    try {
      emitter.emit('metadataBatchUpdated', { updates: result.updates })
    } catch {}
  }
  executionTaskId.value = ''
  runtime.isProgressing = false
  choosingCloseAction.value = false
  if (backgrounded.value) {
    await openResultDialog(result)
    emits('close')
    return
  }
  closeWithAnimation(() => {
    emits('close')
    void openResultDialog(result)
  })
}

const executeRename = async () => {
  if (closing.value) return
  if (!canExecute.value) {
    if (blockingCount.value > 0) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('batchRename.needUncheckInvalidSelection')],
        confirmShow: false
      })
    }
    return
  }
  cancelError.value = ''
  footer.value?.focusCancel()
  executing.value = true
  runtime.isProgressing = true
  executionTaskId.value = `playlist_batch_rename_${uuidV4()}`
  try {
    const result = (await window.electron.ipcRenderer.invoke('playlist:batchRename:execute', {
      taskId: executionTaskId.value,
      items: buildExecutionItemsPayload()
    })) as IBatchRenameExecutionResult
    await finalizeExecution(result)
  } catch (error) {
    executionTaskId.value = ''
    runtime.isProgressing = false
    choosingCloseAction.value = false
    await confirm({
      title: t('common.error'),
      content: [error instanceof Error ? error.message : t('common.unknownError')],
      confirmShow: false
    })
    if (backgrounded.value) emits('close')
    else executing.value = false
  }
}

const handleClose = () => {
  if (closing.value || !dialogVisible.value || cancellingExecution.value) return
  if (executing.value) choosingCloseAction.value = true
  else closeWithAnimation(() => emits('close'))
}

const handleEscapeAction = () => {
  if (
    typeof document !== 'undefined' &&
    document.activeElement === previewSearchInputRef.value &&
    previewSearch.value
  ) {
    previewSearch.value = ''
    return
  }
  handleClose()
}

const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, handleEscapeAction, {
  focusShell: false
})

watch(
  shell,
  (element) => {
    if (element) previewSearchInputRef.value?.focus({ preventScroll: true })
  },
  { flush: 'post' }
)

useSearchFocusTarget({
  getInput: () => previewSearchInputRef.value,
  scope: titleId,
  priority: SEARCH_FOCUS_PRIORITY.dialog
})

const selectCloseAction = async (action: string) => {
  if (!choosingCloseAction.value) return
  choosingCloseAction.value = false
  if (action === 'cancel') {
    await nextTick()
    footer.value?.focusCancel()
    return
  }
  if (action === 'enter') {
    backgrounded.value = true
    dialogVisible.value = false
    emits('background')
    return
  }
  if (action === 'reset') {
    cancelError.value = ''
    shell.value?.focus({ preventScroll: true })
    cancellingExecution.value = true
    const taskId = executionTaskId.value
    try {
      const accepted = await window.electron.ipcRenderer.invoke('playlist:batchRename:cancel', {
        taskId
      })
      if (accepted !== true && executionTaskId.value === taskId) {
        throw new Error(t('batchRename.cancelUnavailable'))
      }
      if (executionTaskId.value === taskId) {
        backgrounded.value = true
        dialogVisible.value = false
        emits('background')
      }
    } catch (error) {
      if (executionTaskId.value === taskId) {
        cancelError.value = error instanceof Error ? error.message : t('common.unknownError')
        await nextTick()
        footer.value?.focusCancel()
      }
    } finally {
      cancellingExecution.value = false
    }
  }
}
</script>

<template>
  <div
    v-if="!backgrounded"
    class="dialog unselectable"
    :inert="choosingCloseAction || closing"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      v-dialog-drag="'.dialog-title'"
      class="inner"
      ref="shell"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">{{ title }}</div>
      <div class="content">
        <div class="control-panel">
          <label class="control-row control-row-search">
            <span class="control-label">{{ t('batchRename.searchSectionTitle') }}</span>
            <div class="search-input-wrap">
              <input
                ref="previewSearchInputRef"
                v-model="previewSearch"
                class="search-input"
                :class="{ 'has-clear': !!previewSearch }"
                :placeholder="t('batchRename.searchPlaceholder')"
              />
              <PlaylistSearchClearButton v-if="previewSearch" @clear="clearPreviewSearch" />
            </div>
          </label>

          <div class="control-row">
            <div class="control-label">{{ t('batchRename.filterSectionTitle') }}</div>
            <div class="filter-segment">
              <button
                v-for="tab in filterTabs"
                :key="tab.key"
                type="button"
                class="filter-tab"
                :class="{ active: previewFilter === tab.key }"
                :aria-pressed="previewFilter === tab.key"
                @click="previewFilter = tab.key"
              >
                <span class="filter-label">{{ tab.label }}</span>
                <span class="filter-count">{{ tab.count }}</span>
              </button>
            </div>
          </div>
        </div>

        <div class="preview-table">
          <div class="table-toolbar">
            <span v-if="showBulkScope" class="bulk-scope">
              {{ t('batchRename.bulkScope', { count: sortedPreviewItems.length }) }}
            </span>
            <div class="action-list">
              <bubbleBoxTrigger tag="span" class="action-anchor" :title="bulkActionDisabledHint">
                <button
                  type="button"
                  class="action-button"
                  :disabled="executing || !sortedPreviewItems.length"
                  @click="applyBulkSelection('all')"
                >
                  {{ t('batchRename.selectAll') }}
                </button>
              </bubbleBoxTrigger>
              <bubbleBoxTrigger tag="span" class="action-anchor" :title="bulkActionDisabledHint">
                <button
                  type="button"
                  class="action-button"
                  :disabled="executing || !sortedPreviewItems.length"
                  @click="applyBulkSelection('none')"
                >
                  {{ t('batchRename.selectNone') }}
                </button>
              </bubbleBoxTrigger>
              <bubbleBoxTrigger tag="span" class="action-anchor" :title="bulkActionDisabledHint">
                <button
                  type="button"
                  class="action-button"
                  :disabled="executing || !sortedPreviewItems.length"
                  @click="applyBulkSelection('valid')"
                >
                  {{ t('batchRename.selectValidOnly') }}
                </button>
              </bubbleBoxTrigger>
              <bubbleBoxTrigger tag="span" class="action-anchor" :title="bulkActionDisabledHint">
                <button
                  type="button"
                  class="action-button"
                  :disabled="executing || !sortedPreviewItems.length"
                  @click="applyBulkSelection('invert')"
                >
                  {{ t('batchRename.selectInvert') }}
                </button>
              </bubbleBoxTrigger>
            </div>
          </div>
          <div class="preview-header">
            <div></div>
            <div>{{ t('batchRename.columnOriginal') }}</div>
            <div>{{ t('batchRename.columnTarget') }}</div>
            <div>{{ t('batchRename.columnStatus') }}</div>
          </div>
          <div v-if="sortedPreviewItems.length === 0" class="preview-empty">
            {{ t('batchRename.previewNoMatches') }}
          </div>
          <OverlayScrollbarsComponent
            v-else
            class="preview-scroll"
            ref="previewScroll"
            :options="scrollbarOptions"
            element="div"
            defer
          >
            <div class="preview-rows">
              <div v-for="item in pageItems" :key="item.id" class="preview-row">
                <div class="cell checkbox-cell">
                  <singleCheckbox
                    size="compact"
                    :disabled="executing"
                    :aria-label="item.originalFileName"
                    :model-value="!!selectionMap[item.id]"
                    @change="handlePreviewSelection(item.id, $event)"
                  />
                </div>
                <bubbleBoxTrigger
                  tag="div"
                  class="cell ellipsis"
                  :data-label="t('batchRename.columnOriginal')"
                  :title="item.filePath"
                >
                  {{ item.originalFileName }}
                </bubbleBoxTrigger>
                <bubbleBoxTrigger
                  tag="div"
                  class="cell ellipsis"
                  :data-label="t('batchRename.columnTarget')"
                  :title="item.targetFileName"
                >
                  {{ item.targetFileName || '—' }}
                </bubbleBoxTrigger>
                <div class="cell status-cell">
                  {{
                    blockedBySelection.has(item.id)
                      ? t('batchRename.status.targetExists')
                      : resolvePreviewStatusLabel(item.status)
                  }}
                </div>
              </div>
            </div>
          </OverlayScrollbarsComponent>
          <div v-if="pageCount > 1" class="pagination">
            <span tabindex="-1" aria-live="polite"
              >{{ pageStart + 1 }}–{{ pageStart + pageItems.length }} /
              {{ sortedPreviewItems.length }}</span
            >
            <button
              type="button"
              class="action-button"
              :disabled="page === 1"
              @click="turnPage(-1)"
            >
              {{ t('batchRename.previousPage') }}
            </button>
            <button
              type="button"
              class="action-button"
              :disabled="page === pageCount"
              @click="turnPage(1)"
            >
              {{ t('batchRename.nextPage') }}
            </button>
          </div>
        </div>

        <div v-if="blockingCount > 0" class="inline-hint danger-text">
          {{
            blockedBySelection.size
              ? t('batchRename.renameDependencyHint')
              : t('batchRename.needUncheckInvalidSelection')
          }}
        </div>
      </div>

      <p v-if="cancelError" class="cancel-error danger-text selectable" role="alert">
        {{ cancelError }}
      </p>
      <DialogActionFooter
        ref="footer"
        :action-label="
          executing
            ? t('batchRename.progressExecuting')
            : t('batchRename.renameTrackCount', { count: renameCount })
        "
        hide-shortcuts
        :cancel-label="t('common.close')"
        :cancel-disabled="cancellingExecution || closing"
        :action-disabled="!canExecute"
        :action-disabled-hint="actionDisabledHint"
        @confirm="executeRename"
        @cancel="handleClose"
      />
    </div>
  </div>
  <ChoiceDialog
    v-if="choosingCloseAction"
    :title="t('batchRename.executingCloseTitle')"
    :content="[t('batchRename.executingCloseDescription')]"
    :options="[
      { key: 'enter', label: t('batchRename.continueInBackground') },
      { key: 'reset', label: t('batchRename.cancelExecution'), destructive: true },
      { key: 'cancel', label: t('batchRename.backToDialog') }
    ]"
    :inner-height="220"
    :inner-width="520"
    @select="selectCloseAction"
  />
</template>

<style scoped lang="scss">
.inner {
  width: min(980px, calc(100vw - 40px));
  max-width: calc(100vw - 20px);
  height: min(700px, calc(100vh - 40px));
  max-height: calc(100vh - 20px);
  min-height: min(620px, var(--dialog-available-height));
  padding: 0;
  display: flex;
  flex-direction: column;
}

.content {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  overflow: hidden;
}

.control-panel {
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.inline-hint {
  font-size: 12px;
  color: var(--text-weak);
}

.cancel-error {
  margin: 0 16px;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.danger-text {
  color: var(--danger-text);
}

.control-row {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 12px;
  align-items: start;
}

.control-row-search {
  align-items: center;
}

.control-label {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-weak);
  line-height: 30px;
}

.search-input-wrap {
  position: relative;
  min-width: 0;
}

.search-input {
  height: 30px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
  background: var(--bg);
  border: 1px solid var(--border);
  color: var(--text);
  border-radius: 6px;
  padding: 0 10px;
  outline: none;
}

.search-input.has-clear {
  padding-right: 30px;
}

.search-input:focus {
  border-color: var(--accent);
}

.filter-segment {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.filter-tab {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text-weak);
  font-size: 12px;
  cursor: pointer;
}

.filter-tab.active {
  border-color: color-mix(in srgb, var(--accent) 40%, transparent);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  color: var(--text);
}

.filter-label {
  white-space: nowrap;
}

.filter-count {
  min-width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  font-size: 11px;
  line-height: 1;
  color: var(--text-weak);
}

.filter-tab.active .filter-count {
  color: var(--accent);
}

.action-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.action-anchor {
  display: inline-flex;
  align-items: center;
}

.action-button {
  min-height: 30px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-elev);
  color: var(--text);
  font-size: 12px;
}

.action-button:enabled {
  cursor: pointer;
}

.action-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.action-button:enabled:hover {
  border-color: var(--accent);
  background: var(--hover);
}

.filter-tab:focus-visible,
.action-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.preview-table {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  background: var(--bg);
}

.table-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  align-items: center;
  justify-content: flex-start;
  align-items: center;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-elev);
}

.bulk-scope {
  font-size: 12px;
  color: var(--text-weak);
}
.pagination {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 4px 12px;
  border-top: 1px solid var(--border);
  font-size: 12px;
  color: var(--text-weak);
  font-variant-numeric: tabular-nums;
}
.pagination span {
  margin-inline-end: auto;
}
.preview-header,
.preview-row {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) minmax(0, 1fr) 112px;
  gap: 10px;
  align-items: center;
}

.preview-header {
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  font-size: 12px;
  font-weight: 700;
  color: var(--text);
  background: var(--bg);
}

.preview-scroll {
  flex: 1;
  min-height: 0;
}

.preview-row {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
}

.cell {
  font-size: 12px;
  color: var(--text);
}

.ellipsis {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.checkbox-cell {
  display: flex;
  justify-content: center;
}

.status-cell {
  color: var(--text-weak);
}

.preview-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: var(--text-weak);
}

@media (max-width: 900px) {
  .control-row {
    grid-template-columns: 1fr;
    gap: 6px;
  }

  .control-label {
    line-height: 1.4;
  }

  .table-toolbar {
    flex-direction: column;
    align-items: stretch;
  }

  .preview-header,
  .preview-row {
    grid-template-columns: 44px minmax(0, 1fr) minmax(0, 1fr) 92px;
    gap: 8px;
  }
}
@media (max-width: 600px), (max-height: 480px) {
  .content {
    overflow-y: auto;
  }
  .preview-table {
    flex: 1 0 220px;
  }
  .preview-table:has(.pagination) {
    flex-basis: 320px;
  }
}
@media (max-width: 600px) {
  .preview-header {
    display: none;
  }
  .preview-row {
    grid-template-columns: 22px minmax(0, 1fr);
    align-items: start;
  }
  .checkbox-cell {
    grid-row: span 3;
  }
  .preview-row .ellipsis,
  .status-cell {
    grid-column: 2;
  }
  .preview-row .ellipsis {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .preview-row .ellipsis::before {
    content: attr(data-label);
    display: block;
    color: var(--text-weak);
    font-size: 11px;
  }
}
</style>
