<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import { t } from '@renderer/utils/translate'
import SingleCheckbox from './singleCheckbox.vue'
import { formatTagError, playerTagCatalog, readPlayerTags } from '@renderer/composables/playerTags'
import type { FilterTag } from '@renderer/utils/tagFilter'

const props = defineProps<{ selected: FilterTag[]; negated?: boolean }>()
const emit = defineEmits<{ change: [FilterTag[]] }>()
const root = useTemplateRef<HTMLElement>('root')
const retryButton = useTemplateRef<HTMLButtonElement>('retryButton')
const loading = ref(true)
const error = ref('')
let disposed = false
let loadSeq = 0
const selectedIds = computed(() => new Set(props.selected.map((tag) => tag.id)))
const options = computed(() => {
  const catalog = playerTagCatalog.value
  const existing = new Set(catalog.map((tag) => tag.id))
  return [
    ...catalog.map((tag) => ({
      id: tag.id,
      name: tag.name,
      label: tag.category ? tag.category + ' / ' + tag.name : tag.name
    })),
    ...props.selected
      .filter((tag) => !existing.has(tag.id))
      .map((tag) => ({
        ...tag,
        label:
          loading.value || error.value ? tag.name : t('myTags.deletedFilterTag', { name: tag.name })
      }))
  ]
})
function toggle(tag: FilterTag) {
  emit(
    'change',
    selectedIds.value.has(tag.id)
      ? props.selected.filter((item) => item.id !== tag.id)
      : [...props.selected, { id: tag.id, name: tag.name }]
  )
}
async function loadCatalog(fromUser = false) {
  const seq = ++loadSeq
  loading.value = true
  error.value = ''
  try {
    await readPlayerTags()
  } catch (e) {
    if (disposed || seq !== loadSeq) return
    error.value = formatTagError(e) || t('myTags.loadFailed')
  } finally {
    if (!disposed && seq === loadSeq) {
      loading.value = false
    }
  }
  if (!fromUser || disposed || seq !== loadSeq) return
  await nextTick()
  if (disposed || seq !== loadSeq) return
  if (typeof document !== 'undefined' && document.activeElement === document.body) {
    if (error.value && typeof retryButton.value?.focus === 'function') {
      retryButton.value.focus({ preventScroll: true })
    } else if (typeof root.value?.querySelector === 'function') {
      root.value
        .querySelector<HTMLElement>('input:not(:disabled), button:not(:disabled)')
        ?.focus({ preventScroll: true })
    }
  }
}
onMounted(() => void loadCatalog(false))
onBeforeUnmount(() => {
  disposed = true
})
</script>
<template>
  <div ref="root" class="tag-filter">
    <span>{{ t(negated ? 'myTags.excludeAll' : 'myTags.matchAll') }}</span>
    <SingleCheckbox
      v-for="tag in options"
      :key="tag.id"
      :aria-label="tag.label"
      :model-value="selectedIds.has(tag.id)"
      @change="toggle(tag)"
      >{{ tag.label }}</SingleCheckbox
    >
    <small v-if="loading" role="status">{{ t('common.loading') }}</small>
    <div v-else-if="error" class="load-error">
      <small role="alert">{{ error }}</small>
      <button
        ref="retryButton"
        type="button"
        class="button button--compact"
        @keydown.enter.stop
        @click="loadCatalog(true)"
      >
        {{ t('common.retry') }}
      </button>
    </div>
    <small v-else-if="!options.length">{{ t('myTags.emptyCatalog') }}</small>
  </div>
</template>
<style scoped>
.tag-filter {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 7px;
}
.tag-filter > span,
small {
  color: var(--text-weak);
  font-size: 12px;
}
.tag-filter :deep(.text) {
  overflow-wrap: anywhere;
}
.load-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
}
.load-error small {
  color: var(--danger-text);
  overflow-wrap: anywhere;
  user-select: text;
}
.load-error button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
