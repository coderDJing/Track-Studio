<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { countCommentTags, type CommentTagPreview } from '@shared/commentTags'
import BaseSelect, { type SelectOption } from '@renderer/components/BaseSelect.vue'
import { tagColumnRevision, tagRevision } from '@renderer/composables/playerTags'
import { t } from '@renderer/utils/translate'
import utils from '@renderer/utils/utils'

const props = defineProps<{ paths: string[] }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const preview = shallowRef<CommentTagPreview>()
const choices = ref(new Map<string, string>())
const editedTerms = new Set<string>()
const rows = computed(() => countCommentTags(preview.value?.tracks ?? []))
const mappings = computed(() =>
  [...choices.value]
    .filter(([, id]) => id !== 'skip')
    .map(([term, id]) => ({ term, tagId: id === 'new' ? null : id }))
)
const loading = ref(true)
const saving = ref(false)
const done = ref<number>()
const error = ref('')
const previousFocus = document.activeElement
const scope = 'comment-tag-import'
async function scan() {
  loading.value = true
  error.value = ''
  preview.value = undefined
  try {
    const result: CommentTagPreview = await window.electron.ipcRenderer.invoke(
      'song:my-tags-comment-preview',
      [...props.paths]
    )
    const defaults = new Map<string, string>()
    for (const [term] of countCommentTags(result.tracks)) {
      const matching = result.tags.filter((tag) => tag.name.toLowerCase() === term.toLowerCase())
      const previous = choices.value.get(term)
      let choice = matching.length === 1 ? matching[0].id : matching.length ? 'skip' : 'new'
      if (editedTerms.has(term) && previous !== undefined) {
        if (previous === 'new') {
          choice = matching.find((tag) => !tag.category && tag.name === term)?.id ?? 'new'
        } else {
          choice = result.tags.some((tag) => tag.id === previous) ? previous : 'skip'
        }
      }
      defaults.set(term, choice)
    }
    choices.value = defaults
    preview.value = result
  } catch (e) {
    error.value = String(e instanceof Error ? e.message : e)
  } finally {
    loading.value = false
  }
}
async function apply() {
  if (!preview.value || !mappings.value.length || saving.value) return
  saving.value = true
  error.value = ''
  try {
    done.value = await window.electron.ipcRenderer.invoke(
      'song:my-tags-comment-apply',
      preview.value.tracks,
      mappings.value
    )
    tagColumnRevision.value++
    tagRevision.value++
  } catch (e) {
    error.value = String(e instanceof Error ? e.message : e)
  } finally {
    saving.value = false
  }
}
function termOptions(term: string): SelectOption[] {
  const current = preview.value
  if (!current) return []
  const list: SelectOption[] = [{ value: 'skip', label: t('myTags.skipTerm') }]
  if (!current.tags.some((tag) => !tag.category && tag.name === term)) {
    list.push({ value: 'new', label: t('myTags.createNamed', { name: term }) })
  }
  for (const tag of current.tags) {
    list.push({
      value: tag.id,
      label: `${tag.category ? `${tag.category} / ` : ''}${tag.name}`
    })
  }
  return list
}
function select(term: string, value: string | number | boolean | null | undefined) {
  if (typeof value !== 'string') return
  editedTerms.add(term)
  choices.value.set(term, value)
}
onMounted(() => {
  utils.setHotkeysScpoe(scope)
  dialog.value?.showModal()
  void scan()
})
onUnmounted(() => {
  utils.delHotkeysScope(scope)
  if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus()
})
</script>

<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="comment-import"
      aria-labelledby="comment-import-title"
      @cancel.prevent="!saving && emit('close')"
      @keydown.stop
    >
      <header id="comment-import-title" class="dialog-header">
        {{ t('myTags.fromComments') }}
      </header>
      <main>
        <p v-if="done !== undefined" role="status">{{ t('myTags.importDone', { n: done }) }}</p>
        <p v-else-if="loading" role="status">
          {{ t('myTags.readingComments', { n: paths.length }) }}
        </p>
        <template v-else-if="preview">
          <p v-if="!rows.length && !preview.unreadable.length">{{ t('myTags.noCommentTags') }}</p>
          <div v-for="[term, count] in rows" :key="term" class="mapping">
            <label :for="'comment-term-' + term"
              >#{{ term }} <small>{{ t('myTags.trackCount', { n: count }) }}</small></label
            >
            <BaseSelect
              :id="'comment-term-' + term"
              :model-value="choices.get(term)"
              :options="termOptions(term)"
              :disabled="saving"
              :aria-label="`#${term}`"
              width="100%"
              @change="select(term, $event)"
            />
          </div>
          <details v-if="preview.unreadable.length">
            <summary>{{ t('myTags.unreadable', { n: preview.unreadable.length }) }}</summary>
            <p v-for="path in preview.unreadable" :key="path">{{ path }}</p>
          </details>
        </template>
        <p v-if="error" role="alert">{{ error }}</p>
      </main>
      <footer>
        <button class="button" :disabled="saving" @click="emit('close')">
          {{ t('common.close') }}
        </button>
        <button
          v-if="done === undefined && (error || preview?.unreadable.length)"
          class="button"
          :disabled="saving"
          @click="scan"
        >
          {{ t('myTags.rescan') }}
        </button>
        <button
          v-if="rows.length && done === undefined"
          class="button button--primary"
          :disabled="!mappings.length || saving"
          @click="apply"
        >
          {{ t('myTags.applyImport') }}
        </button>
      </footer>
    </dialog>
  </Teleport>
</template>

<style scoped>
.comment-import {
  box-sizing: border-box;
  width: min(480px, calc(100vw - 24px));
  max-height: min(80vh, 620px);
  margin: auto;
  padding: 0;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--border-strong, var(--border));
  border-radius: 6px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  font-size: 13px;
}
.comment-import[open] {
  display: flex;
  flex-direction: column;
}
.comment-import::backdrop {
  background: rgba(0, 0, 0, 0.45);
}
main {
  overflow: auto;
  padding: 10px 16px;
}
.mapping {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  padding: 5px 0;
}
label,
details {
  overflow-wrap: anywhere;
}
small {
  color: var(--text-weak);
}
footer {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid var(--border);
  background: var(--bg-chrome);
}
button:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
@media (max-width: 440px) {
  .mapping {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
}
[role='alert'] {
  overflow-wrap: anywhere;
  color: var(--danger-text);
}
</style>
