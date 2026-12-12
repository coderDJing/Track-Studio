<script setup lang="ts">
import { computed } from 'vue'
import { type VstSlot, vstValue } from '@shared/mixtapeVst'
import { vstMotionRange } from '../../composables/mixtape/useVstFavorites'
const { preset } = defineProps<{ preset: VstSlot }>()
const paths = computed(() => {
  const span = preset.range ?? vstMotionRange(preset.lanes)
  const lanes = preset.lanes.filter((l) => vstMotionRange([l])).slice(0, 2)
  if (!span || !lanes.length)
    return ['0,' + (100 - 100 * preset.mix) + ' 100,' + (100 - 100 * preset.mix)]
  const { start, end } = span
  return lanes.map(({ points }) => {
    const times = [start, ...points.map((p) => p[0]).filter((t) => t > start && t < end), end]
    return times
      .map((t) => [((t - start) / (end - start)) * 100, 100 - 100 * vstValue(points, t)].join(','))
      .join(' ')
  })
})
</script>
<template>
  <svg viewBox="-3 -6 106 112" preserveAspectRatio="none" aria-hidden="true">
    <polyline
      v-for="(points, i) of paths"
      :key="i"
      :points="points"
      fill="none"
      :stroke="i ? 'var(--studio-amber)' : 'var(--studio-sample)'"
      :stroke-dasharray="i ? '3 2' : undefined"
      stroke-width="1.4"
      vector-effect="non-scaling-stroke"
    />
  </svg>
</template>
<style scoped>
svg {
  background: var(--waveform-bg);
  border-radius: 2px;
}
</style>
