<script setup lang="ts">
import { computed } from 'vue'
import { getSetAutoOrderEnergy, type SetAutoOrderSong } from '@shared/setAutoOrder'
import { t } from '@renderer/utils/translate'

const props = defineProps<{ preview: { song: SetAutoOrderSong }[]; disabled: boolean }>()
const emit = defineEmits<{ locate: [index: number] }>()
// PlaylistFlow handles the full curve. Keep one-click peak location for the dominant energy version.
const range = computed(() => {
  const versions = new Map<number, { low: number; high: number; peak: number; count: number }>()
  props.preview.forEach(({ song }, index) => {
    const energy = getSetAutoOrderEnergy(song)
    const version = song.energyAlgorithmVersion
    if (energy === undefined || !version) return
    const entry = versions.get(version)
    if (!entry) {
      versions.set(version, { low: energy, high: energy, peak: index + 1, count: 1 })
      return
    }
    entry.count++
    entry.low = Math.min(energy, entry.low)
    if (energy > entry.high) {
      entry.high = energy
      entry.peak = index + 1
    }
  })
  return [...versions.values()].sort((a, b) => b.count - a.count)[0]
})
</script>

<template>
  <button
    v-if="range"
    type="button"
    class="journey"
    :disabled="disabled"
    @click="emit('locate', range.peak - 1)"
  >
    {{ t('playlist.orderRange', range) }}
  </button>
</template>

<style scoped>
.journey {
  margin-right: auto;
  color: var(--accent-text);
  font-size: 12px;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.journey:enabled:hover {
  text-decoration: underline;
}
.journey:focus-visible {
  outline: 1px solid var(--accent);
}
</style>
