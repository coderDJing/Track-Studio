<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import singleCheckbox from '../singleCheckbox.vue'

const props = defineProps<{ enabled: boolean; busy: boolean }>()
const emit = defineEmits<{ change: [enabled: boolean] }>()
const { t } = useI18n()
function onKeydown(event: KeyboardEvent) {
  if (event.key === ' ') {
    event.stopPropagation()
    return
  }
  if (props.busy || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (event.code === 'KeyV' || event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation()
    emit('change', !props.enabled)
  }
}
</script>
<template>
  <bubbleBoxTrigger
    tag="span"
    class="vocal-ending"
    :title="t('mixtape.libraryFit.vocalEndingHint')"
    @pointerdown.stop
    @keydown="onKeydown"
    @wheel.prevent="!busy && $event.deltaY && emit('change', !enabled)"
  >
    <singleCheckbox
      size="compact"
      :model-value="enabled"
      :disabled="busy"
      @change="emit('change', $event)"
    >
      {{ t('mixtape.libraryFit.vocalEnding') }}
    </singleCheckbox>
  </bubbleBoxTrigger>
</template>
<style scoped>
.vocal-ending {
  display: inline-flex;
  align-items: center;
  color: var(--text-secondary);
  white-space: nowrap;
}
.vocal-ending :deep(.text) {
  color: inherit;
}
</style>
