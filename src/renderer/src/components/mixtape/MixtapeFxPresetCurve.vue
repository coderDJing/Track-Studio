<script setup lang="ts">
import { readScratch } from '@shared/mixtapeScratch'
import MixtapeScratchGraph from './MixtapeScratchGraph.vue'
import { computed } from 'vue'
import type { StudioFxRange, StudioTransitionEffect } from '@shared/mixtapeStudioTransitionFx'
import { secondaryPoints } from '../../composables/mixtape/studioFxAxis'
import { traceFxCurve } from '../../composables/mixtape/studioFxBend'
import { defaultFxCurve } from '../../composables/mixtape/studioTransitionFxPlan'
const props = defineProps<{ effect: StudioTransitionEffect; range: StudioFxRange; beats: number }>()
const paths = computed(() => {
  const { range, effect, beats } = props
  const curve = range.curve ?? defaultFxCurve(effect, beats)
  const secondary = curve.some(
    (p) =>
      p.q !== undefined ||
      p.pitch !== undefined ||
      p.gateWidth !== undefined ||
      p.feedbackScale !== undefined
  )
  return {
    line: traceFxCurve(curve)
      .map((p) => {
        const v = p.amount * (range.mix ?? 1)
        return [p.at * 100, 100 * (1 - (effect === 'filter' ? (1 + v) / 2 : v))].join(',')
      })
      .join(' '),
    axis: secondary
      ? secondaryPoints(effect, curve)
          .map((p) => [p.at * 100, 100 * (1 - p.amount)].join(','))
          .join(' ')
      : undefined
  }
})
</script>
<template>
  <MixtapeScratchGraph v-if="effect === 'scratch'" :value="readScratch(range.scratch)" />
  <svg v-else viewBox="-3 -6 106 112" preserveAspectRatio="none" aria-hidden="true">
    <path
      v-if="effect === 'filter'"
      d="M0 50H100"
      stroke="var(--text-weak)"
      vector-effect="non-scaling-stroke"
    />
    <polyline
      v-if="paths.axis"
      :points="paths.axis"
      fill="none"
      stroke="var(--studio-sample)"
      stroke-dasharray="3 2"
      vector-effect="non-scaling-stroke"
    />
    <polyline
      :points="paths.line"
      fill="none"
      stroke="var(--studio-amber)"
      stroke-width="1.5"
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
