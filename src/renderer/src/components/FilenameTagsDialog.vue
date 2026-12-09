<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import type { ISongInfo, ITrackMetadataUpdatePayload } from 'src/types/globals'
import { parseFilenameTags, type FilenameTag, type FilenameTagPreview } from '@shared/filenameTags'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import { t } from '@renderer/utils/translate'

const props = defineProps<{ filePaths: string[] }>()
const emit = defineEmits<{ close: [songs: ISongInfo[]] }>()
const keys: FilenameTag[] = ['artist', 'title']
type Row = {
  path: string
  name: string
  preview: FilenameTagPreview | null
  values: Record<FilenameTag, string>
  checked: Record<FilenameTag, boolean>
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
    manual: false,
    state: 'loading'
  }))
)
const dialog = ref<HTMLDialogElement>()
const updated: ISongInfo[] = []
const writing = ref(false)
const progress = ref(0)
const total = ref(0)
let disposed = false
const pending = computed(() => rows.value.filter((r) => r.state === 'loading').length)
const eligible = (r: Row) => r.state === 'ready' || r.state === 'failed'
const changed = (r: Row, k: FilenameTag) =>
  !!r.values[k].trim() && r.values[k].trim() !== (r.preview?.[k] ?? '').trim()
const chosen = (r: Row, k: FilenameTag) => r.checked[k] && changed(r, k)
const selected = computed(() =>
  rows.value.filter((r) => eligible(r) && keys.some((k) => chosen(r, k)))
)
function close() {
  if (!writing.value) emit('close', updated)
}
async function read(row: Row) {
  row.state = 'loading'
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
      const existing = preview[k].trim()
      row.values[k] = existing || guess?.[k] || ''
      row.checked[k] = !existing && !!guess
    }
    row.state = 'ready'
  } catch {
    row.state = 'unreadable'
  }
}
onMounted(async () => {
  dialog.value?.showModal()
  for (const row of rows.value) {
    if (disposed) break
    await read(row)
  }
})
onBeforeUnmount(() => {
  disposed = true
})
function edit(row: Row, key: FilenameTag, event: Event) {
  row.values[key] = (event.target as HTMLInputElement).value
  row.checked[key] = changed(row, key)
}
async function save() {
  if (writing.value || pending.value || !selected.value.length) return
  const queue = [...selected.value]
  total.value = queue.length
  progress.value = 0
  writing.value = true
  let failed = false
  try {
    for (const row of queue) {
      progress.value++
      if (!row.preview) continue
      const patch: ITrackMetadataUpdatePayload = {
        filePath: row.path,
        patchRevision: { ...row.preview.revision }
      }
      for (const k of keys) if (chosen(row, k)) patch[k] = row.values[k].trim()
      try {
        const result = await window.electron.ipcRenderer.invoke('audio:metadata:update', patch)
        if (!result?.success || !result.songInfo) {
          row.state = result?.errorCode === 'METADATA_FILE_CHANGED' ? 'changed' : 'failed'
          failed = true
          continue
        }
        updated.push(result.songInfo)
        row.state = 'done'
      } catch {
        row.state = 'failed'
        failed = true
      }
    }
  } finally {
    writing.value = false
  }
  if (!failed) close()
}
const fieldLabel = (k: FilenameTag) =>
  t(k === 'artist' ? 'metadata.filenameArtist' : 'metadata.filenameTitle')
</script>
<template>
  <dialog
    ref="dialog"
    :aria-label="t('metadata.filenameDialog')"
    @cancel.prevent="close"
    @keydown.stop
    @keyup.stop
  >
    <header>
      <h2>{{ t('metadata.filenameDialog') }}</h2>
      <p>{{ t('metadata.filenameHint') }}</p>
    </header>
    <div class="rows">
      <table>
        <thead>
          <tr>
            <th>{{ t('metadata.filenameSource') }}</th>
            <th v-for="key in keys" :key="key">{{ fieldLabel(key) }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.path">
            <td>
              {{ row.name
              }}<small v-if="row.state === 'done'">{{ t('metadata.filenameDone') }}</small>
              <small
                v-else-if="
                  row.state === 'changed' || row.state === 'unreadable' || row.state === 'failed'
                "
                class="error"
                >{{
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
                class="button"
                :disabled="writing"
                @click="read(row)"
              >
                {{ t('metadata.filenameReadAgain') }}
              </button>
            </td>
            <td v-for="key in keys" :key="key">
              <div v-if="row.preview" class="field">
                <singleCheckbox
                  v-model="row.checked[key]"
                  size="compact"
                  :disabled="writing || !eligible(row) || !changed(row, key)"
                  :aria-label="
                    t('metadata.filenameCheck', { field: fieldLabel(key), name: row.name })
                  "
                />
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
    <footer>
      <span role="status">{{
        writing
          ? t('metadata.filenameWorking', { current: progress, total })
          : pending
            ? t('metadata.filenameLoading', { current: rows.length - pending, total: rows.length })
            : ''
      }}</span>
      <button class="button" :disabled="writing" @click="close">
        {{ t(updated.length ? 'common.close' : 'common.cancel') }}
      </button>
      <button
        class="button apply"
        :disabled="!!pending || writing || !selected.length"
        @click="save"
      >
        {{ t('metadata.filenameApply', { count: writing ? total : selected.length }) }}
      </button>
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
  background: var(--bg-elev);
  color: var(--text-secondary);
  font-size: 12px;
}
.field,
footer {
  display: flex;
  align-items: center;
  gap: 6px;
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
.error {
  color: var(--danger-text);
}
footer {
  justify-content: flex-end;
  border-top: 1px solid var(--border);
}
footer span {
  margin-right: auto;
  color: var(--text-secondary);
}
.apply:enabled {
  border-color: var(--accent);
}
</style>
