<script setup lang="ts">
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'

defineProps<{ previewCover?: boolean; ignore?: boolean; remove?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ preview: []; locate: []; edit: []; ignore: []; remove: [] }>()
</script>

<template>
  <div class="health-track-actions">
    <bubbleBoxTrigger
      v-if="previewCover"
      tag="span"
      class="action-anchor"
      :class="{ 'is-disabled': disabled }"
      :title="disabled ? t('collectionHealth.busy') : ''"
    >
      <button type="button" :disabled="disabled" @click="emit('preview')">
        {{ t('collectionHealth.noCover.autoFillOne') }}
      </button>
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      tag="span"
      class="action-anchor"
      :class="{ 'is-disabled': disabled }"
      :title="disabled ? t('collectionHealth.busy') : ''"
    >
      <button type="button" :disabled="disabled" @click="emit('locate')">
        {{ t('collectionHealth.locate') }}
      </button>
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      tag="span"
      class="action-anchor"
      :class="{ 'is-disabled': disabled }"
      :title="disabled ? t('collectionHealth.busy') : ''"
    >
      <button type="button" :disabled="disabled" @click="emit('edit')">
        {{ t('collectionHealth.edit') }}
      </button>
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      v-if="ignore"
      tag="span"
      class="action-anchor"
      :class="{ 'is-disabled': disabled }"
      :title="disabled ? t('collectionHealth.busy') : ''"
    >
      <button type="button" :disabled="disabled" @click="emit('ignore')">
        {{ t('collectionHealth.ignore') }}
      </button>
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      v-if="remove"
      tag="span"
      class="action-anchor"
      :class="{ 'is-disabled': disabled }"
      :title="disabled ? t('collectionHealth.busy') : ''"
    >
      <button type="button" class="remove-track" :disabled="disabled" @click="emit('remove')">
        {{ t('collectionHealth.removeTrack') }}
      </button>
    </bubbleBoxTrigger>
  </div>
</template>

<style scoped lang="scss">
.health-track-actions {
  display: flex;
  flex-shrink: 0;
  justify-content: flex-end;
  gap: 6px;
}
.action-anchor {
  display: inline-flex;

  &.is-disabled {
    cursor: not-allowed;
  }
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
    pointer-events: none;
  }

  &.remove-track {
    color: color-mix(in srgb, var(--danger-text) 82%, var(--text));
    border-color: color-mix(in srgb, var(--danger-text) 32%, var(--border));

    &:enabled:hover {
      color: var(--danger-text);
      border-color: var(--danger-text);
      background: color-mix(in srgb, var(--danger-text) 10%, var(--bg));
    }
  }
}
</style>
