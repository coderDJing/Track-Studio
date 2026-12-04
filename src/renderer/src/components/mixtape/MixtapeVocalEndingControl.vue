<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'

defineProps<{ enabled: boolean; busy: boolean }>()
const emit = defineEmits<{ change: [enabled: boolean] }>()
const { t } = useI18n()
</script>
<template>
  <bubbleBoxTrigger
    tag="label"
    class="vocal-ending"
    :title="t('mixtape.libraryFit.vocalEndingHint')"
    @pointerdown.stop
    @keydown.space.stop
  >
    <input
      type="checkbox"
      :checked="enabled"
      :disabled="busy"
      @change="emit('change', ($event.currentTarget as HTMLInputElement).checked)"
    />
    {{ t('mixtape.libraryFit.vocalEnding') }}
  </bubbleBoxTrigger>
</template>
<style scoped>
.vocal-ending {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text-secondary);
  white-space: nowrap;
}
input {
  margin: 0;
  accent-color: var(--accent);
}
</style>
