<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { tr } from './useCompatibility'
const emit = defineEmits<{ close: [] }>()
const shell = useTemplateRef<HTMLElement>('shell')
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, () => emit('close'))
</script>
<template>
  <div class="dialog dialog-visible">
    <section
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner compat-shell"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">{{ tr('title') }}</div>
      <slot />
    </section>
  </div>
</template>
<style scoped>
.compat-shell {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  width: min(1160px, calc(100vw - 32px));
  height: min(752px, calc(100vh - 60px));
  color: var(--text);
  font-size: 12px;
}
</style>
