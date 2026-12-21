<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  toRaw,
  useTemplateRef,
  watch
} from 'vue'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { t } from '@renderer/utils/translate'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { v4 as uuidV4 } from 'uuid'
import MatchWorker from '@renderer/workers/pastedSet.worker?worker'
import type { SetMatchRow, SetMatchTrack } from '@shared/pastedSet'
import BaseSelect, { type SelectOption } from './BaseSelect.vue'
import DialogActionFooter from './DialogActionFooter.vue'

const props = defineProps<{
  save: (name: string, tracks: SetMatchTrack[]) => Promise<void | false>
  close: () => void
}>()
useConfirmDialogPresence()
const scope = uuidV4()
const shell = useTemplateRef<HTMLElement>('shell')
const footer = ref<InstanceType<typeof DialogActionFooter> | null>(null)
const doneCloseButton = useTemplateRef<HTMLButtonElement>('doneCloseButton')
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const input = ref<HTMLTextAreaElement>()
const text = ref('')
const defaultName = t('library.pasteSetDefault', { date: new Date().toLocaleDateString('sv-SE') })
const name = ref(defaultName)
const rows = shallowRef<SetMatchRow[]>([])
const choices = ref<Record<number, string>>({})
const expanded = ref(false)
const busy = ref(false)
const saving = ref(false)
const closing = ref(false)
const done = ref(false)
const copied = ref(false)
const loadError = ref('')
const actionError = ref('')
const ready = ref(false)
let worker: Worker | undefined
let timer: ReturnType<typeof setTimeout>
let revision = 0
let disposed = false
let loadingCatalog = false
const selected = computed(() =>
  rows.value.flatMap((row) => {
    const track = row.candidates.find((c) =>
      sameRendererFilePath(c.filePath, choices.value[row.position])
    )
    return track ? [track] : []
  })
)
const unresolved = computed(() => rows.value.filter((row) => !choices.value[row.position]))
const missing = computed(() => unresolved.value.filter((row) => row.reason === 'missing').length)
const visibleRows = computed(() =>
  rows.value.filter((row) => expanded.value || row.reason !== 'matched')
)
function candidateLabel(row: SetMatchRow, c: SetMatchTrack) {
  const name = c.fileName.replace(/\.[a-z\d]{2,5}$/i, '')
  const label = [c.artist, c.title].filter(Boolean).join(' - ')
  const repeated = row.candidates.some(
    (other) => !sameRendererFilePath(other.filePath, c.filePath) && other.fileName === c.fileName
  )
  const display = name.toLowerCase().includes(c.title.toLowerCase()) ? name : label + ' · ' + name
  return [display, c.duration, repeated ? c.songListPath : ''].filter(Boolean).join(' · ')
}
function rowCandidateOptions(row: SetMatchRow): SelectOption[] {
  return [
    { value: '', label: t('library.pasteSetChoose') },
    ...row.candidates.map((c) => ({
      value: c.filePath,
      label: candidateLabel(row, c)
    }))
  ]
}
function setRowChoice(position: number, value: string | number | boolean | null | undefined) {
  if (typeof value === 'string' && value) {
    choices.value[position] = value
  } else {
    delete choices.value[position]
  }
}
function schedule() {
  const id = ++revision
  clearTimeout(timer)
  rows.value = []
  choices.value = {}
  copied.value = false
  actionError.value = ''
  const hasInput = !!text.value.trim()
  if (!hasInput) {
    busy.value = false
    return
  }
  if (!ready.value) {
    if (!loadingCatalog && !loadError.value) {
      busy.value = true
      timer = setTimeout(() => void load(), 150)
    } else {
      busy.value = loadingCatalog
    }
    return
  }
  busy.value = true
  timer = setTimeout(() => worker?.postMessage({ id, text: text.value }), 150)
}
watch(text, schedule, { flush: 'sync' })
async function load() {
  if (loadingCatalog) return
  loadingCatalog = true
  busy.value = !!text.value.trim()
  loadError.value = ''
  actionError.value = ''
  ready.value = false
  worker?.terminate()
  try {
    const catalog = await window.electron.ipcRenderer.invoke('setList:match-catalog', scope)
    if (disposed) return
    worker = new MatchWorker()
    worker.onerror = () => {
      ready.value = false
      busy.value = false
      loadError.value = t('library.pasteSetReadError')
    }
    worker.onmessage = (event: MessageEvent<{ id: number; rows: SetMatchRow[] }>) => {
      if (event.data.id !== revision) return
      rows.value = event.data.rows
      choices.value = Object.fromEntries(
        rows.value
          .filter((r) => r.reason === 'matched')
          .map((r) => [r.position, r.candidates[0].filePath])
      )
      busy.value = false
    }
    worker.postMessage({ catalog })
    ready.value = true
    schedule()
  } catch {
    busy.value = false
    loadError.value = t('library.pasteSetReadError')
  } finally {
    loadingCatalog = false
  }
}
const actionDisabledHint = computed(() => {
  if (saving.value || closing.value) return t('common.loading')
  if (busy.value) return t('library.pasteSetMatching')
  if (!text.value.trim()) return t('library.pasteSetInput')
  if (!ready.value || !selected.value.length) return t('library.pasteSetChoose')
  return ''
})
function requestClose() {
  if (saving.value || closing.value) return
  closing.value = true
  closeWithAnimation(props.close)
}
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, requestClose, {
  focusShell: false
})
watch(
  done,
  (isDone) => {
    if (isDone) {
      ;(doneCloseButton.value ?? shell.value)?.focus({ preventScroll: true })
    }
  },
  { flush: 'post' }
)
async function submit() {
  if (done.value) {
    requestClose()
    return
  }
  if (saving.value || closing.value || busy.value || !ready.value || !selected.value.length) return
  saving.value = true
  actionError.value = ''
  let failed = false
  try {
    const saved = await props.save(
      name.value.trim() || defaultName,
      selected.value.map((c) => ({ ...toRaw(c) }))
    )
    if (disposed || saved === false) return
    if (!unresolved.value.length) {
      closing.value = true
      closeWithAnimation(props.close)
    } else {
      done.value = true
    }
  } catch (e) {
    failed = true
    if (!disposed) {
      actionError.value =
        t('library.pasteSetSaveError') + ' ' + (e instanceof Error ? e.message : String(e))
    }
  } finally {
    saving.value = false
  }
  if (failed && !disposed) {
    await nextTick()
    if (
      typeof document !== 'undefined' &&
      (document.activeElement === document.body || document.activeElement === null)
    ) {
      footer.value?.focusAction()
      if (document.activeElement === document.body) {
        shell.value?.focus({ preventScroll: true })
      }
    }
  }
}
async function copyRest() {
  actionError.value = ''
  try {
    await navigator.clipboard.writeText(unresolved.value.map((r) => r.line).join('\n'))
    copied.value = true
  } catch {
    actionError.value = t('library.pasteSetCopyError')
  }
}
onMounted(() => {
  void nextTick(() => input.value?.focus())
})
onUnmounted(() => {
  disposed = true
  if (loadingCatalog) void window.electron.ipcRenderer.invoke('setList:cancel-match-catalog', scope)
  clearTimeout(timer)
  worker?.terminate()
})
</script>

<template>
  <div
    class="dialog"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <section
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner paste-set"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">
        {{ t('library.pasteSet') }}
      </div>
      <div class="body">
        <template v-if="!done">
          <label for="paste-set-text">{{ t('library.pasteSetInput') }}</label>
          <textarea
            id="paste-set-text"
            ref="input"
            v-model="text"
            :disabled="saving || closing"
            rows="4"
            placeholder="Daft Punk - One More Time&#10;Stardust - Music Sounds Better With You"
          ></textarea>
          <div v-if="busy && !loadError" role="status">{{ t('library.pasteSetMatching') }}</div>
          <template v-if="rows.length">
            <label for="paste-set-name">{{ t('library.pasteSetName') }}</label>
            <input id="paste-set-name" v-model="name" :disabled="saving || closing" />
            <div class="summary" role="status">
              <strong>{{
                t('library.pasteSetSummary', {
                  count: selected.length,
                  choose: unresolved.length - missing,
                  missing
                })
              }}</strong>
              <button
                v-if="rows.some((r) => r.reason === 'matched')"
                type="button"
                class="link"
                :disabled="saving || closing"
                @click="expanded = !expanded"
              >
                {{ t(expanded ? 'library.pasteSetCollapse' : 'library.pasteSetExpand') }}
              </button>
            </div>
            <div v-if="visibleRows.length" class="rows">
              <div v-for="row in visibleRows" :key="row.position" class="row">
                <span class="position">{{ row.position }}</span>
                <div class="row-main">
                  <div>{{ row.line }}</div>
                  <small v-if="row.reason === 'missing'">{{ t('library.pasteSetMissing') }}</small>
                  <template v-else>
                    <small v-if="row.reason === 'version'">{{ t('library.pasteSetOther') }}</small>
                    <BaseSelect
                      :model-value="choices[row.position] ?? ''"
                      :options="rowCandidateOptions(row)"
                      :aria-label="row.line"
                      :disabled="saving || closing"
                      width="100%"
                      @update:model-value="setRowChoice(row.position, $event)"
                    />
                  </template>
                </div>
              </div>
            </div>
          </template>
        </template>
        <template v-else>
          <strong>{{ t('library.pasteSetCreated', { count: selected.length }) }}</strong>
          <div>{{ t('library.pasteSetRemaining', { count: unresolved.length }) }}</div>
          <div class="rows" tabindex="0">
            <div v-for="row in unresolved" :key="row.position" class="row">{{ row.line }}</div>
          </div>
          <button type="button" class="button" @click="copyRest">
            {{ t(copied ? 'library.pasteSetCopied' : 'library.pasteSetCopy') }}
          </button>
        </template>
        <div v-if="loadError" class="paste-set__error selectable" role="alert">
          {{ loadError }}
          <button v-if="!done && !saving && !closing" type="button" class="link" @click="load">
            {{ t('library.pasteSetRetry') }}
          </button>
        </div>
        <div v-if="actionError" class="paste-set__error selectable" role="alert">
          {{ actionError }}
        </div>
      </div>
      <DialogActionFooter
        v-if="!done"
        ref="footer"
        :action-label="t('library.pasteSetCreate', { count: selected.length })"
        :action-disabled="!selected.length || busy || saving || closing || !ready"
        :action-disabled-hint="actionDisabledHint"
        :cancel-disabled="saving || closing"
        hide-shortcuts
        @cancel="requestClose"
        @confirm="submit"
      />
      <div v-else class="finished">
        <button
          ref="doneCloseButton"
          type="button"
          class="button button--primary"
          @click="requestClose"
        >
          {{ t('common.close') }}
        </button>
      </div>
    </section>
  </div>
</template>
<style scoped>
.paste-set {
  width: min(620px, calc(100vw - 36px));
  height: auto;
  max-height: calc(100vh - 40px);
  display: flex;
  flex-direction: column;
  color: var(--text);
}
.body {
  min-height: 0;
  overflow: auto;
  padding: 18px 24px;
  display: grid;
  gap: 9px;
}
label,
.position,
small {
  color: var(--text-weak);
}
textarea,
input {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 5px;
  padding: 7px 9px;
  font: inherit;
}
textarea {
  resize: vertical;
  min-height: 60px;
  max-height: 25vh;
}
textarea:focus-visible,
input:focus-visible,
.link:focus-visible,
.rows:focus-visible,
.body .button:focus-visible,
.finished .button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.paste-set__error {
  color: var(--danger-text);
  overflow-wrap: anywhere;
}
.summary,
.row {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.summary {
  justify-content: space-between;
  flex-wrap: wrap;
}
.link {
  background: transparent;
  color: var(--accent);
  border: 0;
  cursor: pointer;
  font: inherit;
}
.rows {
  max-height: 34vh;
  overflow: auto;
}
.row {
  border-top: 1px solid var(--border);
  padding: 8px 0;
  overflow-wrap: anywhere;
}
.position {
  min-width: 2ch;
  font-variant-numeric: tabular-nums;
}
.row-main {
  display: grid;
  gap: 4px;
  flex: 1;
  min-width: 0;
}
.finished {
  display: flex;
  justify-content: flex-end;
  padding: 12px 24px;
}
</style>
