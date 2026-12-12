<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { useStudioInputRecorder } from '../../composables/mixtape/useStudioInputRecorder'
import { TIMELINE_SIDE_PADDING_PX } from '../../composables/mixtape/constants'
const props = defineProps<{
  input: ReturnType<typeof useStudioInputRecorder>
  scale: number
  top: number
  height: string
}>()
const region = ref<HTMLElement>()
const width = computed(() => Math.max(2, Math.ceil(props.input.elapsed.value * props.scale)))
const path = computed(() => {
  const maxX = width.value - 1
  const peaks = new Map<number, number>()
  for (const level of props.input.levels) {
    const x = Math.min(maxX, Math.floor(level.sec * props.scale))
    peaks.set(x, Math.max(peaks.get(x) ?? 0, Math.min(9, Math.sqrt(level.peak) * 9)))
  }
  return Array.from(
    peaks,
    ([x, h]) => 'M' + x + ' ' + (10 - h).toFixed(1) + 'v' + (2 * h).toFixed(1)
  ).join('')
})
onMounted(() => region.value?.scrollIntoView({ block: 'nearest', inline: 'center' }))
</script>
<template>
  <div
    ref="region"
    class="input-wave"
    aria-hidden="true"
    :style="{
      top: top + 3 + 'px',
      '--sample-row-height': height,
      left: TIMELINE_SIDE_PADDING_PX + input.startSec.value * scale + 'px',
      width: width + 'px'
    }"
  >
    <svg :viewBox="'0 0 ' + width + ' 20'" preserveAspectRatio="none">
      <path :d="path" stroke="currentColor" fill="none" />
    </svg>
  </div>
</template>
<style scoped>
.input-wave {
  z-index: 3;
  position: absolute;
  height: calc(var(--sample-row-height) - 6px);
  box-sizing: border-box;
  border-right: 2px solid;
  color: var(--mixtape-error-soft);
  background: color-mix(in srgb, currentColor 18%, var(--waveform-bg));
  pointer-events: none;
}
svg {
  width: 100%;
  height: 100%;
}
</style>
