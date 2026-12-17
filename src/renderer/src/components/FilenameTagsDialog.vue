<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onBeforeUnmount, useTemplateRef } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import type { ISongInfo, ITrackMetadataUpdatePayload } from 'src/types/globals'
import { parseFilenameTags, type FilenameTag, type FilenameTagPreview } from '@shared/filenameTags'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import utils from '@renderer/utils/utils'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { t } from '@renderer/utils/translate'

const props = defineProps<{ filePaths: string[] }>()
const emit = defineEmits<{ close: [songs: ISongInfo[]] }>()
useConfirmDialogPresence()
const keys: FilenameTag[] = ['artist', 'title']
const scopeId = uuidV4()
const opener = typeof document !== 'undefined' ? document.activeElement : null

type Row = {
  path: string
  name: string
  preview: FilenameTagPreview | null
  values: Record<FilenameTag, string>
  checked: Record<FilenameTag, boolean>
  dirty: Record<FilenameTag, boolean>
  errorMessage: string
  manual: boolean
  state: 'loading' | 'ready' | 'unreadable' | 'changed' | 'failed' | 'done'
}
const rows = ref<Row[]>(
  props.filePaths.map((path) => ({
    path,
    name: path.split(/[\\/]/).pop() || path,
    preview: null,
    values: { artist: '', title: '' },
    checked: { artist: false, title: false },
    dirty: { artist: false, title: false },
    errorMessage: '',
    manual: false,
    state: 'loading'
  }))
)
const dialog = ref<HTMLDialogElement>()
const rowsContainer = useTemplateRef<HTMLElement>('rowsContainer')
const keepEditingButton = useTemplateRef<HTMLButtonElement>('keepEditingButton')
const updated: ISongInfo[] = []
const writing = ref(false)
const progress = ref(0)
const total = ref(0)
const isComposing = ref(false)
const confirmDiscardVisible = ref(false)
const lastRunSummary = ref<{ applied: number; failed: number; changed: number } | null>(null)
let disposed = false

const pending = computed(() => rows.value.filter((r) => r.state === 'loading').length)
const eligible = (r: Row) => r.state === 'ready' || r.state === 'failed'
const changed = (r: Row, k: FilenameTag) =>
  !!r.values[k].trim() && r.values[k].trim() !== (r.preview?.[k] ?? '').trim()
const chosen = (r: Row, k: FilenameTag) => r.checked[k] && changed(r, k)
const selected = computed(() =>
  rows.value.filter((r) => eligible(r) && keys.some((k) => chosen(r, k)))
)
const hasUnsavedManualEdits = computed(() =>
  rows.value.some(
    (r) => (eligible(r) || r.state === 'changed') && keys.some((k) => r.dirty[k] && changed(r, k))
  )
)

const liveFailedCount = computed(() => rows.value.filter((r) => r.state === 'failed').length)
const liveChangedCount = computed(() => rows.value.filter((r) => r.state === 'changed').length)

const statusMessage = computed(() => {
  if (writing.value) {
    return t('metadata.filenameWorking', { current: progress.value, total: total.value })
  }
  if (pending.value) {
    return t('metadata.filenameLoading', {
      current: rows.value.length - pending.value,
      total: rows.value.length
    })
  }
  if (lastRunSummary.value) {
    const { applied } = lastRunSummary.value
    const failed = liveFailedCount.value
    const changedCount = liveChangedCount.value
    if (failed > 0 && changedCount > 0) {
      return t('metadata.filenameSummary', { applied, failed, changed: changedCount })
    }
    if (failed > 0) {
      return t('metadata.filenameSummaryFailedOnly', { applied, failed })
    }
    if (changedCount > 0) {
      return t('metadata.filenameSummaryChangedOnly', { applied, changed: changedCount })
    }
  }
  return ''
})

const applyDisabledHint = computed(() => {
  if (writing.value) {
    return t('metadata.filenameWorking', { current: progress.value, total: total.value })
  }
  if (pending.value) {
    return t('metadata.filenameLoading', {
      current: rows.value.length - pending.value,
      total: rows.value.length
    })
  }
  if (!selected.value.length) return t('metadata.filenameApplyDisabledNoSelection')
  return ''
})

function checkboxDisabledHint(row: Row, key: FilenameTag): string {
  if (writing.value) return ''
  if (!eligible(row)) return t('metadata.filenameRowUnavailableHint')
  if (!changed(row, key)) return t('metadata.filenameNoChangeHint')
  return ''
}

function forceClose() {
  if (writing.value) return
  confirmDiscardVisible.value = false
  emit('close', updated)
}

function dismissDiscardPrompt() {
  confirmDiscardVisible.value = false
  void nextTick(() => dialog.value?.focus({ preventScroll: true }))
}

function requestClose() {
  if (writing.value) return
  if (confirmDiscardVisible.value) {
    dismissDiscardPrompt()
    return
  }
  if (hasUnsavedManualEdits.value) {
    confirmDiscardVisible.value = true
    void nextTick(() => keepEditingButton.value?.focus({ preventScroll: true }))
    return
  }
  emit('close', updated)
}

function handleDialogCancel() {
  if (isComposing.value) return
  requestClose()
}

function handleNativeClose() {
  if (disposed) return
  if (writing.value && dialog.value && !dialog.value.open) {
    try {
      dialog.value.showModal()
      return
    } catch {}
  }
  emit('close', updated)
}

function handleDialogKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key !== 'Escape') return
  event.preventDefault()
  if (event.repeat || event.isComposing || event.keyCode === 229 || isComposing.value) return
  handleDialogCancel()
}

async function read(row: Row, preserveManual = false) {
  row.state = 'loading'
  row.errorMessage = ''
  try {
    const preview: FilenameTagPreview | null = await window.electron.ipcRenderer.invoke(
      'audio:metadata:filename-preview',
      row.path
    )
    if (!preview) throw Error('unreadable')
    row.preview = preview
    row.name = preview.fileName
    const guess = parseFilenameTags(row.name)
    row.manual = !guess
    for (const k of keys) {
      if (preserveManual && row.dirty[k]) {
        row.checked[k] = changed(row, k)
        continue
      }
      const existing = preview[k].trim()
      row.values[k] = existing || guess?.[k] || ''
      row.checked[k] = !existing && !!guess
      row.dirty[k] = false
    }
    row.state = 'ready'
    if (lastRunSummary.value && liveFailedCount.value === 0 && liveChangedCount.value === 0) {
      lastRunSummary.value = null
    }
  } catch {
    row.state = 'unreadable'
    row.errorMessage = t('metadata.loadFailed')
  }
}

async function reloadRow(row: Row, index: number) {
  await read(row, true)
  if (disposed) return
  await nextTick()
  const rowEl = rowsContainer.value?.querySelectorAll<HTMLTableRowElement>('tbody tr')[index]
  const focusTarget =
    rowEl?.querySelector<HTMLElement>('input:not(:disabled), button:not(:disabled)') ?? dialog.value
  focusTarget?.focus({ preventScroll: true })
}

onMounted(async () => {
  utils.setHotkeysScpoe(scopeId)
  dialog.value?.showModal()
  for (const row of rows.value) {
    if (disposed) break
    await read(row)
  }
})

onBeforeUnmount(() => {
  disposed = true
  utils.delHotkeysScope(scopeId)
  if (typeof HTMLElement !== 'undefined' && opener instanceof HTMLElement && opener.isConnected) {
    opener.focus({ preventScroll: true })
  }
})

function edit(row: Row, key: FilenameTag, event: Event) {
  row.values[key] = (event.target as HTMLInputElement).value
  row.dirty[key] = true
  row.checked[key] = changed(row, key)
  confirmDiscardVisible.value = false
}

function formatWriteError(result: {
  errorCode?: string
  errorDetail?: string
  message?: string
}): string {
  if (result.errorCode === 'METADATA_FILE_CHANGED') return t('metadata.filenameChanged')
  if (result.errorCode === 'METADATA_WRITE_BUSY') return t('metadata.writeInProgress')
  if (result.errorCode === 'FFMPEG_METADATA_FAILED') {
    const reason = result.errorDetail?.trim()
    return reason ? t('metadata.ffmpegFailedWithReason', { reason }) : t('metadata.ffmpegFailed')
  }
  return result.errorDetail?.trim() || result.message?.trim() || t('metadata.filenameFailed')
}

async function save() {
  if (writing.value || pending.value || !selected.value.length) return
  confirmDiscardVisible.value = false
  lastRunSummary.value = null
  const queue = [...selected.value]
  total.value = queue.length
  progress.value = 0
  dialog.value?.focus({ preventScroll: true })
  writing.value = true
  let appliedCount = 0
  let failedCount = 0
  let changedCount = 0
  let firstProblemIndex = -1
  try {
    for (const row of queue) {
      if (disposed) break
      progress.value++
      if (!row.preview) continue
      row.errorMessage = ''
      const patch: ITrackMetadataUpdatePayload = {
        filePath: row.path,
        patchRevision: { ...row.preview.revision }
      }
      for (const k of keys) if (chosen(row, k)) patch[k] = row.values[k].trim()
      try {
        const result = (await window.electron.ipcRenderer.invoke(
          'audio:metadata:update',
          patch
        )) as {
          success?: boolean
          songInfo?: ISongInfo
          errorCode?: string
          errorDetail?: string
          message?: string
        }
        if (!result?.success || !result.songInfo) {
          const isChanged = result?.errorCode === 'METADATA_FILE_CHANGED'
          row.state = isChanged ? 'changed' : 'failed'
          row.errorMessage = formatWriteError(result || {})
          if (isChanged) changedCount++
          else failedCount++
          if (firstProblemIndex < 0) firstProblemIndex = rows.value.indexOf(row)
          continue
        }
        updated.push(result.songInfo)
        row.dirty.artist = false
        row.dirty.title = false
        row.state = 'done'
        appliedCount++
      } catch (error) {
        row.state = 'failed'
        row.errorMessage =
          error instanceof Error && error.message.trim()
            ? error.message.trim()
            : t('metadata.filenameFailed')
        failedCount++
        if (firstProblemIndex < 0) firstProblemIndex = rows.value.indexOf(row)
      }
    }
  } finally {
    writing.value = false
  }
  if (disposed) return
  if (failedCount === 0 && changedCount === 0) {
    forceClose()
    return
  }
  lastRunSummary.value = { applied: appliedCount, failed: failedCount, changed: changedCount }
  if (firstProblemIndex >= 0) {
    await nextTick()
    const rowEl =
      rowsContainer.value?.querySelectorAll<HTMLTableRowElement>('tbody tr')[firstProblemIndex]
    rowEl?.scrollIntoView({ block: 'nearest' })
    const focusTarget =
      rowEl?.querySelector<HTMLElement>('input:not(:disabled), button:not(:disabled)') ??
      dialog.value
    focusTarget?.focus({ preventScroll: true })
  } else if (typeof document !== 'undefined' && document.activeElement === document.body) {
    dialog.value?.focus({ preventScroll: true })
  }
}

const fieldLabel = (k: FilenameTag) =>
  t(k === 'artist' ? 'metadata.filenameArtist' : 'metadata.filenameTitle')
</script>
<template>
  <dialog
    ref="dialog"
    tabindex="-1"
    :aria-label="t('metadata.filenameDialog')"
    @cancel.prevent="handleDialogCancel"
    @close="handleNativeClose"
    @compositionstart="isComposing = true"
    @compositionend="isComposing = false"
    @keydown="handleDialogKeydown"
    @keyup.stop
  >
    <header>
      <h2>{{ t('metadata.filenameDialog') }}</h2>
      <p>{{ t('metadata.filenameHint') }}</p>
    </header>
    <div ref="rowsContainer" class="rows">
      <table>
        <thead>
          <tr>
            <th>{{ t('metadata.filenameSource') }}</th>
            <th v-for="key in keys" :key="key">{{ fieldLabel(key) }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(row, rowIndex) in rows"
            :key="row.path"
            :class="{
              'row-problem':
                row.state === 'changed' || row.state === 'failed' || row.state === 'unreadable'
            }"
          >
            <td>
              {{ row.name
              }}<small v-if="row.state === 'done'">{{ t('metadata.filenameDone') }}</small>
              <small
                v-else-if="
                  row.state === 'changed' || row.state === 'unreadable' || row.state === 'failed'
                "
                class="error"
                >{{
                  row.errorMessage ||
                  t(
                    row.state === 'changed'
                      ? 'metadata.filenameChanged'
                      : row.state === 'failed'
                        ? 'metadata.filenameFailed'
                        : 'metadata.loadFailed'
                  )
                }}</small
              >
              <small v-else-if="row.manual">{{ t('metadata.filenameManual') }}</small>
              <button
                v-if="row.state === 'changed' || row.state === 'unreadable'"
                type="button"
                class="button"
                :disabled="writing"
                @click="reloadRow(row, rowIndex)"
              >
                {{ t('metadata.filenameReadAgain') }}
              </button>
            </td>
            <td v-for="key in keys" :key="key">
              <div v-if="row.preview" class="field">
                <bubbleBoxTrigger
                  tag="span"
                  class="checkbox-anchor"
                  :title="checkboxDisabledHint(row, key)"
                >
                  <singleCheckbox
                    v-model="row.checked[key]"
                    size="compact"
                    :disabled="writing || !eligible(row) || !changed(row, key)"
                    :aria-label="
                      t('metadata.filenameCheck', { field: fieldLabel(key), name: row.name })
                    "
                  />
                </bubbleBoxTrigger>
                <input
                  type="text"
                  :value="row.values[key]"
                  :disabled="writing || !eligible(row)"
                  :aria-label="fieldLabel(key) + ' · ' + row.name"
                  @input="edit(row, key, $event)"
                />
              </div>
              <small v-if="row.preview?.[key]">{{
                t('metadata.filenameExisting', { value: row.preview[key] })
              }}</small>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="confirmDiscardVisible" class="discard-banner" role="alert">
      <span>{{ t('metadata.filenameDiscardPrompt') }}</span>
      <div class="discard-actions">
        <button ref="keepEditingButton" type="button" class="button" @click="dismissDiscardPrompt">
          {{ t('metadata.keepEditing') }}
        </button>
        <button type="button" class="button button--danger" @click="forceClose">
          {{ t('metadata.discardChangesConfirm') }}
        </button>
      </div>
    </div>
    <footer>
      <span
        role="status"
        :class="{
          'status-warning': !!lastRunSummary && (liveFailedCount > 0 || liveChangedCount > 0)
        }"
        >{{ statusMessage }}</span
      >
      <button type="button" class="button" :disabled="writing" @click="requestClose">
        {{ t(updated.length ? 'common.close' : 'common.cancel') }}
      </button>
      <bubbleBoxTrigger
        tag="span"
        class="action-anchor"
        :title="!!pending || writing || !selected.length ? applyDisabledHint : ''"
      >
        <button
          type="button"
          class="button apply"
          :disabled="!!pending || writing || !selected.length"
          @click="save"
        >
          {{ t('metadata.filenameApply', { count: writing ? total : selected.length }) }}
        </button>
      </bubbleBoxTrigger>
    </footer>
  </dialog>
</template>
<style scoped>
dialog {
  box-sizing: border-box;
  width: min(860px, 94vw);
  max-height: 80vh;
  padding: 0;
  border: 1px solid var(--border-strong, var(--border));
  border-radius: 6px;
  background: var(--bg);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  color: var(--text);
  font: inherit;
}
dialog[open] {
  display: flex;
  flex-direction: column;
}
dialog::backdrop {
  background: rgba(0, 0, 0, 0.45);
}
header,
footer {
  padding: 12px 16px;
  flex: none;
  background: var(--bg-chrome);
}
header {
  border-bottom: 1px solid var(--border);
}
h2 {
  margin: 0;
  font-size: 16px;
}
p {
  margin: 5px 0 0;
  color: var(--text-secondary);
}
.rows {
  overflow: auto;
  min-height: 0;
}
table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
}
th,
td {
  width: 30%;
  text-align: left;
  padding: 8px;
  overflow-wrap: anywhere;
  border-bottom: 1px solid var(--border);
}
th:first-child,
td:first-child {
  width: 40%;
  padding-left: 16px;
}
th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--bg-elev);
  color: var(--text-secondary);
  font-size: 12px;
}
.row-problem td {
  background: color-mix(in srgb, var(--danger-text) 6%, transparent);
}
.field,
footer {
  display: flex;
  align-items: center;
  gap: 6px;
}
.checkbox-anchor,
.action-anchor {
  display: inline-flex;
  align-items: center;
}
input[type='text'] {
  box-sizing: border-box;
  min-width: 0;
  width: 100%;
  border: 1px solid var(--vscode-input-border, var(--border));
  border-radius: 4px;
  padding: 5px 8px;
  background: var(--vscode-input-bg, var(--bg-elev));
  color: var(--text);
  font: inherit;
}
input:focus-visible,
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
small {
  display: block;
  color: var(--text-secondary);
  margin-top: 3px;
}
.error,
.status-warning {
  color: var(--danger-text);
}
.discard-banner {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px;
  border-top: 1px solid var(--border);
  background: color-mix(in srgb, var(--danger-text) 10%, var(--bg-elev));
  color: var(--text);
  font-size: 13px;
}
.discard-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.button--danger {
  color: var(--danger-text);
  background: color-mix(in srgb, var(--danger-text) 14%, var(--bg-elev));
}
.button--danger:hover {
  color: var(--danger-text);
  background: color-mix(in srgb, var(--danger-text) 24%, var(--bg-elev));
}
footer {
  justify-content: flex-end;
  border-top: 1px solid var(--border);
}
footer > span {
  margin-right: auto;
  color: var(--text-secondary);
}
footer > span.status-warning {
  color: var(--danger-text);
}
.apply:enabled {
  border-color: var(--accent);
}
</style>
