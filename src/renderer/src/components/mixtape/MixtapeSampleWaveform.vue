<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, ref, watch } from 'vue'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'

const props = defineProps<{
  clip: MixtapeSampleClip
  sourceVersion: string
  loadWaveform: (clip: MixtapeSampleClip, bins?: number, stale?: () => boolean) => Promise<number[]>
}>()
const { t } = useI18n()
const state = ref<'loading' | 'error' | 'ready'>('loading')
const peaks = ref<number[]>([])
watch(
  [
    () => props.clip.trackId,
    () => props.clip.kind,
    () => props.clip.sourceStartSec,
    () => props.clip.sourceEndSec,
    () => props.sourceVersion
  ],
  async (_, __, onCleanup) => {
    state.value = 'loading'
    peaks.value = []
    let current = true
    onCleanup(() => {
      current = false
    })
    try {
      const result = await props.loadWaveform(props.clip, 144, () => !current)
      if (current) {
        peaks.value = result
        state.value = result.length ? 'ready' : 'error'
      }
    } catch (error) {
      if (current) {
        state.value = 'error'
        console.error('[mixtape] sample waveform load failed', error)
      }
    }
  },
  { immediate: true }
)
const waveform = computed(() =>
  peaks.value
    .map((peak, index) => {
      const amplitude = Math.min(14, Math.sqrt(peak) * 14)
      return `M${index + 0.5} ${15 - amplitude}V${15 + amplitude}`
    })
    .join('')
)
</script>

<template>
  <svg
    v-if="waveform"
    class="sample-waveform"
    viewBox="0 0 144 30"
    preserveAspectRatio="none"
    aria-hidden="true"
  >
    <path :d="waveform" fill="none" stroke="currentColor" stroke-width="0.86" />
  </svg>
  <span
    v-else-if="clip.kind !== 'full' && state !== 'ready'"
    class="sample-waveform-status"
    role="status"
    >{{ t(state === 'loading' ? 'mixtape.preparingSample' : 'mixtape.sampleWaveformFailed') }}</span
  >
</template>

<style scoped>
.sample-waveform-status {
  position: absolute;
  inset: auto 4px 3px;
  color: var(--text-weak);
  font-size: 10px;
  white-space: nowrap;
  overflow: hidden;
  pointer-events: none;
}
.sample-waveform {
  position: absolute;
  inset: 14px 0 0;
  width: 100%;
  height: 28px;
  opacity: 0.8;
  pointer-events: none;
}
</style>
