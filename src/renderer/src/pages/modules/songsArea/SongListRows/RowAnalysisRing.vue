<script setup lang="ts">
import { computed } from 'vue'
import {
  DYNAMIC_GRID_PHASE_LABEL_KEYS,
  type DynamicGridPublicProgress
} from '@shared/dynamicGridProgress'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import type { ISongInfo } from '../../../../../../types/globals'
import {
  getSongAnalysisDynamicGrid,
  getSongAnalysisProgress
} from '../composables/useKeyAnalysisProgress'

const props = defineProps<{
  song?: ISongInfo
  progress?: number | null
  dynamicGrid?: DynamicGridPublicProgress | null
}>()

const resolvedProgress = computed(() =>
  props.song ? getSongAnalysisProgress(props.song) : (props.progress ?? null)
)
const resolvedDynamicGrid = computed(() =>
  props.song ? getSongAnalysisDynamicGrid(props.song) : (props.dynamicGrid ?? null)
)

const safeProgress = computed(() => {
  if (resolvedProgress.value == null) return null
  return Math.min(100, Math.max(0, Math.round(resolvedProgress.value)))
})

const phaseLabel = computed(() =>
  resolvedDynamicGrid.value ? t(DYNAMIC_GRID_PHASE_LABEL_KEYS[resolvedDynamicGrid.value.phase]) : ''
)

const windowText = computed(() => {
  const grid = resolvedDynamicGrid.value
  if (
    !grid ||
    typeof grid.completedWindows !== 'number' ||
    typeof grid.totalWindows !== 'number' ||
    grid.totalWindows <= 0
  ) {
    return ''
  }
  return t('tracks.dynamicAnalysisWindowProgress', {
    completed: grid.completedWindows,
    total: grid.totalWindows
  })
})

const tooltip = computed(() =>
  [`${t('tracks.waveformAnalyzing')} ${safeProgress.value}%`, phaseLabel.value, windowText.value]
    .filter(Boolean)
    .join(' · ')
)
</script>

<template>
  <bubbleBoxTrigger
    v-if="safeProgress != null"
    tag="span"
    class="row-analysis-ring"
    role="progressbar"
    :aria-label="t('tracks.waveformAnalyzing')"
    :aria-valuenow="safeProgress"
    :title="tooltip"
  >
    <svg viewBox="0 0 16 16" fill="none" stroke-width="2" aria-hidden="true">
      <circle class="ring-track" cx="8" cy="8" r="6" />
      <circle
        class="ring-progress"
        cx="8"
        cy="8"
        r="6"
        pathLength="100"
        stroke="currentColor"
        stroke-linecap="round"
        stroke-dasharray="100"
        :stroke-dashoffset="100 - safeProgress"
        transform="rotate(-90 8 8)"
      />
    </svg>
  </bubbleBoxTrigger>
</template>

<style lang="scss" scoped>
.row-analysis-ring {
  display: inline-flex;
  flex: none;
  order: -2;
  width: 16px;
  height: 16px;
  color: var(--accent-text);
}

.ring-track {
  stroke: var(--text-weak);
  opacity: 0.35;
}

@media (prefers-reduced-motion: no-preference) {
  .ring-progress {
    transition: stroke-dashoffset 180ms linear;
    animation: analysis-pulse 2s ease-in-out infinite;
  }

  @keyframes analysis-pulse {
    50% {
      opacity: 0.72;
    }
  }
}
</style>
