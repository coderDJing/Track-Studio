<script setup lang="ts">
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'

defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ collapse: [] }>()
</script>
<template>
  <bubbleBoxTrigger tag="span" class="collapse-anchor" :title="t('playlist.collapsibleFolder')">
    <button
      type="button"
      class="collapseButton"
      data-dialog-drag-ignore="true"
      data-native-space-activation
      :aria-label="t('playlist.collapsibleFolder')"
      :disabled="disabled"
      @keydown.enter.stop
      @click.stop="emit('collapse')"
    >
      <svg
        aria-hidden="true"
        width="16"
        height="16"
        viewBox="0 0 16 16"
        xmlns="http://www.w3.org/2000/svg"
        fill="currentColor"
      >
        <path d="M9 9H4v1h5V9z" />
        <path
          fill-rule="evenodd"
          clip-rule="evenodd"
          d="M5 3l1-1h7l1 1v7l-1 1h-2v2l-1 1H3l-1-1V6l1-1h2V3zm1 2h4l1 1v4h2V3H6v2zm4 1H3v7h7V6z"
        />
      </svg>
    </button>
  </bubbleBoxTrigger>
</template>
<style scoped>
.collapse-anchor {
  display: inline-flex;
  align-items: center;
}
.collapseButton {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border: 0;
  padding: 0;
  border-radius: 5px;
  color: var(--text);
  background: transparent;
  cursor: pointer;
}
.collapseButton:hover {
  background: var(--hover);
}
.collapseButton:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.collapseButton:disabled {
  pointer-events: none;
  opacity: 0.6;
}
</style>
