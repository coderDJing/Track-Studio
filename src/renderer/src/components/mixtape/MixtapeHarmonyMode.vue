<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { HarmonyMode } from '@shared/mixtapeHarmony'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const mode = defineModel<HarmonyMode>({ required: true })
const choices = ['fuzzy', 'mood'] as const
const { t } = useI18n()
function onWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  mode.value = delta > 0 ? 'mood' : 'fuzzy'
}
</script>
<template>
  <div
    class="harmony-mode"
    role="group"
    :aria-label="t('mixtape.studio.harmonyMode')"
    @wheel.prevent="onWheel"
  >
    <BubbleBoxTrigger
      v-for="key in choices"
      :key="key"
      tag="button"
      type="button"
      :title="t('mixtape.studio.harmonyHint_' + key)"
      :aria-pressed="mode === key"
      :data-harmony-mode="key"
      @click="mode = key"
      >{{ t('mixtape.studio.harmony_' + key) }}</BubbleBoxTrigger
    >
  </div>
</template>
<style scoped>
.harmony-mode {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--border);
  border-radius: 3px;
  flex: none;
  overflow: hidden;
}
button {
  background: var(--bg);
  color: var(--text-secondary);
  border: 0;
  font: inherit;
  font-size: 11px;
  line-height: 21px;
  padding: 0 6px;
  cursor: pointer;
}
button:hover {
  background: var(--bg-hover);
}
button[aria-pressed='true'] {
  color: var(--studio-transition);
  background: color-mix(in srgb, var(--studio-transition) 16%, var(--bg));
}
button:focus-visible {
  outline: 1px solid var(--studio-transition);
  outline-offset: -1px;
}
</style>
