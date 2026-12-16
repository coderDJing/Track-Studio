<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import type { PioneerUsbRecording } from '@shared/pioneerUsbRecordings'

const props = defineProps<{ query: string }>()
const runtime = useRuntimeStore()
const source = computed(() => ({
  rootPath: runtime.pioneerDeviceLibrary.selectedSourceRootPath,
  usbUuid: runtime.pioneerDeviceLibrary.usbUuid
}))
const rows = shallowRef<PioneerUsbRecording[]>([])
const visible = computed(() =>
  rows.value.filter((row) => row.name.toLowerCase().includes(props.query.trim().toLowerCase()))
)
const loading = ref(false)
const failed = ref(false)
const importing = ref('')
const imported = ref(new Map<string, string>())
const importFailed = ref('')
const previewFailed = ref('')
const playing = ref('')
const progress = ref(0)
const seeking = ref(false)
const seekDraft = ref(0)
const refreshButtonRef = useTemplateRef<HTMLButtonElement>('refreshButtonRef')
const previewButtonMap = new Map<string, HTMLButtonElement | null>()
const setPreviewButtonRef = (filePath: string, el: unknown) => {
  const button =
    typeof HTMLButtonElement !== 'undefined' && el instanceof HTMLButtonElement ? el : null
  if (button) previewButtonMap.set(filePath, button)
  else previewButtonMap.delete(filePath)
}
let generation = 0
let keyboardSeekTimer: ReturnType<typeof setTimeout> | null = null
let pendingKeyboardSeekRow: PioneerUsbRecording | null = null

function clearKeyboardSeekTimer() {
  if (keyboardSeekTimer !== null) {
    clearTimeout(keyboardSeekTimer)
    keyboardSeekTimer = null
  }
  pendingKeyboardSeekRow = null
}

function stop() {
  clearKeyboardSeekTimer()
  seeking.value = false
  if (playing.value) emitter.emit('waveform-preview:stop', { reason: 'explicit' })
}
function play(row: PioneerUsbRecording, startPercent = 0) {
  clearKeyboardSeekTimer()
  previewFailed.value = ''
  seeking.value = false
  progress.value = startPercent
  emitter.emit('waveform-preview:play', { filePath: row.filePath, startPercent, streamOnly: true })
}
function state({
  filePath,
  active,
  reason
}: {
  filePath: string
  active: boolean
  reason?: string
}) {
  playing.value =
    active && rows.value.some((row) => sameRendererFilePath(row.filePath, filePath)) ? filePath : ''
  if (!playing.value) seeking.value = false
  if (reason === 'error') previewFailed.value = filePath
}
function update({ filePath, percent }: { filePath: string; percent: number }) {
  if (seeking.value) return
  if (sameRendererFilePath(playing.value, filePath)) progress.value = percent
}
emitter.on('waveform-preview:state', state)
emitter.on('waveform-preview:progress', update)
onBeforeUnmount(() => {
  generation++
  clearKeyboardSeekTimer()
  stop()
  previewButtonMap.clear()
  emitter.off('waveform-preview:state', state)
  emitter.off('waveform-preview:progress', update)
})

async function refresh() {
  const id = ++generation
  const keepRefreshFocus =
    typeof document !== 'undefined' && document.activeElement === refreshButtonRef.value
  stop()
  rows.value = []
  loading.value = true
  failed.value = false
  importing.value = ''
  imported.value.clear()
  importFailed.value = ''
  previewFailed.value = ''
  try {
    const list: PioneerUsbRecording[] = await window.electron.ipcRenderer.invoke(
      'pioneer-device-library:list-recordings',
      source.value
    )
    if (id === generation) rows.value = list
  } catch {
    if (id === generation) failed.value = true
  } finally {
    if (id === generation) {
      loading.value = false
      if (keepRefreshFocus && typeof document !== 'undefined') {
        await nextTick()
        if (
          id === generation &&
          document.activeElement === document.body &&
          refreshButtonRef.value &&
          !refreshButtonRef.value.disabled
        ) {
          refreshButtonRef.value.focus({ preventScroll: true })
        }
      }
    }
  }
}
watch(visible, (list) => {
  if (playing.value && !list.some((row) => sameRendererFilePath(row.filePath, playing.value)))
    stop()
})
watch(source, refresh, { immediate: true })
async function importRecording(row: PioneerUsbRecording) {
  if (importing.value) return
  const opener =
    typeof document !== 'undefined' &&
    typeof HTMLElement !== 'undefined' &&
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  const id = generation
  importing.value = row.filePath
  importFailed.value = ''
  try {
    const name: string = await window.electron.ipcRenderer.invoke(
      'pioneer-device-library:import-recording',
      source.value,
      row
    )
    if (id === generation) imported.value.set(row.filePath, name)
  } catch {
    if (id === generation) importFailed.value = row.filePath
  } finally {
    if (id === generation) {
      importing.value = ''
      if (typeof document !== 'undefined') {
        await nextTick()
        if (id === generation && document.activeElement === document.body) {
          if (opener?.isConnected && !opener.matches(':disabled')) {
            opener.focus({ preventScroll: true })
          } else {
            previewButtonMap.get(row.filePath)?.focus({ preventScroll: true })
          }
        }
      }
    }
  }
}
function onSeekStart() {
  clearKeyboardSeekTimer()
  seeking.value = true
  seekDraft.value = progress.value
}
function onSeekInput(event: Event) {
  if (event.target instanceof HTMLInputElement) {
    seeking.value = true
    seekDraft.value = event.target.valueAsNumber
  }
}
function onSeekEnd() {
  if (pendingKeyboardSeekRow) {
    const row = pendingKeyboardSeekRow
    const targetPercent = seekDraft.value
    clearKeyboardSeekTimer()
    play(row, targetPercent)
    return
  }
  seeking.value = false
}
function seek(row: PioneerUsbRecording, event: Event) {
  if (pendingKeyboardSeekRow) return
  seeking.value = false
  if (event.target instanceof HTMLInputElement) play(row, event.target.valueAsNumber)
}
function handleRangeKeydown(row: PioneerUsbRecording, event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === ' ') {
    event.stopPropagation()
    return
  }
  const current = seeking.value ? seekDraft.value : progress.value
  const fineStep = event.shiftKey ? 0.05 : 0.02
  let nextPercent: number | null = null
  if (event.key === 'ArrowRight' || event.key === 'ArrowUp') nextPercent = current + fineStep
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') nextPercent = current - fineStep
  else if (event.key === 'PageUp') nextPercent = current + 0.1
  else if (event.key === 'PageDown') nextPercent = current - 0.1
  else if (event.key === 'Home') nextPercent = 0
  else if (event.key === 'End') nextPercent = 1
  if (nextPercent === null) return
  event.preventDefault()
  event.stopPropagation()
  const clamped = Math.max(0, Math.min(1, nextPercent))
  seeking.value = true
  seekDraft.value = clamped
  pendingKeyboardSeekRow = row
  if (keyboardSeekTimer !== null) clearTimeout(keyboardSeekTimer)
  keyboardSeekTimer = setTimeout(() => {
    keyboardSeekTimer = null
    const targetRow = pendingKeyboardSeekRow
    pendingKeyboardSeekRow = null
    if (targetRow) play(targetRow, seekDraft.value)
  }, 180)
}
function handleRangeKeyup(event: KeyboardEvent) {
  if (
    !pendingKeyboardSeekRow ||
    ![
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'PageUp',
      'PageDown',
      'Home',
      'End'
    ].includes(event.key)
  ) {
    return
  }
  const row = pendingKeyboardSeekRow
  const targetPercent = seekDraft.value
  clearKeyboardSeekTimer()
  play(row, targetPercent)
}

const refreshDisabledHint = computed(() => {
  if (loading.value) return t('pioneer.readingRecordings')
  if (importing.value) return t('pioneer.importingRecording')
  return ''
})
const importDisabledHint = computed(() => (importing.value ? t('pioneer.importingRecording') : ''))
</script>

<template>
  <section
    class="recordings unselectable"
    data-native-space-activation
    :aria-label="t('pioneer.recordings')"
    @contextmenu.stop.prevent
  >
    <header>
      <span>{{ visible.length }} / {{ rows.length }}</span>
      <bubbleBoxTrigger tag="span" class="action-anchor" :title="refreshDisabledHint">
        <button
          ref="refreshButtonRef"
          type="button"
          :disabled="loading || !!importing"
          @click="refresh"
        >
          {{ t('pioneer.refreshRecordings') }}
        </button>
      </bubbleBoxTrigger>
    </header>
    <p v-if="loading" role="status">{{ t('pioneer.readingRecordings') }}</p>
    <p v-else-if="failed" role="alert">{{ t('pioneer.readRecordingError') }}</p>
    <p v-else-if="!visible.length" role="status">
      {{ t(rows.length ? 'pioneer.noRecordingMatch' : 'pioneer.emptyRecordings') }}
    </p>
    <article
      v-for="row in visible"
      :key="row.filePath"
      :class="{ active: sameRendererFilePath(playing, row.filePath) }"
    >
      <div class="details">
        <bubbleBoxTrigger tag="span" class="name" :title="row.name" only-when-overflow>{{
          row.name
        }}</bubbleBoxTrigger>
        <small>{{ (row.size / 1048576).toFixed(1) }} MiB</small>
      </div>
      <div class="actions">
        <button
          :ref="(el) => setPreviewButtonRef(row.filePath, el)"
          type="button"
          :aria-pressed="sameRendererFilePath(playing, row.filePath)"
          @click="sameRendererFilePath(playing, row.filePath) ? stop() : play(row)"
        >
          {{
            t(
              sameRendererFilePath(playing, row.filePath)
                ? 'pioneer.stopRecording'
                : 'pioneer.previewRecording'
            )
          }}
        </button>
        <bubbleBoxTrigger
          v-if="!imported.has(row.filePath)"
          tag="span"
          class="action-anchor"
          :title="importDisabledHint"
        >
          <button type="button" :disabled="!!importing" @click="importRecording(row)">
            {{
              t(
                sameRendererFilePath(importing, row.filePath)
                  ? 'pioneer.importingRecording'
                  : 'pioneer.importRecording'
              )
            }}
          </button>
        </bubbleBoxTrigger>
      </div>
      <input
        v-if="sameRendererFilePath(playing, row.filePath)"
        type="range"
        min="0"
        max="1"
        step="0.0001"
        :value="seeking ? seekDraft : progress"
        :aria-label="t('pioneer.recordingPosition')"
        @pointerdown="onSeekStart"
        @input="onSeekInput"
        @change="seek(row, $event)"
        @pointerup="onSeekEnd"
        @pointercancel="onSeekEnd"
        @blur="onSeekEnd"
        @keydown="handleRangeKeydown(row, $event)"
        @keyup="handleRangeKeyup"
      />
      <p v-if="imported.has(row.filePath)" role="status">
        {{ t('pioneer.importedRecording', { name: imported.get(row.filePath) }) }}
      </p>
      <p v-if="sameRendererFilePath(importFailed, row.filePath)" role="alert">
        {{ t('pioneer.importRecordingError') }}
      </p>
      <p v-if="sameRendererFilePath(previewFailed, row.filePath)" role="alert">
        {{ t('pioneer.previewRecordingError') }}
      </p>
    </article>
  </section>
</template>
<style scoped lang="scss">
.recordings {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  font-size: 12px;
  color: var(--text);
  header,
  .details,
  .actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  header,
  .details {
    justify-content: space-between;
  }
  header,
  article,
  p {
    padding: 6px 10px;
  }
  header,
  small,
  p {
    color: var(--text-weak);
  }
  article {
    border-bottom: 1px solid var(--border);
  }
  article.active {
    box-shadow: inset 2px 0 var(--accent);
    background: var(--bg-elev);
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  small {
    flex: none;
    font-size: 11px;
  }
  .actions {
    margin-top: 6px;
    flex-wrap: wrap;
  }
  .action-anchor {
    display: inline-flex;
    align-items: center;
  }
  button {
    color: var(--text);
    background: var(--bg-elev);
    border: 1px solid var(--border);
    padding: 2px 6px;
    font: inherit;
    cursor: pointer;
    border-radius: 3px;
  }
  button:disabled {
    opacity: 0.6;
    cursor: default;
  }
  button:enabled:hover,
  button[aria-pressed='true'] {
    border-color: var(--accent);
    color: var(--text-bright);
  }
  :focus-visible {
    outline: 1px solid var(--accent);
  }
  input {
    width: 100%;
    margin: 6px 0 0;
    accent-color: var(--accent);
  }
  p {
    margin: 0;
    overflow-wrap: anywhere;
  }
  article p {
    padding: 4px 0 0;
  }
}
</style>
