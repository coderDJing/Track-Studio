<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, watch } from 'vue'
import { v4 as uuid } from 'uuid'
import type { AutoImportAction } from '@shared/autoImport'
import { useAutoImport } from '@renderer/composables/useAutoImport'
import { useRuntimeStore } from '@renderer/stores/runtime'
import utils from '@renderer/utils/utils'
import { t } from '@renderer/utils/translate'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const emit = defineEmits<{ close: [] }>()
const { state, act, busy, error } = useAutoImport()
const runtime = useRuntimeStore()
const scope = uuid()
const modal = ref<HTMLDialogElement>()
const list = ref<HTMLElement>()
const page = ref(0)
const pageSize = 40
const entries = computed(() => state.value.pending)
const selected = ref(new Set(entries.value.map((entry) => entry.id)))
const pages = computed(() => Math.ceil(entries.value.length / pageSize))
const current = computed(() =>
  entries.value.slice(page.value * pageSize, (page.value + 1) * pageSize)
)
const blocked = computed(() => busy.value || state.value.status === 'importing')
const canImport = computed(
  () => !blocked.value && !!selected.value.size && state.value.status === 'watching'
)
const disabledHint = computed(() =>
  blocked.value ? t('settings.autoImport.busy') : !selected.value.size ? t('autoImport.choose') : ''
)
const fileName = (path: string) => path.split(/[\\/]/).pop()
const parentFolder = (path: string) =>
  path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')))
const toggleAll = () => {
  selected.value =
    selected.value.size === entries.value.length
      ? new Set()
      : new Set(entries.value.map((entry) => entry.id))
}
watch(entries, (next) => {
  // Do not include new arrivals in an already reviewed selection.
  const valid = new Set(next.map((item) => item.id))
  for (const id of selected.value) if (!valid.has(id)) selected.value.delete(id)
  page.value = Math.max(0, Math.min(page.value, pages.value - 1))
})
watch(page, () => {
  if (list.value) list.value.scrollTop = 0
})
async function apply(action: AutoImportAction['action']) {
  if (blocked.value || !selected.value.size) return
  const ids = entries.value.filter((entry) => selected.value.has(entry.id)).map((entry) => entry.id)
  if ((await act(action, ids)) && !entries.value.length) emit('close')
}
onMounted(() => {
  runtime.openConfirmDialogCount++
  utils.setHotkeysScpoe(scope)
  modal.value?.showModal()
})
onBeforeUnmount(() => {
  modal.value?.close()
  runtime.openConfirmDialogCount = Math.max(0, runtime.openConfirmDialogCount - 1)
  utils.delHotkeysScope(scope)
})
</script>
<template>
  <dialog ref="modal" aria-labelledby="auto-import-title" @cancel.prevent="emit('close')">
    <header>
      <h2 id="auto-import-title">{{ t('autoImport.pending', { count: entries.length }) }}</h2>
      <BubbleBoxTrigger tag="div" class="target" only-when-overflow :title="state.playlistName">
        {{ t('autoImport.target', { name: state.playlistName || t('settings.autoImport.empty') }) }}
      </BubbleBoxTrigger>
      <p>{{ t(state.config.deduplicate ? 'autoImport.dedupHint' : 'autoImport.copyHint') }}</p>
    </header>
    <div class="heading">
      <label
        ><input
          type="checkbox"
          :disabled="blocked || !entries.length"
          :checked="!!entries.length && selected.size === entries.length"
          :indeterminate="!!selected.size && selected.size < entries.length"
          @change="toggleAll"
        />{{ t('autoImport.all', { count: selected.size }) }}</label
      >
      <span v-if="pages > 1">
        <button v-if="page > 0" type="button" @click="page--">
          {{ t('autoImport.previous') }}
        </button>
        {{ page + 1 }} / {{ pages }}
        <button v-if="page + 1 < pages" type="button" @click="page++">
          {{ t('autoImport.next') }}
        </button>
      </span>
    </div>
    <div ref="list" class="files">
      <label v-for="entry in current" :key="entry.id" class="file">
        <input v-model="selected" :value="entry.id" :disabled="blocked" type="checkbox" />
        <BubbleBoxTrigger tag="span" class="details" :title="entry.path">
          <span>{{ fileName(entry.path) }}</span
          ><small>{{ parentFolder(entry.path) }}</small>
        </BubbleBoxTrigger>
        <span class="size">{{ (entry.size / 1048576).toFixed(1) }} MB</span>
        <span class="reason" :class="{ warn: entry.duplicate || entry.reason === 'failed' }">
          {{ t('autoImport.' + (entry.duplicate ? 'duplicate' : entry.reason)) }}
        </span>
      </label>
      <p v-if="!entries.length" class="empty">{{ t('autoImport.empty') }}</p>
    </div>
    <footer>
      <div v-if="error" role="alert" class="warn">{{ t('autoImport.error.' + error) }}</div>
      <div v-else-if="state.status !== 'watching'" role="status">
        {{ t('settings.autoImport.status.' + state.status) }}
      </div>
      <div v-else-if="state.receipt" role="status">
        {{ t('autoImport.receipt', { ...state.receipt }) }}
      </div>
      <div class="actions">
        <button type="button" @click="emit('close')">{{ t('common.close') }}</button>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :disabled="blocked || !selected.size"
          :title="disabledHint || t('autoImport.ignoreHint')"
          @click="apply('ignore')"
          >{{ t('autoImport.ignore') }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          class="primary"
          type="button"
          :disabled="!canImport"
          :title="
            disabledHint || (!canImport ? t('settings.autoImport.status.' + state.status) : '')
          "
          @click="apply('import')"
        >
          {{ t('autoImport.import', { count: selected.size }) }}
        </BubbleBoxTrigger>
      </div>
    </footer>
  </dialog>
</template>
<style scoped lang="scss">
dialog {
  box-sizing: border-box;
  width: min(670px, calc(100vw - 60px));
  max-height: min(650px, 86vh);
  margin: auto;
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  color: var(--text);
  background: var(--bg);
  font-size: 13px;
  font-family: inherit;
  &[open] {
    display: flex;
    flex-direction: column;
  }
  &::backdrop {
    background: rgba(0, 0, 0, 0.42);
  }
}
header,
footer {
  padding: 16px 20px;
}
h2 {
  font-size: 17px;
  margin: 0 0 8px;
  color: var(--text-bright);
}
p,
small,
.size,
.reason,
footer {
  color: var(--text-secondary);
  font-size: 12px;
}
p {
  margin: 5px 0 0;
}
.target,
.details,
.details span,
.details small {
  min-width: 0;
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.heading,
.file,
.actions,
footer {
  display: flex;
  align-items: center;
  gap: 8px;
}
.heading {
  justify-content: space-between;
  padding: 7px 20px;
  background: var(--bg-elev);
  border-block: 1px solid var(--border);
  label {
    display: flex;
    align-items: center;
    gap: 8px;
  }
}
.heading span,
.size {
  font-variant-numeric: tabular-nums;
}
.files {
  overflow: auto;
  min-height: 0;
}
label {
  cursor: pointer;
}
input {
  margin: 0;
  accent-color: var(--accent);
}
.file {
  padding: 8px 20px;
  border-bottom: 1px solid var(--border);
}
.file:hover {
  background: var(--hover);
}
.details {
  flex: 1;
  line-height: 1.55;
}
.reason {
  text-align: right;
  min-width: 72px;
}
.warn {
  color: color-mix(in srgb, var(--warning-text) 64%, var(--text-bright));
}
.empty {
  padding: 28px;
  text-align: center;
}
.actions {
  margin-left: auto;
  flex-shrink: 0;
}
footer {
  flex-wrap: wrap;
  border-top: 1px solid var(--border);
  font-size: 13px;
}
button {
  border: 1px solid var(--border-strong);
  background: var(--bg-elev);
  color: var(--text);
  padding: 4px 11px;
  cursor: pointer;
  border-radius: 3px;
  font: inherit;
  &:hover {
    background: var(--hover);
  }
  &:disabled {
    opacity: 0.5;
    pointer-events: none;
  }
  &.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: white;
  }
  &.primary:hover {
    filter: brightness(1.1);
  }
}
button:focus-visible,
input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
</style>
