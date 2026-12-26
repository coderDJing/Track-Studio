<script setup lang="ts">
import { computed } from 'vue'
import { getSetAutoOrderEnergy, type SetAutoOrderSong } from '@shared/setAutoOrder'
import { t } from '@renderer/utils/translate'

const props = defineProps<{ preview: { song: SetAutoOrderSong }[]; index: number }>()
const emit = defineEmits<{ locate: [index: number] }>()
const curve = computed(() => {
  const values = props.preview.map(({ song }) => ({
    energy: getSetAutoOrderEnergy(song),
    version: song.energyAlgorithmVersion
  }))
  const counts = new Map<number, number>()
  for (const { energy, version } of values)
    if (energy !== undefined && version) counts.set(version, (counts.get(version) ?? 0) + 1)
  const version = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]
  let min = Infinity,
    max = -Infinity,
    peak = 0,
    line = '',
    gap = true,
    points = ''
  const width = Math.max(1, values.length - 1)
  values.forEach(({ version: v, energy }, i) => {
    if (energy === undefined || version !== v) {
      gap = true
      return
    }
    min = Math.min(min, energy)
    if (energy > max) {
      max = energy
      peak = i + 1
    }
    const x = (500 * i) / width,
      y = 34 - 0.32 * energy
    line += (gap ? 'M' : 'L') + x + ' ' + y
    if (values.length < 100 || gap) points += 'M' + x + ' ' + y + 'h0.1'
    gap = false
  })
  return { line, points, min, max, peak, x: (500 * props.index) / width }
})
function locate(e: MouseEvent) {
  const svg = (e.currentTarget as HTMLElement).querySelector('svg')
  if (!svg) return
  const rect = svg.getBoundingClientRect()
  emit(
    'locate',
    e.detail && rect.width > 0 && svg.contains(e.target as Node)
      ? Math.round(
          Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) *
            (props.preview.length - 1)
        )
      : curve.value.peak - 1
  )
}
</script>
<template>
  <button v-if="curve.peak" type="button" class="journey" @click="locate">
    <svg viewBox="0 0 500 36" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 18H500" stroke="var(--border)" stroke-dasharray="3 4" />
      <path
        :d="curve.line"
        fill="none"
        stroke="var(--accent)"
        stroke-width="1.8"
        vector-effect="non-scaling-stroke"
      />
      <path
        :d="curve.points"
        stroke="var(--accent)"
        stroke-width="4"
        stroke-linecap="round"
        vector-effect="non-scaling-stroke"
      />
      <path :d="'M' + curve.x + ' 0v36'" stroke="currentColor" />
    </svg>
    <span>{{
      t('playlist.orderRange', { low: curve.min, high: curve.max, peak: curve.peak })
    }}</span>
  </button>
</template>
<style scoped>
.journey {
  display: flex;
  flex: 1;
  align-items: center;
  min-width: 110px;
  gap: 10px;
  color: var(--text);
  font-size: 12px;
  border: 0;
  background: transparent;
  cursor: pointer;
  text-align: start;
}
.journey svg {
  flex: 1;
  width: 0;
  height: 36px;
  overflow: visible;
}
.journey:focus-visible {
  outline: 1px solid var(--accent);
}
</style>
