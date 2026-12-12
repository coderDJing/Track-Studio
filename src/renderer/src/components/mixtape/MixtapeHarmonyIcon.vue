<script setup lang="ts">
import type { HarmonyMove } from '@shared/mixtapeHarmony'
defineProps<{ move: HarmonyMove }>()
const paths: Record<HarmonyMove, string> = {
  same: 'M3 6h10M3 10h10',
  drop: 'M8 2v11m-5-5 5 5 5-5',
  boost: 'M8 14V3m-5 5 5-5 5 5',
  relative: 'M2 5h12l-3-3M14 11H2l3 3',
  energy: 'm3 8 5-5 5 5M3 13l5-5 5 5',
  diagonal: 'M3 13 13 3M6 3h7v7',
  semitone: 'M1 9h4l2-6 3 10 2-6h3',
  parallel: 'M5 3v10m6-10v10M2 6h6m0 4h6',
  distant: 'M4 4l8 8m0-8-8 8'
}
</script>
<template>
  <svg viewBox="0 0 16 16" :data-key-move="move" aria-hidden="true"><path :d="paths[move]" /></svg>
</template>
<style scoped>
svg {
  width: 15px;
  height: 15px;
  stroke: currentColor;
  stroke-linejoin: round;
  stroke-linecap: round;
  fill: none;
  stroke-width: 1.5;
  vertical-align: middle;
  flex: none;
  color: var(--studio-sample);
}
svg:is([data-key-move='diagonal'], [data-key-move='energy']) {
  color: var(--studio-amber);
}
svg:is([data-key-move='semitone'], [data-key-move='parallel']) {
  color: var(--studio-transition);
}
svg[data-key-move='distant'] {
  color: var(--danger-text);
}
</style>
