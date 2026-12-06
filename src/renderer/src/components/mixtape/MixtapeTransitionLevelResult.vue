<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { CheckState } from '@renderer/composables/mixtape/useTransitionLevelCheck'
defineProps<{ state: CheckState }>()
defineEmits<{ close: []; audition: [] }>()
const { t } = useI18n()
</script>

<template>
  <aside class="transition-check" :aria-label="t('mixtape.levelCheck.menu')">
    <div class="transition-check__copy" role="status">
      <small>{{ state.title }}</small>
      <span v-if="state.kind === 'error'"
        >{{ t('mixtape.levelCheck.error') }} · {{ state.message }}</span
      >
      <span v-else-if="state.kind === 'drop'">{{
        t('mixtape.levelCheck.drop', { first: state.first, last: state.last })
      }}</span>
      <span v-else>{{ t('mixtape.levelCheck.' + state.kind) }}</span>
      <small v-if="state.detail">{{ state.detail }}</small>
    </div>
    <button
      v-if="state.kind !== 'busy' && state.kind !== 'error'"
      type="button"
      @click="$emit('audition')"
    >
      <span aria-hidden="true">▸</span>
      {{
        t(state.kind === 'drop' ? 'mixtape.levelCheck.auditionDrop' : 'mixtape.levelCheck.audition')
      }}
    </button>
    <button
      type="button"
      class="transition-check__close"
      :aria-label="t('common.close')"
      @click="$emit('close')"
    >
      ×
    </button>
  </aside>
</template>

<style scoped>
.transition-check {
  position: fixed;
  bottom: 16px;
  right: 16px;
  z-index: var(--z-dialog);
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: min(440px, calc(100vw - 32px));
  box-sizing: border-box;
  padding: 9px 10px 9px 14px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-elev);
  box-shadow: 0 4px 16px var(--mixtape-menu-shadow);
  color: var(--text);
  font-size: 12px;
}
.transition-check__copy {
  min-width: 0;
  display: grid;
  gap: 3px;
}
.transition-check small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-weak);
}
.transition-check button {
  flex: none;
  padding: 4px 6px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.transition-check button:hover {
  background: var(--hover);
}
.transition-check button.transition-check__close {
  font-size: 16px;
  color: var(--text-weak);
}
</style>
