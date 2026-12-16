<script setup lang="ts">
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'

defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ clear: [] }>()
</script>

<template>
  <bubbleBoxTrigger
    tag="span"
    class="clear-anchor"
    :title="disabled ? '' : t('settings.shell.clearSearch')"
  >
    <button
      type="button"
      class="clear-button"
      :aria-label="t('settings.shell.clearSearch')"
      v-bind="disabled ? { disabled: true } : {}"
      @keydown.enter.exact.stop
      @click.stop="emit('clear')"
    >
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path
          d="m3 3 6 6m0-6-6 6"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
        />
      </svg>
    </button>
  </bubbleBoxTrigger>
</template>

<style scoped>
.clear-anchor {
  position: absolute;
  right: 3px;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
}

.clear-button {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text-weak);
  cursor: pointer;
}

.clear-button:hover {
  background: var(--hover);
  color: var(--text);
}

.clear-button:focus-visible {
  outline: 1px solid var(--accent);
}

.clear-button:disabled {
  opacity: 0.45;
  pointer-events: none;
}
</style>
