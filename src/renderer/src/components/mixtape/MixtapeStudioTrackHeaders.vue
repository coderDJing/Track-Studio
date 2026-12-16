<script setup lang="ts">
import { STUDIO_INPUT_LANE } from '@shared/mixtapeSampleClips'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { useStudioAutomationRecorder } from '../../composables/mixtape/useStudioAutomationRecorder'
import type { useMixtape } from '../../composables/useMixtape'
import { FIRST_STUDIO_SAMPLE_MONITOR_LANE } from '../../composables/mixtape/mixtapeStudioWindow'
import MixtapeDeckFxMenu from './MixtapeDeckFxMenu.vue'
import MixtapeStudioTempoControls from './MixtapeStudioTempoControls.vue'
import MixtapeStudioKeyBadge from './MixtapeStudioKeyBadge.vue'
import WindowVolumeDial from '../WindowVolumeDial.vue'
import { monitorBands, monitorBandLabel } from '../../composables/mixtape/laneMonitorEq'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import {
  studioCurveKeys,
  studioToneParams
} from '../../composables/mixtape/studioTransitionControls'

import type { useStudioDeckKnobs } from '../../composables/mixtape/useStudioDeckKnobs'
import type { useStudioListening } from '../../composables/mixtape/useStudioListening'

const props = defineProps<{
  listening: ReturnType<typeof useStudioListening>
  studio: ReturnType<typeof useMixtapeStudioUi>
  knobs: ReturnType<typeof useStudioDeckKnobs>
  mix: ReturnType<typeof useMixtape>
  recorder: ReturnType<typeof useStudioAutomationRecorder>
  tempoExpanded: boolean
  tempoHeight: number
  canEditTempo: boolean
  hasTransitions: boolean
  sampleMode: boolean
  auditionActive: boolean
  hasGrid: boolean
  eqOverview: boolean
  sampleImportDisabled: boolean
}>()
const emit = defineEmits<{
  monitor: [lane: number, mode: 'solo' | 'mute']
  tempo: []
  addSample: [lane: number]
}>()
const { t } = useI18n()
const tempoHeader = ref<HTMLElement>()
watch(
  () => props.tempoExpanded,
  (expanded) => {
    if (expanded) tempoHeader.value?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  },
  { flush: 'post' }
)
const showBars = defineModel<boolean>('showBars', { required: true })
const eqLegend = studioToneParams.filter(({ id }) => id !== 'volume')
const sampleLaneIds = computed(() =>
  props.mix.display.sampleRows.value.map((index) => ({
    index,
    lane: FIRST_STUDIO_SAMPLE_MONITOR_LANE + index
  }))
)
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
const curveOptions = computed(() =>
  studioCurveKeys(true, props.mix.mixtapeMixMode.value === 'stem').map((id, i) => {
    const tone = studioToneParams.find((option) => option.id === id)
    return { id, label: i + 1 + '  ' + t(tone?.label ?? 'mixtape.studio.stemParam.' + id) }
  })
)
function changeCurve(event: Event) {
  const id = (event.target as HTMLSelectElement).value
  const choice = curveOptions.value.find((option) => option.id === id)
  if (choice) props.studio.selectStudioCurve(choice.id)
  else if (id === 'effects') props.studio.selectStudioCategory('effects')
}
function wheelCompactCurve(event: WheelEvent) {
  if (props.studio.presetBusy.value || !event.deltaY) return
  const ids = [...curveOptions.value.map((item) => item.id), 'effects']
  const current =
    props.studio.studioCategory.value === 'effects'
      ? 'effects'
      : props.studio.selectedMixParam.value
  const index = ids.indexOf(current)
  if (index < 0) return
  const next = ids[index + (event.deltaY > 0 ? 1 : -1)]
  if (!next) return
  if (next === 'effects') props.studio.selectStudioCategory('effects')
  else {
    const choice = curveOptions.value.find((option) => option.id === next)
    if (choice) props.studio.selectStudioCurve(choice.id)
  }
}
function editInput() {
  const { importLane } = props.mix.display
  importLane.value = STUDIO_INPUT_LANE
  props.studio.selectStudioPanel('samples')
}
const addLabel = (index: number) =>
  index === STUDIO_INPUT_LANE
    ? t('mixtape.studio.importInput')
    : t('mixtape.studio.addSample', { lane: index + 1 })
const monitorLabel = (index: number, mode: string, key: string) =>
  index === STUDIO_INPUT_LANE
    ? t('mixtape.studio.inputMonitor_' + mode)
    : t(key, { lane: index + 1 })
const transitionHint = computed(() =>
  t(props.sampleMode ? 'mixtape.studio.selectSampleHint' : 'mixtape.studio.editTransitionStripHint')
)
const activeTrack = computed(() => {
  const here = props.mix.playheadSec.value
  const tracks = props.mix.tracks.value
  for (let index = tracks.length - 1; index >= 0; index--) {
    if (Number(tracks[index].startSec) <= here) return tracks[index]
  }
  return undefined
})
function locateDeckTrack(trackId: string, openEditor = false) {
  props.mix.locateTrackOnTimeline(trackId)
  if (openEditor) props.studio.selectStudioPanel('track')
}
function wheelEqLegend(event: WheelEvent) {
  if (props.studio.presetBusy.value || !event.deltaY) return
  const ids = eqLegend.map((item) => item.id)
  const curIdx = ids.indexOf(props.studio.selectedMixParam.value as (typeof ids)[number])
  const nextIdx =
    curIdx < 0
      ? event.deltaY > 0
        ? 0
        : ids.length - 1
      : Math.max(0, Math.min(ids.length - 1, curIdx + (event.deltaY > 0 ? 1 : -1)))
  const target = ids[nextIdx]
  if (target) props.studio.selectStudioCurve(target)
}
function wheelDeckTrack(lane: number, event: WheelEvent) {
  if (!event.deltaY) return
  const laneItems = [...(props.mix.laneTracks.value[lane] ?? [])].sort(
    (a, b) => a.startSec - b.startSec
  )
  if (laneItems.length < 2) return
  const curId = props.recorder.slots.value[lane]?.track.id
  const curIdx = curId ? laneItems.findIndex((item) => item.track.id === curId) : -1
  const nextIdx =
    curIdx < 0
      ? 0
      : Math.max(0, Math.min(laneItems.length - 1, curIdx + (event.deltaY > 0 ? 1 : -1)))
  const next = laneItems[nextIdx]
  if (!next || next.track.id === curId) return
  props.mix.transitionAudio.seek(Number(next.startSec) || 0)
  props.mix.locateTrackOnTimeline(next.track.id)
}
function wheelActiveTrack(event: WheelEvent) {
  if (!event.deltaY) return
  const tracks = props.mix.tracks.value
  if (!tracks.length) return
  const curId = activeTrack.value?.id
  const curIdx = curId ? tracks.findIndex((item) => item.id === curId) : -1
  const nextIdx =
    curIdx < 0
      ? event.deltaY > 0
        ? 0
        : tracks.length - 1
      : Math.max(0, Math.min(tracks.length - 1, curIdx + (event.deltaY > 0 ? 1 : -1)))
  const target = tracks[nextIdx]
  if (!target || target.id === curId) return
  props.mix.transitionAudio.seek(Number(target.startSec) || 0)
  props.mix.locateTrackOnTimeline(target.id)
}
</script>

<template>
  <aside class="studio-lane-headers">
    <div class="studio-lane-summary">
      <div class="studio-lane-status">
        <bubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="studio-ruler-unit"
          :aria-pressed="hasGrid && showBars"
          :disabled="!hasGrid"
          :title="t('mixtape.studio.rulerHint')"
          @click="showBars = !showBars"
          @wheel.prevent="hasGrid && $event.deltaY && (showBars = !showBars)"
          >{{
            t(hasGrid && showBars ? 'mixtape.studio.bars' : 'mixtape.studio.time')
          }}</bubbleBoxTrigger
        >
        <bubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="studio-lane-count studio-lane-count--btn"
          data-locate-active-track
          :disabled="!activeTrack"
          :title="t('mixtape.studio.trackPosition')"
          @click="activeTrack && mix.locateTrackOnTimeline(activeTrack.id)"
          @dblclick="activeTrack && locateDeckTrack(activeTrack.id, true)"
          @wheel.prevent="wheelActiveTrack"
        >
          <strong>{{ activeTrack?.mixOrder ?? 0 }} / {{ mix.tracks.value.length }}</strong>
        </bubbleBoxTrigger>
        <MixtapeStudioKeyBadge
          v-if="activeTrack"
          :musical-key="mix.formatArrangementKey(activeTrack)"
        />
      </div>
      <select
        v-if="studio.compactCurveMenu.value"
        class="studio-compact-curve"
        :aria-label="t('mixtape.audition.curves')"
        :value="
          studio.studioCategory.value === 'effects' ? 'effects' : studio.selectedMixParam.value
        "
        :disabled="studio.presetBusy.value"
        @change="changeCurve"
        @wheel.prevent="wheelCompactCurve"
      >
        <option v-for="item in curveOptions" :key="item.id" :value="item.id">
          {{ item.label }}
        </option>
        <option value="effects">{{ t('mixtape.studio.curveEffects') }}</option>
      </select>
      <div
        v-else-if="eqOverview"
        class="studio-transition-hint studio-eq-legend"
        role="group"
        :aria-label="t('mixtape.studio.curveView.eq')"
        @wheel.prevent="wheelEqLegend"
      >
        <button
          v-for="item in eqLegend"
          :key="item.id"
          type="button"
          class="studio-eq-legend__btn"
          :data-automation-param="item.id"
          @click="studio.selectStudioCurve(item.id)"
        >
          {{ t(item.label) }}
        </button>
      </div>
      <div
        v-else-if="hasTransitions || sampleMode"
        class="studio-transition-hint"
        :class="{ 'studio-transition-hint--sample': sampleMode }"
      >
        <bubbleBoxTrigger tag="span" role="status" :title="transitionHint" only-when-overflow>{{
          transitionHint
        }}</bubbleBoxTrigger>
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
        <MixtapeDeckFxMenu
          v-if="
            recorder.slots.value[lane] &&
            !recorder.armed.value &&
            !studio.fxRecorder.active.value &&
            !auditionActive
          "
          :item="recorder.slots.value[lane]!"
          :mix="mix"
          :studio="studio"
          :label="t('mixtape.studio.deck', { letter: String.fromCharCode(65 + lane) })"
        />
        <strong v-else>{{
          t('mixtape.studio.shortDeck', { letter: String.fromCharCode(65 + lane) })
        }}</strong>
        <bubbleBoxTrigger
          tag="button"
          type="button"
          class="studio-lane-monitor studio-deck-bypass"
          wrapper-tag="span"
          shortcut="A"
          :title="t('mixtape.studio.deckBypass')"
          :aria-label="t('mixtape.studio.deckBypass')"
          :aria-pressed="listening.soloLane.value === lane && !!listening.solo.value?.dry"
          :disabled="listening.blocked.value || !listening.deckTrack(lane)"
          @click="listening.bypassDeck(lane)"
          >A</bubbleBoxTrigger
        >
        <bubbleBoxTrigger
          v-for="(control, mode) in monitorControls"
          :key="mode"
          wrapper-tag="span"
          tag="button"
          type="button"
          class="studio-lane-monitor"
          :disabled="
            mode === 'solo' &&
            listening.inOverlap.value &&
            (listening.blocked.value || !listening.deckTrack(lane))
          "
          :title="t(control.deckLabel, { lane: lane + 1 })"
          :aria-label="t(control.deckLabel, { lane: lane + 1 })"
          :aria-pressed="
            mode === 'solo'
              ? mix.laneMonitor.solo.value === lane || listening.soloLane.value === lane
              : mix.laneMonitor.muted.value.has(lane)
          "
          @click="
            mode === 'solo' && (listening.inOverlap.value || listening.soloLane.value === lane)
              ? listening.toggleDeck(lane)
              : emit('monitor', lane, mode)
          "
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path :d="control.icon" />
          </svg>
        </bubbleBoxTrigger>
      </div>
      <bubbleBoxTrigger
        v-if="recorder.slots.value[lane] && mix.mixtapeMixMode.value !== 'stem'"
        tag="button"
        type="button"
        class="deck-target"
        :data-deck-target="lane"
        :title="`${mix.resolveTrackTitle(recorder.slots.value[lane]!.track)} · ${t('mixtape.studio.deckTargetHint')}`"
        @click="locateDeckTrack(recorder.slots.value[lane]!.track.id)"
        @dblclick="locateDeckTrack(recorder.slots.value[lane]!.track.id, true)"
        @wheel.prevent="wheelDeckTrack(lane, $event)"
      >
        {{ recorder.slots.value[lane]!.track.mixOrder }} ·
        {{ mix.resolveTrackTitle(recorder.slots.value[lane]!.track) }}
      </bubbleBoxTrigger>
      <div
        v-if="recorder.armed.value"
        class="studio-deck-eq record-knobs"
        role="group"
        :aria-label="t('mixtape.studio.recordAutomation')"
      >
        <div
          v-for="param in studioToneParams"
          :key="param.id"
          class="studio-eq-band"
          @dblclick="
            recorder.playing.value &&
            recorder.slots.value[lane] &&
            !recorder.busy.value &&
            recorder.write(lane, param.id, param.id === 'volume' ? 1 : 0.5)
          "
        >
          <WindowVolumeDial
            :size="21"
            :step="0.01"
            :disabled="
              !recorder.playing.value || !recorder.slots.value[lane] || recorder.busy.value
            "
            :model-value="recorder.value(lane, param.id)"
            :value-text="recorder.label(lane, param.id)"
            :label="
              t('mixtape.studio.deck', { letter: lane === 0 ? 'A' : 'B' }) + ' · ' + t(param.label)
            "
            @update:model-value="recorder.write(lane, param.id, $event)"
          />
          <span>{{ t(param.label) }}</span>
        </div>
        <div class="studio-eq-band" data-knob="filter" @dblclick="knobs.filter.write(lane, 0.5)">
          <WindowVolumeDial
            :size="21"
            :step="0.01"
            :disabled="knobs.filter.disabled.value || !recorder.slots.value[lane]"
            :model-value="knobs.filter.value(lane)"
            :value-text="
              t('mixtape.studio.deckFilterValue', {
                value: Math.round((knobs.filter.value(lane) - 0.5) * 200)
              })
            "
            :label="
              t('mixtape.studio.deckFilter') +
              ' · ' +
              t(
                auditionActive
                  ? 'mixtape.studio.deckFilterOffline'
                  : 'mixtape.studio.deckFilterHint'
              )
            "
            @update:model-value="knobs.filter.write(lane, $event)"
          />
          <span>{{ t('mixtape.studio.deckFilter') }}</span>
        </div>
      </div>
      <div
        v-else-if="mix.mixtapeMixMode.value !== 'stem'"
        class="studio-deck-eq studio-song-knobs"
        role="group"
        :aria-label="
          t(recorder.playing.value ? 'mixtape.studio.previewKnobs' : 'mixtape.studio.editKnobs')
        "
      >
        <div
          v-for="param in studioToneParams"
          :key="param.id"
          class="studio-eq-band"
          :data-knob="param.id"
          :class="{
            'is-adjusting':
              knobs.pending.value?.param === param.id &&
              knobs.pending.value.change.id === recorder.slots.value[lane]?.track.id
          }"
          @pointerdown.capture="knobs.begin(lane, $event)"
          @dblclick="knobs.write(lane, param.id, param.id === 'volume' ? 1 : 0.5)"
        >
          <WindowVolumeDial
            :size="21"
            :step="0.01"
            :disabled="knobs.blocked.value || !recorder.slots.value[lane]"
            :model-value="knobs.value(lane, param.id)"
            :value-text="knobs.label(lane, param.id)"
            :label="
              (recorder.slots.value[lane]
                ? mix.resolveTrackTitle(recorder.slots.value[lane]!.track) + ' · '
                : '') +
              t(param.label) +
              ' · ' +
              t(
                !recorder.slots.value[lane]
                  ? 'mixtape.studio.noKnobTrack'
                  : recorder.playing.value
                    ? 'mixtape.studio.previewKnobs'
                    : 'mixtape.studio.editKnobs'
              )
            "
            @update:model-value="knobs.write(lane, param.id, $event)"
          />
          <span>{{
            knobs.pending.value?.param === param.id &&
            knobs.pending.value.change.id === recorder.slots.value[lane]?.track.id
              ? knobs.label(lane, param.id).replace(' dB', '')
              : t(param.label)
          }}</span>
        </div>
        <div class="studio-eq-band" data-knob="filter" @dblclick="knobs.filter.write(lane, 0.5)">
          <WindowVolumeDial
            :size="21"
            :step="0.01"
            :disabled="knobs.filter.disabled.value || !recorder.slots.value[lane]"
            :model-value="knobs.filter.value(lane)"
            :value-text="
              t('mixtape.studio.deckFilterValue', {
                value: Math.round((knobs.filter.value(lane) - 0.5) * 200)
              })
            "
            :label="
              t('mixtape.studio.deckFilter') +
              ' · ' +
              t(
                auditionActive
                  ? 'mixtape.studio.deckFilterOffline'
                  : 'mixtape.studio.deckFilterHint'
              )
            "
            @update:model-value="knobs.filter.write(lane, $event)"
          />
          <span>{{ t('mixtape.studio.deckFilter') }}</span>
        </div>
      </div>
      <div
        v-else
        class="studio-deck-eq"
        role="group"
        :aria-label="t('mixtape.laneEq.title', { lane: lane + 1 })"
      >
        <div
          v-for="band in monitorBands"
          :key="band"
          class="studio-eq-band"
          @dblclick="!auditionActive && mix.laneMonitor.setEq(lane, band, 0.5)"
        >
          <WindowVolumeDial
            :model-value="mix.laneMonitor.settings(lane)[band]"
            :size="25"
            :step="0.01"
            :disabled="auditionActive"
            :label="t('mixtape.laneEq.menu') + ' · ' + t('mixtape.laneNames.' + band)"
            :value-text="monitorBandLabel(mix.laneMonitor.settings(lane)[band])"
            @update:model-value="mix.laneMonitor.setEq(lane, band, $event)"
          />
          <span>{{ t('mixtape.laneNames.' + band) }}</span>
        </div>
      </div>
    </section>
    <div
      v-for="{ lane, index } in sampleLaneIds"
      :key="lane"
      :data-lane="index"
      :style="{ height: mix.display.sampleHeight(index) }"
      class="studio-lane-header studio-sample-header studio-lane-label"
    >
      <bubbleBoxTrigger
        v-if="index === STUDIO_INPUT_LANE"
        tag="button"
        class="input-lane-button"
        type="button"
        :title="t('mixtape.studio.inputHint')"
        @click="editInput"
        >{{ t('mixtape.studio.inputLane') }}</bubbleBoxTrigger
      >
      <bubbleBoxTrigger
        v-else
        tag="strong"
        :title="t('mixtape.studio.sampleLane', { lane: index + 1 })"
        only-when-overflow
        >{{ t('mixtape.studio.sampleLane', { lane: index + 1 }) }}</bubbleBoxTrigger
      >
      <bubbleBoxTrigger
        wrapper-tag="span"
        tag="button"
        type="button"
        class="studio-add-sample"
        :title="addLabel(index)"
        :aria-label="addLabel(index)"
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
        :title="monitorLabel(index, mode, control.sampleLabel)"
        :aria-label="monitorLabel(index, mode, control.sampleLabel)"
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
    <div
      ref="tempoHeader"
      class="studio-lane-header studio-tempo-header"
      :style="{ height: tempoHeight + 'px' }"
      @dblclick="canEditTempo && emit('tempo')"
    >
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        :title="
          t(
            studio.tempoLane.mode.value === 'manual'
              ? 'mixtape.studio.tempoLineHint'
              : 'mixtape.studio.tempoLane'
          )
        "
        class="studio-tempo-expand"
        type="button"
        :aria-expanded="tempoExpanded"
        :disabled="!canEditTempo"
        @click="emit('tempo')"
      >
        {{ t('mixtape.studio.tempoLane') }}
      </bubbleBoxTrigger>
      <MixtapeStudioTempoControls
        :lane="studio.tempoLane"
        :expanded="tempoExpanded"
        @expand="!tempoExpanded && emit('tempo')"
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
.studio-lane-count--btn {
  padding: 1px 4px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.studio-lane-count--btn:enabled:hover {
  background: var(--hover);
}
.studio-lane-count--btn:disabled {
  cursor: default;
  opacity: 0.6;
}
.studio-ruler-unit {
  padding: 1px 6px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.studio-ruler-unit:disabled {
  opacity: 0.55;
  pointer-events: none;
}
.studio-transition-hint {
  justify-content: space-between;
  height: var(--studio-transition-height);
  background: var(--bg-elev);
  box-shadow: inset 0 -1px var(--border);
  color: var(--text);
}
.input-lane-button {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  background: transparent;
  color: var(--accent-text);
  border: none;
  cursor: pointer;
  font: inherit;
  text-align: start;
}
.input-lane-button:hover {
  background: var(--hover);
}
.studio-compact-curve {
  box-sizing: border-box;
  width: 100%;
  height: var(--studio-transition-height);
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--border);
  border-inline-start: 2px solid var(--studio-amber);
  font: inherit;
  padding-inline: 4px;
}
.studio-compact-curve:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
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
.studio-eq-legend span,
.studio-eq-legend__btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.studio-eq-legend__btn {
  padding: 1px 4px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.studio-eq-legend__btn:hover {
  background: var(--hover);
}
.studio-eq-legend span::before,
.studio-eq-legend__btn::before {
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
  container-type: size;
}
.deck-target {
  display: block;
  width: 100%;
  padding: 0 2px;
  border: none;
  border-radius: 3px;
  background: transparent;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
  line-height: 16px;
  margin-top: 3px;
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.deck-target:hover {
  color: var(--text);
  background: var(--hover);
}
.deck-target:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
@container (max-height: 84px) {
  .deck-target {
    display: none;
  }
}
.studio-deck-eq {
  display: flex;
  justify-content: space-between;
  gap: 2px;
  margin-inline: -3px;
  margin-top: 8px;
}
.studio-song-knobs .studio-eq-band {
  min-width: 0;
}
.studio-song-knobs .is-adjusting {
  color: var(--studio-amber);
}
.studio-deck-bypass {
  font: inherit;
  font-size: 11px;
}
.studio-eq-band {
  flex: 1;
  min-width: 0;
  display: grid;
  justify-items: center;
  gap: 2px;
  color: var(--text-secondary);
  font-size: 9px;
  line-height: 11px;
  letter-spacing: -0.02em;
  white-space: nowrap;
}
@container (max-height: 60px) {
  .studio-deck-eq {
    margin-top: 2px;
  }
  .studio-eq-band > span:last-child {
    display: none;
  }
}
@container (max-height: 45px) {
  .studio-deck-eq {
    display: none;
  }
}
@container (min-height: 34px) and (max-height: 60px) {
  .record-knobs .studio-eq-band {
    gap: 0;
  }
  .record-knobs .studio-eq-band > span:last-child,
  .studio-song-knobs .studio-eq-band > span:last-child {
    display: block;
    font-size: 9px;
    line-height: 10px;
  }
}
@container (max-height: 45px) {
  .studio-deck-header:has(.record-knobs) .studio-lane-label {
    display: none;
  }
  .record-knobs {
    display: flex;
    margin-top: 0;
  }
}
.record-knobs .studio-eq-band {
  min-width: 0;
  color: var(--studio-amber);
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
.studio-tempo-header:has(.tempo-modes) {
  flex-wrap: wrap;
  padding: 3px 5px;
  align-content: space-between;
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
.studio-sample-header :deep(button),
.studio-lane-label :deep(.studio-lane-monitor) {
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
@media (max-width: 920px) {
  .studio-lane-header {
    padding-inline: 4px;
  }
  .studio-lane-label {
    gap: 2px;
  }
  .studio-sample-header :deep(button),
  .studio-lane-label :deep(.studio-lane-monitor) {
    width: 19px;
  }
  .studio-lane-label strong,
  .studio-transition-hint span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
</style>
