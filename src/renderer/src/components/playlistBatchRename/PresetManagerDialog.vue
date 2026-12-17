<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import PlaylistScanNotice from './PlaylistScanNotice.vue'
import DialogActionFooter from '../DialogActionFooter.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'

useConfirmDialogPresence()
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import type { BatchRenameSongListTarget } from './index'
import { usePlaylistBatchRenameDialog } from './usePlaylistBatchRenameDialog'
import { createTextSegment, normalizeTemplateSegments } from './storage'
import { v4 as uuidV4 } from 'uuid'
import type {
  IBatchRenameTemplateSegment,
  IBatchRenameTemplateToken,
  IBatchRenameTrackInput
} from 'src/types/globals'

const props = defineProps<{
  title: string
  songLists: BatchRenameSongListTarget[]
  tracks?: IBatchRenameTrackInput[]
  selectedPresetId?: string
  initialScannedTracks?: IBatchRenameTrackInput[]
  initialFailedPlaylists?: BatchRenameSongListTarget[]
}>()

const emits = defineEmits<{
  (event: 'close', presetId?: string | null): void
}>()

const { dialogVisible, closeWithAnimation } = useDialogTransition()
const shell = useTemplateRef<HTMLElement>('shell')
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(
  shell,
  () => void handleCancel()
)
const {
  TOKEN_ORDER,
  canLeavePreset,
  beginRenamePreset,
  isBuiltinPresetSelected,
  removeOrResetPreset,
  draftChanged,
  handleCreatePreset,
  handleSavePreset,
  isTemplateBlank,
  presets,
  replaceTemplateSegments,
  sampleFailed,
  requestSamplePreview,
  resolvePreviewStatusLabel,
  sampleItems,
  sampleLoading,
  subDialogOpen,
  failedPlaylists,
  scannedTrackCount,
  scanTracks,
  stopPreviewWork,
  scanning,
  scrollbarOptions,
  selectedPreset,
  selectedPresetId,
  switchPreset,
  templateSegments,
  templateError,
  tokenLabelMap
} = usePlaylistBatchRenameDialog({
  songLists: props.songLists,
  tracks: props.tracks || [],
  selectedPresetId: props.selectedPresetId,
  initialScannedTracks: props.initialScannedTracks,
  initialFailedPlaylists: props.initialFailedPlaylists
})

const presetOptions = computed(() =>
  presets.value.map((preset) => ({
    label: preset.name,
    value: preset.id
  }))
)

const editorRef = ref<HTMLDivElement | null>(null)
let lastSelectionRange: Range | null = null
let suppressEditorSync = false

const buildTokenElement = (segment: Extract<IBatchRenameTemplateSegment, { type: 'token' }>) => {
  const span = document.createElement('span')
  span.className = 'segment-token'
  span.contentEditable = 'false'
  span.dataset.segmentId = segment.id
  span.dataset.token = segment.token
  const label = document.createElement('span')
  label.textContent = tokenLabelMap[segment.token]
  const close = document.createElement('button')
  close.type = 'button'
  close.setAttribute('aria-label', t('batchRename.removeToken', { token: label.textContent }))
  close.className = 'token-close'
  close.textContent = '×'
  span.append(label, close)
  return span
}

const renderEditorFromSegments = () => {
  const editor = editorRef.value
  if (!editor || suppressEditorSync) return
  const fragment = document.createDocumentFragment()
  for (const segment of templateSegments.value) {
    if (segment.type === 'text') {
      fragment.append(document.createTextNode(segment.value))
    } else {
      fragment.append(buildTokenElement(segment))
    }
  }
  editor.innerHTML = ''
  editor.append(fragment)
}

const parseSegmentsFromEditor = (
  editor: Node | null = editorRef.value
): IBatchRenameTemplateSegment[] => {
  if (!editor) return normalizeTemplateSegments([createTextSegment('')])
  const rawSegments: IBatchRenameTemplateSegment[] = []
  const pushText = (value: string) => {
    if (!value) return
    const last = rawSegments[rawSegments.length - 1]
    if (last?.type === 'text') {
      last.value += value
    } else {
      rawSegments.push({
        id: uuidV4(),
        type: 'text',
        value
      })
    }
  }
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      pushText(node.textContent || '')
      return
    }
    const token =
      node instanceof HTMLElement && TOKEN_ORDER.find((key) => key === node.dataset.token)
    if (node instanceof HTMLElement && token) {
      rawSegments.push({
        id: node.dataset.segmentId || uuidV4(),
        type: 'token',
        token
      })
      return
    }
    node.childNodes.forEach((child) => walk(child))
  }
  editor.childNodes.forEach((node) => walk(node))
  return normalizeTemplateSegments(rawSegments)
}

const syncSegmentsFromEditor = () => {
  suppressEditorSync = true
  replaceTemplateSegments(parseSegmentsFromEditor())
  nextTick(() => {
    suppressEditorSync = false
  })
}

const saveSelection = () => {
  const editor = editorRef.value
  const selection = window.getSelection()
  if (!editor || !selection || selection.rangeCount === 0) return
  const range = selection.getRangeAt(0)
  if (!editor.contains(range.commonAncestorContainer)) return
  lastSelectionRange = range.cloneRange()
}

const handleEditorInput = () => {
  syncSegmentsFromEditor()
  saveSelection()
}

const removeToken = (node: HTMLElement) => {
  const editor = editorRef.value
  const selection = window.getSelection()
  if (!editor?.contains(node) || !selection) return
  editor.focus({ preventScroll: true })
  const range = document.createRange()
  range.selectNode(node)
  selection.removeAllRanges()
  selection.addRange(range)
  document.execCommand('delete')
}

const templateClipboardType = 'application/x-frkb-rename-template'

function copyTemplate(event: ClipboardEvent) {
  const selection = window.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed || !event.clipboardData) return
  const range = selection.getRangeAt(0)
  if (!editorRef.value?.contains(range.commonAncestorContainer)) return
  const segments = parseSegmentsFromEditor(range.cloneContents())
  event.preventDefault()
  event.clipboardData.setData(
    'text/plain',
    segments.map((s) => (s.type === 'text' ? s.value : tokenLabelMap[s.token])).join('')
  )
  event.clipboardData.setData(templateClipboardType, JSON.stringify(segments))
  if (event.type === 'cut') document.execCommand('delete')
}

function pasteTemplate(event: ClipboardEvent) {
  event.preventDefault()
  const data = event.clipboardData
  if (!data) return
  const encoded = data.getData(templateClipboardType)
  const singleLine = (text: string) => text.replace(/[\r\n\u2028\u2029]+/g, ' ')
  if (encoded) {
    let segments: unknown
    try {
      segments = JSON.parse(encoded)
    } catch {
      /* Other applications can supply clipboard data. */
    }
    if (Array.isArray(segments)) {
      const container = document.createElement('div')
      for (const segment of segments) {
        if (segment?.type === 'text' && typeof segment.value === 'string') {
          container.append(singleLine(segment.value))
        } else {
          const token = TOKEN_ORDER.find(
            (key) => segment?.type === 'token' && segment.token === key
          )
          if (!token) break
          container.append(buildTokenElement({ type: 'token', id: uuidV4(), token }))
        }
      }
      if (
        container.querySelector('.segment-token') &&
        container.childNodes.length === segments.length
      ) {
        // Insert through Chromium's editing command so paste remains undoable.
        document.execCommand('insertHTML', false, container.innerHTML)
        return
      }
    }
  }
  const text = singleLine(data.getData('text/plain'))
  if (text) document.execCommand('insertText', false, text)
}

function handleEditorClick(event: MouseEvent) {
  const token =
    event.target instanceof Element &&
    event.target.closest('.token-close')?.closest<HTMLElement>('.segment-token')
  if (token) removeToken(token)
  else saveSelection()
}

function handleBeforeInput(event: InputEvent) {
  if (!event.isComposing && ['insertParagraph', 'insertLineBreak'].includes(event.inputType))
    event.preventDefault()
}

const handleEditorKeydown = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key !== 'Backspace' && event.key !== 'Delete') return
  const editor = editorRef.value
  const selection = window.getSelection()
  if (!editor || !selection || selection.rangeCount === 0) return
  const range = selection.getRangeAt(0)
  if (!range.collapsed || !editor.contains(range.startContainer)) return

  const getAdjacentToken = (direction: 'backward' | 'forward'): HTMLElement | null => {
    const container = range.startContainer
    const offset = range.startOffset
    if (container.nodeType === Node.TEXT_NODE) {
      const text = container.textContent || ''
      if (direction === 'backward' && offset > 0) return null
      if (direction === 'forward' && offset < text.length) return null
      const sibling = direction === 'backward' ? container.previousSibling : container.nextSibling
      return sibling instanceof HTMLElement && sibling.dataset.token ? sibling : null
    }
    if (container instanceof HTMLElement) {
      const siblingIndex = direction === 'backward' ? offset - 1 : offset
      const sibling = container.childNodes[siblingIndex] || null
      return sibling instanceof HTMLElement && sibling.dataset.token ? sibling : null
    }
    return null
  }

  const tokenNode = getAdjacentToken(event.key === 'Backspace' ? 'backward' : 'forward')
  if (!tokenNode) return
  event.preventDefault()
  removeToken(tokenNode)
}

const handleTokenInsert = (token: IBatchRenameTemplateToken) => {
  const editor = editorRef.value
  if (!editor) return
  const selection = window.getSelection()
  if (!selection) return
  let range = lastSelectionRange
  if (!range || !editor.contains(range.commonAncestorContainer)) {
    range = document.createRange()
    range.selectNodeContents(editor)
    range.collapse(false)
  }
  editor.focus({ preventScroll: true })
  selection.removeAllRanges()
  selection.addRange(range)
  const node = buildTokenElement({ type: 'token', id: uuidV4(), token })
  document.execCommand('insertHTML', false, node.outerHTML)
}

const closing = ref(false)
function closeManager(presetId: string | null) {
  stopPreviewWork()
  closing.value = true
  closeWithAnimation(() => emits('close', presetId))
}

const deciding = ref(false)
const dialogBusy = computed(() => closing.value || deciding.value || subDialogOpen.value)
watch(
  dialogBusy,
  async (busy, wasBusy) => {
    if (wasBusy && !busy && !closing.value) {
      await nextTick()
      if (document.activeElement === document.body) {
        shell.value?.focus({ preventScroll: true })
      }
    }
  },
  { flush: 'post' }
)
const handleCancel = async () => {
  if (dialogBusy.value) return
  deciding.value = true
  try {
    if (await canLeavePreset()) closeManager(null)
  } finally {
    deciding.value = false
  }
}

const handleConfirm = async () => {
  if (dialogBusy.value) return
  deciding.value = true
  try {
    if (templateError.value) {
      await confirm({
        title: t('dialog.hint'),
        content: [templateError.value],
        confirmShow: false
      })
      return
    }
    if (draftChanged.value) {
      const saved = await handleSavePreset()
      if (!saved) return
    }
    closeManager(selectedPresetId.value)
  } finally {
    deciding.value = false
  }
}

watch(
  () =>
    templateSegments.value.map((segment) =>
      segment.type === 'text'
        ? `${segment.id}:text:${segment.value}`
        : `${segment.id}:token:${segment.token}`
    ),
  () => {
    renderEditorFromSegments()
  },
  { immediate: true, flush: 'sync' }
)

watch(
  scanning,
  async (isScanning, wasScanning) => {
    if (wasScanning && !isScanning && !dialogBusy.value) {
      await nextTick()
      if (typeof document !== 'undefined' && document.activeElement === document.body) {
        shell.value?.focus({ preventScroll: true })
      }
    }
  },
  { flush: 'post' }
)

watch(
  () => [scanning.value, !!editorRef.value],
  ([isScanning, hasEditor]) => {
    if (!isScanning && hasEditor) {
      nextTick(() => {
        renderEditorFromSegments()
      })
    }
  },
  { immediate: true, flush: 'post' }
)

onMounted(() => {
  document.addEventListener('selectionchange', saveSelection)
})

onUnmounted(() => {
  document.removeEventListener('selectionchange', saveSelection)
})
</script>

<template>
  <div
    class="dialog unselectable"
    :inert="dialogBusy"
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
      <div :id="titleId" class="dialog-title dialog-header">
        {{ t('batchRename.managePresets') }}
      </div>
      <div class="content">
        <div v-if="scanning" class="scan-panel">
          <div class="scan-title">{{ t('batchRename.scanningTitle') }}</div>
        </div>

        <OverlayScrollbarsComponent
          v-else
          class="body-scroll"
          :options="scrollbarOptions"
          element="div"
          defer
        >
          <div class="body">
            <PlaylistScanNotice
              v-if="failedPlaylists.length"
              :failed="failedPlaylists"
              :track-count="scannedTrackCount"
              :disabled="dialogBusy"
              @retry="scanTracks"
            />
            <div class="toolbar">
              <BaseSelect
                :model-value="selectedPresetId"
                :options="presetOptions"
                width="min(240px, 100%)"
                :disabled="dialogBusy"
                :aria-label="t('batchRename.presetListTitle')"
                @change="(value) => (typeof value === 'string' ? switchPreset(value) : null)"
              />
              <div class="toolbar-actions">
                <button
                  type="button"
                  class="button"
                  :disabled="dialogBusy"
                  @click="handleCreatePreset"
                >
                  {{ t('batchRename.createPreset') }}
                </button>
                <button
                  type="button"
                  class="button"
                  :disabled="dialogBusy"
                  @click="beginRenamePreset"
                >
                  {{ t('batchRename.renamePreset') }}
                </button>
                <button
                  type="button"
                  class="button danger"
                  :disabled="dialogBusy"
                  @click="removeOrResetPreset"
                >
                  {{
                    t(
                      isBuiltinPresetSelected
                        ? 'batchRename.resetPreset'
                        : 'batchRename.deletePreset'
                    )
                  }}
                </button>
              </div>
            </div>

            <div class="status-line">
              <span>{{ selectedPreset?.name || '' }}</span>
              <span v-if="selectedPreset?.isDefault">{{
                t('batchRename.currentDefaultPreset')
              }}</span>
              <span v-if="draftChanged">{{ t('batchRename.unsaved') }}</span>
            </div>

            <div class="editor-layout">
              <div class="editor-card">
                <div class="card-title">{{ t('batchRename.templateSectionTitle') }}</div>
                <div
                  ref="editorRef"
                  class="template-editor"
                  contenteditable="true"
                  role="textbox"
                  :aria-label="t('batchRename.templateSectionTitle')"
                  spellcheck="false"
                  aria-multiline="false"
                  @copy="copyTemplate"
                  @cut="copyTemplate"
                  @paste="pasteTemplate"
                  @beforeinput="handleBeforeInput"
                  @input="handleEditorInput"
                  @keydown="handleEditorKeydown"
                  @click="handleEditorClick"
                  @keyup="saveSelection"
                ></div>
                <div v-if="templateError" class="template-warning">
                  {{ templateError }}
                </div>
              </div>

              <div class="token-card">
                <div class="card-title">{{ t('batchRename.availableTokensTitle') }}</div>
                <div class="token-list">
                  <button
                    v-for="token in TOKEN_ORDER"
                    :key="token"
                    type="button"
                    class="token-button"
                    @click="handleTokenInsert(token)"
                  >
                    {{ tokenLabelMap[token] }}
                  </button>
                </div>
              </div>
            </div>

            <div class="sample-box">
              <div class="sample-title">{{ t('batchRename.sampleTitle') }}</div>
              <div v-if="sampleLoading" class="sample-empty">
                {{ t('batchRename.sampleLoading') }}
              </div>
              <div v-else-if="sampleFailed" class="sample-empty" role="status">
                {{ t('batchRename.sampleFailed') }}
                <button type="button" class="button" @click="requestSamplePreview">
                  {{ t('common.retry') }}
                </button>
              </div>
              <div v-else-if="sampleItems.length === 0" class="sample-empty">
                {{
                  isTemplateBlank
                    ? t('batchRename.sampleEmptyTemplate')
                    : t('batchRename.sampleEmpty')
                }}
              </div>
              <div v-else class="sample-list">
                <div v-for="item in sampleItems" :key="item.id" class="sample-row">
                  <div class="sample-line sample-line-source">
                    <span class="sample-label">{{ t('batchRename.sampleOriginalLabel') }}</span>
                    <bubbleBoxTrigger
                      tag="span"
                      class="sample-source"
                      :title="item.originalFileName"
                    >
                      {{ item.originalFileName }}
                    </bubbleBoxTrigger>
                  </div>
                  <div class="sample-line sample-line-target">
                    <span class="sample-label">{{ t('batchRename.sampleTargetLabel') }}</span>
                    <bubbleBoxTrigger
                      tag="span"
                      class="sample-target"
                      :title="item.targetFileName || resolvePreviewStatusLabel(item.status)"
                    >
                      {{ item.targetFileName || resolvePreviewStatusLabel(item.status) }}
                    </bubbleBoxTrigger>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </OverlayScrollbarsComponent>
      </div>

      <DialogActionFooter
        :action-label="t(draftChanged ? 'batchRename.savePreset' : 'batchRename.usePreset')"
        :action-disabled="scanning || dialogBusy || !!templateError"
        :action-disabled-hint="scanning ? t('batchRename.scanningTitle') : templateError"
        :cancel-disabled="dialogBusy"
        hide-shortcuts
        @confirm="handleConfirm"
        @cancel="handleCancel"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.inner {
  width: min(920px, calc(100vw - 40px));
  max-width: calc(100vw - 20px);
  height: min(640px, calc(100vh - 40px));
  max-height: calc(100vh - 20px);
  min-height: min(560px, var(--dialog-available-height));
  padding: 0;
  display: flex;
  flex-direction: column;
}

.content {
  flex: 1;
  min-height: 0;
  padding: 16px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.body-scroll {
  flex: 1;
  min-height: 0;
}

.body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-right: 2px;
}

.toolbar {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  align-items: center;
  min-width: 0;
}

.toolbar-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.status-line,
.sample-empty {
  font-size: 12px;
  color: var(--text-weak);
}

.status-line {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  min-height: 16px;
  overflow-wrap: anywhere;
}

.editor-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 260px;
  gap: 16px;
  align-items: start;
}

.editor-card,
.token-card {
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  padding: 12px;
  min-width: 0;
}

.card-title {
  margin-bottom: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-weak);
}

.template-warning {
  margin-top: 8px;
  font-size: 12px;
  color: var(--danger-text);
  line-height: 1.5;
}

.token-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-content: flex-start;
}

.token-button,
.segment-token {
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text-weak);
  padding: 0 10px;
  font-size: 12px;
  line-height: 28px;
  min-height: 28px;
  letter-spacing: 0.1px;
  box-sizing: border-box;
}

.token-button:hover {
  background: var(--hover);
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 40%, var(--border) 60%);
}

.token-card {
  position: sticky;
  top: 0;
}

.template-editor {
  min-height: 120px;
  min-width: 0;
  display: block;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-elev);
  padding: 10px 12px;
  line-height: 1.8;
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
  cursor: text;
  user-select: text;
}

.template-editor:focus {
  border-color: var(--accent);
  outline: none;
}

:deep(.segment-token) {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  max-width: 100%;
  color: var(--text);
  background: color-mix(in srgb, var(--accent) 8%, transparent);
  border-color: color-mix(in srgb, var(--accent) 18%, transparent);
  padding: 0 8px;
  margin: 0 2px;
  vertical-align: baseline;
  user-select: none;
  border: 1px solid color-mix(in srgb, var(--accent) 18%, transparent);
  border-radius: 999px;
  box-sizing: border-box;
}

:deep(.segment-token:hover) {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  border-color: color-mix(in srgb, var(--accent) 24%, transparent);
  color: var(--text);
}

:deep(.segment-token > span:first-child) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.toolbar-actions .danger {
  color: var(--danger-text);
}

.toolbar-actions .danger:hover,
:deep(.token-close:hover) {
  color: var(--danger-text);
  background: color-mix(in srgb, var(--danger-text) 14%, var(--bg-elev));
}

:deep(.token-close:focus-visible),
.toolbar-actions button:focus-visible,
.token-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

:deep(.token-close) {
  display: inline-grid;
  place-items: center;
  width: 18px;
  height: 18px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  cursor: pointer;
  color: var(--text-weak);
  font-size: 11px;
  opacity: 0.85;
  font-weight: 400;
}

.sample-title {
  font-size: 12px;
  color: var(--text-weak);
  margin-bottom: 8px;
}

.sample-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sample-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 0;
  border-bottom: 1px solid var(--border);
}

.sample-line {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
}

.sample-label,
.sample-source,
.sample-target {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}

.sample-label {
  color: var(--text-weak);
}

.sample-source {
  color: var(--text);
}

.sample-target {
  color: var(--text-weak);
}

@media (max-width: 900px) {
  .toolbar {
    align-items: stretch;
  }

  .editor-layout {
    grid-template-columns: 1fr;
  }

  .token-card {
    position: static;
  }
}
</style>
