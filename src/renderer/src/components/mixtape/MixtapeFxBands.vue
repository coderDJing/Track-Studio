<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { supportsFxBands, type StudioTransitionEffect } from '@shared/mixtapeStudioTransitionFx'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{ effect: StudioTransitionEffect; bands: number; disabled?: boolean }>()
const emit = defineEmits<{ change: [mask: number | undefined] }>()
const { t } = useI18n()
const labels = [
  'mixtape.studio.fxBandLow',
  'mixtape.studio.fxBandMid',
  'mixtape.studio.fxBandHigh'
] as const
function change(bit: number, solo: boolean) {
  const next = solo ? bit : props.bands ^ bit
  emit('change', next === 7 || next === 0 ? undefined : next)
}
</script>
<template>
  <div v-if="supportsFxBands(effect)" class="bands">
    <BubbleBoxTrigger
      v-for="(label, i) in labels"
      :key="label"
      tag="button"
      type="button"
      wrapper-tag="span"
      :title="t('mixtape.studio.fxBandHint', { band: t(label) })"
      :aria-pressed="!!(bands & (1 << i))"
      :disabled="disabled"
      :data-fx-band="i"
      @click="change(1 << i, $event.shiftKey)"
      @dblclick.stop="emit('change', undefined)"
    >
      {{ t(label) }}
    </BubbleBoxTrigger>
  </div>
</template>
<style scoped>
.bands {
  display: flex;
  gap: 1px;
  align-items: stretch;
}
:deep(button) {
  padding: 0;
  width: 21px;
  min-height: 16px;
  line-height: 1;
  color: var(--text-weak);
  border: 1px solid var(--border);
  background: var(--bg-elev);
  cursor: pointer;
  border-radius: 2px;
  font: inherit;
}
:deep(button[aria-pressed='true']) {
  color: var(--studio-sample);
  background: color-mix(in srgb, var(--studio-sample) 12%, var(--bg-elev));
  border-color: color-mix(in srgb, var(--studio-sample) 40%, var(--border));
}
:deep(button:focus-visible),
:deep(button:enabled:hover) {
  outline: 1px solid var(--studio-sample);
  outline-offset: -1px;
}
:deep(button:disabled) {
  opacity: 0.65;
  cursor: default;
}
</style>
