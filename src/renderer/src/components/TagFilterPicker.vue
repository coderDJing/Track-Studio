<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { t } from '@renderer/utils/translate'
import SingleCheckbox from './singleCheckbox.vue'
import { playerTagCatalog, readPlayerTags } from '@renderer/composables/playerTags'
import type { FilterTag } from '@renderer/utils/tagFilter'

const props = defineProps<{ selected: FilterTag[] }>()
const emit = defineEmits<{ change: [FilterTag[]] }>()
const loading = ref(true)
const error = ref('')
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
async function loadCatalog() {
  loading.value = true
  error.value = ''
  try {
    await readPlayerTags()
  } catch (e) {
    error.value =
      e instanceof Error ? e.message || t('myTags.loadFailed') : String(e) || t('myTags.loadFailed')
  } finally {
    loading.value = false
  }
}
onMounted(loadCatalog)
</script>
<template>
  <div class="tag-filter">
    <span>{{ t('myTags.matchAll') }}</span>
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
      <button type="button" class="button button--compact" @keydown.enter.stop @click="loadCatalog">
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
}
.load-error button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
