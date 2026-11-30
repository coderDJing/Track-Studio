<script setup lang="ts">
import { useTemplateRef } from 'vue'
import BubbleBox from '@renderer/components/bubbleBox.vue'
import { t } from '@renderer/utils/translate'

defineProps<{ name: string; active: boolean; missingCount: number }>()
const emit = defineEmits<{
  open: []
  menu: [event: MouseEvent]
  editScope: [anchor: HTMLButtonElement | null]
}>()
const entryButton = useTemplateRef<HTMLButtonElement>('entryButton')
const missingBubble = useTemplateRef<InstanceType<typeof BubbleBox>>('missingBubble')

function editScope() {
  missingBubble.value?.hide()
  emit('editScope', entryButton.value)
}
</script>

<template>
  <button
    ref="entryButton"
    type="button"
    class="saved-filter-entry"
    :aria-current="active ? 'true' : undefined"
    @click="emit('open')"
    @contextmenu.stop.prevent="emit('menu', $event)"
  >
    {{ name }}
  </button>
  <BubbleBox
    v-if="missingCount"
    ref="missingBubble"
    :dom="entryButton"
    :show-delay="300"
    :hide-delay="320"
    interactive
  >
    <button type="button" class="saved-filter-entry__repair" @click.stop="editScope">
      <span>{{ t('savedFilters.unavailableTargets', { count: missingCount }) }}</span>
      <span class="saved-filter-entry__repair-label">{{ t('savedFilters.editScope') }}</span>
    </button>
  </BubbleBox>
  <BubbleBox v-else :dom="entryButton" :title="name" only-when-overflow />
</template>

<style scoped>
.saved-filter-entry {
  position: relative;
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  height: 26px;
  padding: 0 8px 0 23px;
  border: 0;
  border-radius: 4px;
  color: var(--text);
  background: transparent;
  font: inherit;
  font-size: 13px;
  line-height: 26px;
  text-align: start;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: default;
}
.saved-filter-entry:hover,
.saved-filter-entry[aria-current='true'] {
  background-color: var(--hover);
}
.saved-filter-entry:focus-visible {
  outline: 1px dashed var(--text);
  outline-offset: -3px;
}
.saved-filter-entry[aria-current='true']::before {
  position: absolute;
  inset-block: 5px;
  inset-inline-start: 0;
  width: 2px;
  border-radius: 1px;
  background: var(--accent);
  content: '';
}
.saved-filter-entry__repair {
  display: flex;
  flex-wrap: wrap;
  gap: 3px 9px;
  align-items: baseline;
  padding: 0;
  border: 0;
  color: inherit;
  background: transparent;
  text-align: start;
  font: inherit;
  cursor: default;
}
.saved-filter-entry__repair-label {
  white-space: nowrap;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.saved-filter-entry__repair:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 2px;
}
</style>
