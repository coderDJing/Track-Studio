<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { useMixtape } from '../../composables/useMixtape'
import { FIRST_STUDIO_SAMPLE_MONITOR_LANE } from '../../composables/mixtape/mixtapeStudioWindow'
import MixtapeStudioTempoControls from './MixtapeStudioTempoControls.vue'
import MixtapeStudioKeyBadge from './MixtapeStudioKeyBadge.vue'
import type { useMixtapePageUi } from '../../composables/mixtape/useMixtapePageUi'
import { studioToneParams } from '../../composables/mixtape/studioTransitionControls'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  tempoExpanded: boolean
  tempoHeight: number
  canEditTempo: boolean
  hasTransitions: boolean
  sampleMode: boolean
  eqOverview: boolean
  sampleImportDisabled: boolean
  recordTempoEdit: ReturnType<typeof useMixtapePageUi>['pushExternalUndoStep']
}>()
const emit = defineEmits<{
  monitor: [lane: number, mode: 'solo' | 'mute']
  tempo: []
  addSample: [lane: number]
}>()
const { t } = useI18n()
const eqLegend = studioToneParams.filter(({ id }) => id !== 'volume')
const sampleLaneIds = [FIRST_STUDIO_SAMPLE_MONITOR_LANE, FIRST_STUDIO_SAMPLE_MONITOR_LANE + 1]
const monitorControls = {
  solo: {
    deckLabel: 'mixtape.soloLane',
    sampleLabel: 'mixtape.studio.sampleSolo',
    icon: 'M3 14v-2a9 9 0 0 1 18 0v2M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM21 14h-3a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2z'
  },
  mute: {
    deckLabel: 'mixtape.muteLane',
    sampleLabel: 'mixtape.studio.sampleMute',
    icon: 'M12 5 6.5 9H3v6h3.5l5.5 4zM16 9l5 6m0-6-5 6'
  }
} as const
const activeTrack = computed(() => {
  const here = props.mix.playheadSec.value
  const tracks = props.mix.tracks.value
  for (let index = tracks.length - 1; index >= 0; index--) {
    if (Number(tracks[index].startSec) <= here) return tracks[index]
  }
})
</script>

<template>
  <aside class="studio-lane-headers">
    <div class="studio-lane-summary">
      <div class="studio-lane-status">
        <span class="studio-lane-count">
          {{ t('mixtape.studio.trackPosition') }}
          <strong>{{ activeTrack?.mixOrder ?? 0 }} / {{ mix.tracks.value.length }}</strong>
        </span>
        <MixtapeStudioKeyBadge
          v-if="activeTrack"
          :musical-key="mix.formatArrangementKey(activeTrack)"
        />
      </div>
      <div
        v-if="eqOverview"
        class="studio-transition-hint studio-eq-legend"
        :aria-label="t('mixtape.studio.curveView.eq')"
      >
        <span v-for="item in eqLegend" :key="item.id" :data-automation-param="item.id">
          {{ t(item.label) }}
        </span>
      </div>
      <div
        v-else-if="hasTransitions || sampleMode"
        class="studio-transition-hint"
        :class="{ 'studio-transition-hint--sample': sampleMode }"
      >
        <span role="status">{{
          t(
            sampleMode
              ? 'mixtape.studio.selectSampleHint'
              : 'mixtape.studio.editTransitionStripHint'
          )
        }}</span>
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6h8M7 3l3 3-3 3" /></svg>
      </div>
    </div>
    <section
      v-for="lane in mix.laneIndices.value"
      :key="lane"
      class="studio-lane-header studio-deck-header"
      :class="{ 'studio-deck-header--b': lane === 1 }"
      :style="{ height: mix.laneHeight.value + 2 + 'px' }"
    >
      <div class="studio-lane-label">
        <strong>{{ t('mixtape.studio.deck', { letter: lane === 0 ? 'A' : 'B' }) }}</strong>
        <bubbleBoxTrigger
          v-for="(control, mode) in monitorControls"
          :key="mode"
          wrapper-tag="span"
          tag="button"
          type="button"
          class="studio-lane-monitor"
          :title="t(control.deckLabel, { lane: lane + 1 })"
          :aria-label="t(control.deckLabel, { lane: lane + 1 })"
          :aria-pressed="
            mode === 'solo'
              ? mix.laneMonitor.solo.value === lane
              : mix.laneMonitor.muted.value.has(lane)
          "
          @click="emit('monitor', lane, mode)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path :d="control.icon" />
          </svg>
        </bubbleBoxTrigger>
      </div>
    </section>
    <div
      v-for="(lane, index) in sampleLaneIds"
      :key="lane"
      class="studio-lane-header studio-sample-header studio-lane-label"
    >
      <strong>{{ t('mixtape.studio.sampleLane', { lane: index + 1 }) }}</strong>
      <bubbleBoxTrigger
        wrapper-tag="span"
        tag="button"
        type="button"
        class="studio-add-sample"
        :title="t('mixtape.studio.addSample', { lane: index + 1 })"
        :aria-label="t('mixtape.studio.addSample', { lane: index + 1 })"
        :disabled="sampleImportDisabled"
        @click="emit('addSample', index)"
        >＋</bubbleBoxTrigger
      >
      <bubbleBoxTrigger
        v-for="(control, mode) in monitorControls"
        :key="mode"
        wrapper-tag="span"
        tag="button"
        type="button"
        class="studio-lane-monitor"
        :title="t(control.sampleLabel, { lane: index + 1 })"
        :aria-label="t(control.sampleLabel, { lane: index + 1 })"
        :aria-pressed="
          mode === 'solo'
            ? mix.laneMonitor.solo.value === lane
            : mix.laneMonitor.muted.value.has(lane)
        "
        :disabled="mode === 'mute' && mix.outputRunning.value"
        @click="emit('monitor', lane, mode)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path :d="control.icon" />
        </svg>
      </bubbleBoxTrigger>
    </div>
    <div class="studio-lane-header studio-tempo-header" :style="{ height: tempoHeight + 'px' }">
      <button
        class="studio-tempo-expand"
        type="button"
        :aria-expanded="tempoExpanded"
        :disabled="!canEditTempo"
        @click="emit('tempo')"
      >
        {{ t('mixtape.studio.tempoLane') }}
      </button>
      <MixtapeStudioTempoControls
        :mix="mix"
        :record="recordTempoEdit"
        :disabled="!canEditTempo || mix.outputRunning.value"
      />
    </div>
  </aside>
</template>

<style scoped>
.studio-lane-headers {
  position: absolute;
  inset: 0 auto 0 0;
  width: var(--studio-header-width);
  padding-right: var(--studio-header-gap);
  display: flex;
  flex-direction: column;
  gap: var(--studio-lane-gap);
  box-sizing: border-box;
  background: var(--bg-chrome);
  color: var(--text);
}
.studio-lane-summary {
  box-sizing: border-box;
  height: calc(
    var(--studio-overview-height) + var(--studio-ruler-height) + var(--studio-transition-height) +
      var(--studio-row-inset) - var(--studio-lane-gap)
  );
  padding-top: var(--studio-overview-height);
  flex: none;
  color: var(--text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.studio-lane-status,
.studio-transition-hint {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  padding-inline: 8px;
}
.studio-lane-status {
  height: var(--studio-ruler-height);
  gap: 5px;
  font-size: 10px;
}
.studio-lane-summary strong {
  color: var(--text);
  font-size: 11px;
}
.studio-lane-count {
  display: flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}
.studio-transition-hint {
  justify-content: space-between;
  height: var(--studio-transition-height);
  background: var(--bg-elev);
  box-shadow: inset 0 -1px var(--border);
  color: var(--text);
}
.studio-transition-hint svg {
  flex: none;
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.studio-transition-hint--sample {
  background: color-mix(in srgb, var(--studio-amber) 15%, var(--bg-elev));
}
.studio-eq-legend span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.studio-eq-legend span::before {
  width: 8px;
  height: 2px;
  border-radius: 1px;
  background: var(--studio-automation-color);
  content: '';
}
.studio-lane-header {
  box-sizing: border-box;
  flex: none;
  padding: 6px 8px;
  min-width: 0;
  border: 1px solid var(--border);
  border-inline-start: 3px solid var(--studio-lane-color);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text);
  font-size: 12px;
}
.studio-deck-header {
  --studio-lane-color: var(--studio-deck-a);
}
.studio-deck-header--b {
  --studio-lane-color: var(--studio-deck-b);
}
.studio-sample-header {
  --studio-lane-color: var(--studio-sample);
  height: var(--studio-sample-height);
  display: flex;
  align-items: center;
}
.studio-tempo-header {
  --studio-lane-color: var(--studio-amber);
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: calc(var(--studio-tempo-gap) - var(--studio-lane-gap));
}
.studio-tempo-expand {
  border: 0;
  padding: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.studio-tempo-expand:disabled {
  opacity: 0.55;
  cursor: default;
}
.studio-lane-label {
  display: flex;
  align-items: center;
  gap: 4px;
}
.studio-lane-label strong {
  flex: 1;
  font-weight: 600;
  white-space: nowrap;
}
.studio-lane-label :deep(button) {
  width: 22px;
  height: 20px;
  padding: 0;
  color: var(--text-secondary);
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  cursor: pointer;
}
.studio-lane-label :deep(.studio-lane-monitor) {
  display: grid;
  place-items: center;
}
.studio-lane-monitor svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.studio-lane-label :deep(.studio-lane-monitor:enabled:hover),
.studio-lane-label :deep(.studio-lane-monitor[aria-pressed='true']) {
  color: var(--text);
}
.studio-lane-label :deep(.studio-lane-monitor[aria-pressed='true']) {
  border-color: var(--studio-lane-color);
  background: color-mix(in srgb, var(--studio-lane-color) 20%, var(--bg));
}
.studio-lane-label :deep(.studio-lane-monitor:disabled) {
  cursor: default;
  opacity: 0.55;
}
</style>
