<script setup lang="ts">
import { t } from '@renderer/utils/translate'

defineProps<{ previewCover?: boolean; ignore?: boolean; remove?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ preview: []; locate: []; edit: []; ignore: []; remove: [] }>()
</script>

<template>
  <div class="health-track-actions">
    <button v-if="previewCover" type="button" :disabled="disabled" @click="emit('preview')">
      {{ t('collectionHealth.noCover.autoFillOne') }}
    </button>
    <button type="button" :disabled="disabled" @click="emit('locate')">
      {{ t('collectionHealth.locate') }}
    </button>
    <button type="button" :disabled="disabled" @click="emit('edit')">
      {{ t('collectionHealth.edit') }}
    </button>
    <button v-if="ignore" type="button" :disabled="disabled" @click="emit('ignore')">
      {{ t('collectionHealth.ignore') }}
    </button>
    <button
      v-if="remove"
      type="button"
      class="remove-track"
      :disabled="disabled"
      @click="emit('remove')"
    >
      {{ t('collectionHealth.removeTrack') }}
    </button>
  </div>
</template>

<style scoped lang="scss">
.health-track-actions {
  display: flex;
  flex-shrink: 0;
  justify-content: flex-end;
  gap: 6px;
}
.health-track-actions button {
  appearance: none;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  padding: 3px 8px;
  cursor: pointer;
  white-space: nowrap;

  &:enabled:hover {
    background: var(--hover);
  }

  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  &:disabled {
    color: var(--text-secondary);
    cursor: default;
    opacity: 0.5;
  }

  &.remove-track:enabled:hover {
    color: var(--danger-text);
  }
}
</style>
