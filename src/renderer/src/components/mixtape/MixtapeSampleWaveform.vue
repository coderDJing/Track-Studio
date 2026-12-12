<script setup lang="ts">
import { splitKinds, type SampleView } from '../../composables/mixtape/studioSampleViews'
import type { useMixtape } from '../../composables/useMixtape'
import { useI18n } from 'vue-i18n'
import { computed, ref, watch } from 'vue'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'

const props = defineProps<{
  clip: MixtapeSampleClip
  sourceVersion: string
  view: SampleView
  loadWaveform: ReturnType<typeof useMixtape>['loadSampleWaveform']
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
    () => props.view,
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
      const result = await props.loadWaveform(
        props.clip,
        144,
        () => !current,
        props.view === 'full' ? undefined : props.view
      )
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
const rows = computed(() =>
  props.view === 'full' ? ['full'] : props.view === 'pair' ? ['vocal', 'instrumental'] : splitKinds
)
const waveform = computed(() =>
  rows.value.map((kind, i) => ({
    kind,
    path: peaks.value
      .slice(i * 144, i * 144 + 144)
      .map((peak, index) => {
        const amplitude = Math.min(14, Math.sqrt(peak) * 14)
        return `M${index + 0.5} ${15 - amplitude}V${15 + amplitude}`
      })
      .join('')
  }))
)
</script>

<template>
  <div v-if="peaks.length" class="sample-waveform" :class="{ 'is-split': view !== 'full' }">
    <div v-for="row in waveform" :key="row.kind" class="sample-wave-row" :data-wave-kind="row.kind">
      <span v-if="view !== 'full'">{{ t('mixtape.sampleSources.' + row.kind) }}</span>
      <svg viewBox="0 0 144 30" preserveAspectRatio="none" aria-hidden="true">
        <path :d="row.path" fill="none" stroke="currentColor" stroke-width="0.86" />
      </svg>
    </div>
  </div>
  <span
    v-else-if="(clip.kind !== 'full' || view !== 'full') && state !== 'ready'"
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
.sample-wave-row {
  display: flex;
  gap: 3px;
  position: relative;
  align-items: center;
  flex: 1;
  min-height: 0;
}
.sample-wave-row + .sample-wave-row {
  border-top: 1px solid var(--border);
}
.sample-wave-row svg {
  width: 100%;
  height: 100%;
}
.sample-wave-row span {
  position: absolute;
  left: 3px;
  font-size: 10px;
  white-space: nowrap;
  color: var(--text);
  background: var(--waveform-bg);
  padding: 0 3px;
  line-height: 12px;
  border-radius: 2px;
}
.sample-wave-row[data-wave-kind='vocal'] {
  color: var(--studio-deck-a);
}
.sample-wave-row[data-wave-kind='drums'] {
  color: var(--studio-deck-b);
}
.sample-wave-row[data-wave-kind='bass'] {
  color: var(--studio-amber);
}
.sample-wave-row:is([data-wave-kind='inst'], [data-wave-kind='instrumental']) {
  color: var(--studio-sample);
}
.sample-waveform {
  display: flex;
  flex-direction: column;
  position: absolute;
  inset: 14px 0 0;
  width: 100%;
  height: 28px;
  opacity: 0.8;
  pointer-events: none;
}
</style>
