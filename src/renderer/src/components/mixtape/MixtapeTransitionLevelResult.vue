<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import type { CheckState } from '@renderer/composables/mixtape/useTransitionLevelCheck'
const props = defineProps<{ state: CheckState }>()
const emit = defineEmits<{ close: []; audition: [] }>()
const { t } = useI18n()
function onWindowKeydown(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    document.querySelector('[aria-modal="true"], .dialog-visible, :popover-open')
  )
    return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  }
}
function onCardKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
    return
  }
  if (
    !event.repeat &&
    (event.code === 'Space' ||
      event.key === ' ' ||
      event.key === 'Enter' ||
      event.code === 'KeyA') &&
    props.state.kind !== 'busy' &&
    props.state.kind !== 'error' &&
    !(event.target instanceof Element && event.target.closest('button'))
  ) {
    event.preventDefault()
    event.stopPropagation()
    emit('audition')
  }
}
onMounted(() => window.addEventListener('keydown', onWindowKeydown))
onUnmounted(() => window.removeEventListener('keydown', onWindowKeydown))
</script>

<template>
  <aside
    class="transition-check"
    :data-level-kind="state.kind"
    tabindex="-1"
    :aria-label="t('mixtape.levelCheck.menu')"
    @keydown="onCardKeydown"
  >
    <div
      class="transition-check__copy"
      role="status"
      @dblclick="state.kind !== 'busy' && state.kind !== 'error' && emit('audition')"
    >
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
    <BubbleBoxTrigger
      v-if="state.kind !== 'busy' && state.kind !== 'error'"
      tag="button"
      type="button"
      :title="
        t(state.kind === 'drop' ? 'mixtape.levelCheck.auditionDrop' : 'mixtape.levelCheck.audition')
      "
      shortcut="Space"
      @click="emit('audition')"
    >
      <span aria-hidden="true">▸</span>
      {{
        t(state.kind === 'drop' ? 'mixtape.levelCheck.auditionDrop' : 'mixtape.levelCheck.audition')
      }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      tag="button"
      type="button"
      class="transition-check__close"
      :title="t('common.close')"
      shortcut="Esc"
      :aria-label="t('common.close')"
      @click="emit('close')"
    >
      ×
    </BubbleBoxTrigger>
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
  border-inline-start-width: 3px;
  border-radius: 6px;
  background: var(--bg-elev);
  box-shadow: 0 4px 16px var(--mixtape-menu-shadow);
  color: var(--text);
  font-size: 12px;
}
.transition-check[data-level-kind='drop'] {
  border-inline-start-color: var(--studio-amber);
}
.transition-check[data-level-kind='error'] {
  border-inline-start-color: var(--danger-text);
}
.transition-check[data-level-kind='ok'] {
  border-inline-start-color: var(--studio-sample);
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
.transition-check button:focus-visible,
.transition-check:focus-visible {
  outline: 1px solid var(--focus-border, var(--accent));
}
.transition-check button.transition-check__close {
  font-size: 16px;
  color: var(--text-weak);
}
</style>
