<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { t } from '@renderer/utils/translate'
import SingleCheckbox from './singleCheckbox.vue'
import { playerTagCatalog, readPlayerTags } from '@renderer/composables/playerTags'
import type { FilterTag } from '@renderer/utils/tagFilter'

const props = defineProps<{ selected: FilterTag[] }>()
const emit = defineEmits<{ change: [FilterTag[]] }>()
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
      .map((tag) => ({ ...tag, label: t('myTags.deletedFilterTag', { name: tag.name }) }))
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
onMounted(async () => {
  try {
    await readPlayerTags()
  } catch (e) {
    error.value = String(e)
  }
})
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
    <small v-if="error" role="alert">{{ error }}</small>
    <small v-else-if="!options.length">{{ t('myTags.emptyCatalog') }}</small>
  </div>
</template>
<style scoped>
.tag-filter {
  display: grid;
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
</style>
