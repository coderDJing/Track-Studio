<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed } from 'vue'
import {
  fxPeriods,
  defaultFxPeriod,
  type StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{ effect: StudioTransitionEffect; value?: number; disabled?: boolean }>()
const emit = defineEmits<{ change: [beats?: number] }>()
const { t } = useI18n()
const base = computed(() => defaultFxPeriod(props.effect))
const fractions = ['1/8', '1/4', '1/3', '1/2', '2/3', '3/4']
function change(e: Event) {
  const n = Number((e.target as HTMLSelectElement).value)
  emit('change', n === base.value ? undefined : n)
}
</script>
<template>
  <BubbleBoxTrigger
    v-if="base"
    tag="label"
    class="period"
    :title="t('mixtape.studio.fxPeriodHint')"
  >
    {{ t('mixtape.studio.fxPeriod') }}
    <select
      data-fx-period
      :disabled="disabled"
      :value="value ?? base"
      @change="change"
      @dblclick="emit('change')"
    >
      <option v-for="(n, i) of fxPeriods" :key="n" :value="n">
        {{ t('mixtape.studio.delayBeatUnit', { n: fractions[i] ?? n }) }}
      </option>
    </select>
  </BubbleBoxTrigger>
</template>
<style scoped>
.period {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
  min-width: 112px;
}
select {
  height: 20px;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 2px;
  color: var(--text);
  min-width: 64px;
  font: inherit;
}
@container fx (max-height:155px) and (min-width:526px) {
  select {
    height: 17px;
  }
}
select:focus-visible {
  outline: 1px solid var(--studio-sample);
}
</style>
