<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { MixParamId } from '../../composables/mixtape/useMixtapeMixParamUi'
import {
  studioToneParams,
  type StudioTransitionCategory
} from '../../composables/mixtape/studioTransitionControls'

defineProps<{ center: number; param: MixParamId; category: StudioTransitionCategory }>()
const emit = defineEmits<{
  select: [param: MixParamId]
  category: [category: StudioTransitionCategory]
}>()
const { t } = useI18n()
</script>

<template>
  <div
    class="studio-curve-tabs"
    role="group"
    :aria-label="t('mixtape.audition.curves')"
    :style="{ '--curve-tabs-center': center + 'px' }"
    @mousedown.stop
  >
    <button type="button" :aria-pressed="category === 'stems'" @click="emit('category', 'stems')">
      {{ t('mixtape.studio.curveStems') }}
    </button>
    <button
      v-for="option in studioToneParams"
      :key="option.id"
      type="button"
      :aria-pressed="category === 'curves' && param === option.id"
      @click="emit('select', option.id)"
    >
      {{ t(option.label) }}
    </button>
    <button
      type="button"
      :aria-pressed="category === 'effects'"
      @click="emit('category', 'effects')"
    >
      {{ t('mixtape.studio.curveEffects') }}
    </button>
  </div>
</template>

<style scoped>
.studio-curve-tabs {
  --curve-tabs-width: 300px;
  box-sizing: border-box;
  position: absolute;
  z-index: 9;
  inset-block-start: calc(var(--studio-row-inset) + 1px);
  left: clamp(
    calc(var(--curve-tabs-width) / 2 + 5px),
    var(--curve-tabs-center),
    calc(100% - var(--curve-tabs-width) / 2 - 5px)
  );
  width: var(--curve-tabs-width);
  transform: translateX(-50%);
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  padding: 1px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg-elev);
}
.studio-curve-tabs button {
  min-width: 0;
  padding: 0 2px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  line-height: 16px;
  cursor: pointer;
}
.studio-curve-tabs button:hover {
  color: var(--text);
  background: var(--hover);
}
.studio-curve-tabs button[aria-pressed='true'] {
  color: var(--text);
  background: color-mix(in srgb, var(--studio-amber) 36%, var(--bg-elev));
}
</style>
