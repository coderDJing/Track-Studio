<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  DEFAULT_INPUT_DUCK_DB,
  STUDIO_INPUT_LANE,
  STUDIO_SAMPLE_LANE_LIMIT,
  type ArrangementChanges
} from '@shared/mixtapeSampleClips'
import { formatPlayerTime, formatTransitionTime } from '@shared/playerTime'
import {
  DUCK_DB_STEPS,
  filterStudioDockSamples,
  stepSampleDuckDb,
  type StudioDockSampleRow
} from '../../composables/mixtape/studioDockSamples'
import { planVoiceoverAutoFit } from '../../composables/mixtape/studioVoiceoverFit'
import { zoomToTimelineRange } from '../../composables/mixtape/timelineRangeZoom'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapePageUi } from '../../composables/mixtape/useMixtapePageUi'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import MixtapeBuiltinSfxStrip from './MixtapeBuiltinSfxStrip.vue'
import MixtapeStudioFxEditor from './MixtapeStudioFxEditor.vue'
import MixtapeVstRack from './MixtapeVstRack.vue'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  ui: ReturnType<typeof useMixtapePageUi>
  studio: ReturnType<typeof useMixtapeStudioUi>
  samples: StudioDockSampleRow[]
  sampleImportDisabled: boolean
  commit?: (change: ArrangementChanges) => Promise<boolean>
}>()

const emit = defineEmits<{
  addSample: [lane: number]
}>()

const { t } = useI18n()
const clipFx = props.studio.sampleFx.state
const clipRack = props.studio.sampleFx.vst
const clipPlugins = clipRack.visible
const { importLane, showInput } = props.mix.display
const { selectedMixParam } = props.ui
const { selectStudioPanel, openStudioSample, hasStudioSampleSource: sampleSource } = props.studio

const sampleSearch = ref('')
const filteredSamples = computed(() =>
  filterStudioDockSamples(props.samples, sampleSearch.value, (kind) =>
    t('mixtape.sampleSources.' + kind)
  )
)

const sampleCount = computed(() =>
  Math.max(props.mix.display.sampleLaneCount.value, props.mix.display.requiredSampleLanes.value)
)
watch(sampleCount, (count) => {
  if (importLane.value !== STUDIO_INPUT_LANE && importLane.value >= count)
    importLane.value = count - 1
})

function revealRow(index: number) {
  void nextTick(() =>
    document
      .querySelector<HTMLElement>('.studio-sample-header[data-lane="' + index + '"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  )
}

function selectInput() {
  showInput.value = true
  importLane.value = STUDIO_INPUT_LANE
  revealRow(STUDIO_INPUT_LANE)
}

function addLane() {
  if (sampleCount.value >= STUDIO_SAMPLE_LANE_LIMIT) return
  const index = sampleCount.value
  props.mix.display.setSampleCount(index + 1)
  importLane.value = index
  revealRow(index)
}

function revealSample(start: number, end: number, lane?: number) {
  if (lane !== undefined) {
    if (lane === STUDIO_INPUT_LANE) showInput.value = true
    importLane.value = lane
    revealRow(lane)
  }
  props.mix.suspendFollowPlayhead()
  void zoomToTimelineRange(props.mix, start, end, 0.65)
}

function zoomToSample(sample: { start: number; end: number; lane?: number }) {
  if (sample.lane !== undefined) revealRow(sample.lane)
  props.mix.suspendFollowPlayhead()
  if (sample.end > sample.start) {
    void zoomToTimelineRange(props.mix, sample.start, sample.end, 0.72)
  } else {
    revealSample(sample.start, sample.end, sample.lane)
  }
}

function switchSampleFx(id: string) {
  const sample = props.samples.find((s) => s.id === id)
  if (!sample) return
  revealSample(sample.start, sample.end, sample.lane)
  props.studio.sampleFx.open(id)
}

function moveSampleToPlayhead(id: string) {
  if (props.ui.sampleClipProps.value.busy || props.mix.outputRunning.value) return
  const clip = props.mix.sampleClips.clips.value.find((c) => c.id === id)
  if (!clip) return
  const targetSec = Math.max(0, Number(props.mix.playheadSec.value.toFixed(4)))
  if (Math.abs(clip.startSec - targetSec) < 0.01) return
  props.ui.sampleClipProps.value.onUpdate({ ...clip, startSec: targetSec })
}

function duplicateSampleAtPlayhead(id: string) {
  if (props.ui.sampleClipProps.value.busy || props.mix.outputRunning.value) return
  const clip = props.mix.sampleClips.clips.value.find((c) => c.id === id)
  if (!clip) return
  const targetSec = Math.max(0, Number(props.mix.playheadSec.value.toFixed(4)))
  void props.ui.saveSampleClip({
    ...JSON.parse(JSON.stringify(clip)),
    id: crypto.randomUUID(),
    startSec: targetSec
  })
}

async function autoFitSampleVoiceover(id: string) {
  if (
    !props.commit ||
    props.ui.sampleClipProps.value.busy ||
    props.mix.outputRunning.value ||
    props.studio.inputRecorder.active.value
  )
    return
  const plan = planVoiceoverAutoFit({
    clipId: id,
    rows: props.mix.laneTracks.value.flat(),
    clips: props.mix.sampleClips.clips.value,
    rawClips: props.mix.sampleClips.rawClips.value,
    durationOf: props.mix.resolveTrackDurationSeconds,
    sourceDurationOf: props.mix.resolveTrackSourceDurationSeconds,
    snapSec: props.ui.sampleClipProps.value.snapSec
  })
  if (!plan) {
    props.ui.showToast(t('mixtape.studio.voiceoverAutoFitNone'))
    return
  }
  props.ui.audition.close()
  if (await props.commit(plan.change)) {
    revealSample(plan.voiceStartSec, plan.voiceEndSec, STUDIO_INPUT_LANE)
    props.ui.showToast(
      t('mixtape.studio.voiceoverAutoFitDone', {
        sec: plan.pushedSec.toFixed(1),
        duck: plan.duckDb
      })
    )
  }
}

function changeDuck(id: string, event: Event) {
  const item = props.mix.sampleClips.clips.value.find((c) => c.id === id)
  if (!item || item.laneIndex !== STUDIO_INPUT_LANE) return
  props.ui.sampleClipProps.value.onUpdate({
    ...item,
    duckDb: Number((event.target as HTMLSelectElement).value)
  })
}

function wheelDuck(id: string, event: WheelEvent) {
  if (props.ui.sampleClipProps.value.busy || !event.deltaY) return
  const item = props.mix.sampleClips.clips.value.find((c) => c.id === id)
  if (!item || item.laneIndex !== STUDIO_INPUT_LANE) return
  const next = stepSampleDuckDb(item.duckDb ?? DEFAULT_INPUT_DUCK_DB, event.deltaY > 0 ? 1 : -1)
  if (next !== null) {
    props.ui.sampleClipProps.value.onUpdate({ ...item, duckDb: next })
  }
}

function wheelSampleFxClip(event: WheelEvent) {
  if (props.studio.fxRecorder.active.value || clipFx.value?.controls.busy || !event.deltaY) return
  const list = props.samples
  const index = list.findIndex((item) => item.id === clipFx.value?.id)
  if (index < 0) return
  const next = list[index + (event.deltaY > 0 ? 1 : -1)]
  if (next) switchSampleFx(next.id)
}

function wheelSampleFxBlock(event: WheelEvent) {
  const fx = clipFx.value
  if (!fx || props.studio.fxRecorder.active.value || fx.controls.busy || !event.deltaY) return
  const index = fx.strips.findIndex((strip) => strip.key === fx.selectedKey)
  if (index < 0) return
  const next = fx.strips[index + (event.deltaY > 0 ? 1 : -1)]
  if (next) fx.choose(next.key)
}

function wheelImportLane(event: WheelEvent) {
  if (!event.deltaY) return
  const choices = Array.from({ length: sampleCount.value }, (_, i) => i)
  if (showInput.value) choices.push(STUDIO_INPUT_LANE)
  const index = choices.indexOf(importLane.value)
  if (index < 0) return
  const next = choices[index + (event.deltaY > 0 ? 1 : -1)]
  if (next !== undefined) {
    importLane.value = next
    revealRow(next)
  }
}

function onSampleSearchKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Enter') {
    event.preventDefault()
    ;(event.currentTarget as HTMLElement | null)?.blur()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    if (sampleSearch.value) sampleSearch.value = ''
    else (event.currentTarget as HTMLElement | null)?.blur()
  } else if (event.key === 'ArrowDown' && !event.altKey && !event.ctrlKey && !event.metaKey) {
    const firstRow = document.querySelector<HTMLButtonElement>(
      '.sample-list .studio-sample-row > button:first-child'
    )
    if (firstRow) {
      event.preventDefault()
      firstRow.focus({ preventScroll: true })
    }
  }
}

function onSampleFxBarKeydown(event: KeyboardEvent) {
  const fx = clipFx.value
  if (!fx) return
  if (event.key === 'Escape') {
    if (!props.studio.fxRecorder.active.value && !fx.controls.busy) {
      event.preventDefault()
      event.stopPropagation()
      props.studio.sampleFx.close()
    }
    return
  }
  if (props.studio.fxRecorder.active.value || fx.controls.busy || event.ctrlKey || event.metaKey)
    return
  if (
    event.target instanceof HTMLElement &&
    event.target.closest('select, input, textarea, [contenteditable="true"]')
  )
    return
  const forward = event.code === 'BracketRight' || event.key === ']'
  const backward = event.code === 'BracketLeft' || event.key === '['
  if (event.altKey && !clipPlugins.value && (forward || backward)) {
    const idx = fx.strips.findIndex((strip) => strip.key === fx.selectedKey)
    const next = fx.strips[idx + (forward ? 1 : -1)]
    if (idx >= 0 && next) {
      event.preventDefault()
      fx.choose(next.key)
    }
    return
  }
  if (event.altKey || event.shiftKey || event.repeat) return
  if (forward || backward) {
    const list = props.samples
    const idx = list.findIndex((item) => item.id === fx.id)
    const next = list[idx + (forward ? 1 : -1)]
    if (idx >= 0 && next) {
      event.preventDefault()
      switchSampleFx(next.id)
    }
  } else if (event.code === 'KeyV') {
    event.preventDefault()
    clipPlugins.value = !clipPlugins.value
  } else if (!clipPlugins.value && (event.code === 'KeyA' || event.key === '+')) {
    event.preventDefault()
    fx.insert(fx.controls.selected, props.mix.playheadSec.value, undefined, 4, true)
  }
}

function playSampleFromStart(start: number) {
  props.mix.transitionAudio.seek(start)
  if (!props.mix.transportPlaying.value) void props.mix.handleTransportToggle()
}

function handleSampleRowKeydown(
  sample: { id: string; start: number; end: number; lane?: number },
  event: KeyboardEvent
) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (event.key === '/') {
    const searchEl = document.querySelector<HTMLInputElement>('[data-sample-search]')
    if (searchEl) {
      event.preventDefault()
      event.stopPropagation()
      searchEl.focus({ preventScroll: true })
      searchEl.select()
    }
    return
  }
  if (
    event.key === 'ArrowDown' ||
    event.key === 'ArrowUp' ||
    event.key === 'PageDown' ||
    event.key === 'PageUp' ||
    event.key === 'Home' ||
    event.key === 'End' ||
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    const listEl = (event.currentTarget as HTMLElement | null)?.closest('.sample-list')
    const rows = [
      ...(listEl?.querySelectorAll<HTMLButtonElement>('.studio-sample-row > button:first-child') ??
        [])
    ]
    const idx = rows.indexOf(event.currentTarget as HTMLButtonElement)
    if (idx >= 0 && rows.length > 1) {
      event.preventDefault()
      event.stopPropagation()
      const forward =
        event.key === 'ArrowDown' ||
        event.key === 'PageDown' ||
        event.code === 'BracketRight' ||
        event.key === ']'
      const stride = event.key === 'PageUp' || event.key === 'PageDown' ? 6 : 1
      const targetIdx =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? rows.length - 1
            : event.key === 'PageUp' || event.key === 'PageDown'
              ? Math.max(0, Math.min(rows.length - 1, idx + (forward ? stride : -stride)))
              : (idx + (forward ? 1 : -1) + rows.length) % rows.length
      rows[targetIdx]?.focus({ preventScroll: true })
      rows[targetIdx]?.scrollIntoView({ block: 'nearest' })
    }
    return
  }
  if (event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    playSampleFromStart(sample.start)
  } else if (event.key === 'z' || event.key === 'Z') {
    event.preventDefault()
    event.stopPropagation()
    zoomToSample(sample)
  } else if (event.key === 'm' || event.key === 'M') {
    event.preventDefault()
    event.stopPropagation()
    moveSampleToPlayhead(sample.id)
  } else if (event.key === 'd' || event.key === 'D') {
    event.preventDefault()
    event.stopPropagation()
    duplicateSampleAtPlayhead(sample.id)
  } else if (event.key === 'a' || event.key === 'A') {
    event.preventDefault()
    event.stopPropagation()
    void autoFitSampleVoiceover(sample.id)
  } else if (event.key === 'f' || event.key === 'F' || event.key === 'e' || event.key === 'E') {
    event.preventDefault()
    event.stopPropagation()
    switchSampleFx(sample.id)
  } else if (
    (event.key === 'Delete' || event.key === 'Backspace') &&
    !props.ui.sampleClipProps.value.busy &&
    !props.mix.outputRunning.value
  ) {
    event.preventDefault()
    event.stopPropagation()
    props.ui.sampleClipProps.value.onRemove(sample.id)
  }
}
</script>

<template>
  <template v-if="clipFx">
    <div class="sample-fx-bar" @keydown="onSampleFxBarKeydown">
      <button
        type="button"
        data-close-sample-fx
        :disabled="studio.fxRecorder.active.value || clipFx.controls.busy"
        @click="studio.sampleFx.close"
      >
        ‹ {{ t('mixtape.studio.sampleFxBack') }}
      </button>
      <select
        :aria-label="t('mixtape.studio.sampleFx')"
        :disabled="studio.fxRecorder.active.value || clipFx.controls.busy"
        :value="clipFx.id"
        @change="switchSampleFx(($event.target as HTMLSelectElement).value)"
        @wheel.prevent="wheelSampleFxClip"
      >
        <option v-for="sample in samples" :key="sample.id" :value="sample.id">
          {{ formatPlayerTime(sample.start) }} · {{ sample.name }}
        </option>
      </select>
      <span>{{ formatPlayerTime(clipFx.grid.end - clipFx.grid.start) }}</span>
      <select
        v-if="!clipPlugins && clipFx.strips.length > 1"
        data-sample-block-select
        :aria-label="t('mixtape.studio.selectSampleBlock')"
        :disabled="studio.fxRecorder.active.value || clipFx.controls.busy"
        :value="clipFx.selectedKey"
        @change="clipFx.choose(($event.target as HTMLSelectElement).value)"
        @wheel.prevent="wheelSampleFxBlock"
      >
        <option v-for="(strip, index) in clipFx.strips" :key="strip.key" :value="strip.key">
          {{ index + 1 }} · {{ formatTransitionTime(strip.at) }} ·
          {{ t('mixtape.studio.transitionEffects.' + strip.control.selected) }}
        </option>
      </select>
      <BubbleBoxTrigger
        v-if="!clipPlugins"
        wrapper-tag="span"
        tag="button"
        type="button"
        data-sample-block-add
        :title="t('mixtape.studio.addSampleBlockHint')"
        :disabled="studio.fxRecorder.active.value || clipFx.controls.busy"
        @click="clipFx.insert(clipFx.controls.selected, mix.playheadSec.value, undefined, 4, true)"
      >
        ＋ {{ t('mixtape.studio.addBlock') }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        type="button"
        wrapper-tag="span"
        data-sample-vst
        :title="t('mixtape.studio.vstClipHint')"
        :aria-pressed="clipPlugins"
        :disabled="studio.fxRecorder.active.value || clipFx.controls.busy"
        @click="clipPlugins = !clipPlugins"
      >
        VST3<template v-if="clipRack.usedSlots.value"> · {{ clipRack.usedSlots.value }}</template>
      </BubbleBoxTrigger>
    </div>
    <div v-if="clipPlugins" class="clip-inserts">
      <MixtapeVstRack :key="clipFx.id" :v="clipRack" :mix="mix" />
    </div>
    <MixtapeStudioFxEditor
      v-else
      :key="clipFx.id"
      :block-id="clipFx.selectedKey"
      :transport="mix"
      :rack="clipRack"
      :row="clipFx.grid"
      :fx="clipFx.controls"
      :source-duration-of="mix.resolveTrackSourceDurationSeconds"
    />
  </template>
  <template v-else>
    <div class="sample-actions">
      <select
        v-model.number="importLane"
        :aria-label="t('mixtape.studio.sampleTarget')"
        @change="revealRow(importLane)"
        @wheel.prevent="wheelImportLane"
      >
        <option v-for="n in sampleCount" :key="n" :value="n - 1">
          {{ t('mixtape.studio.sampleLane', { lane: n }) }}
        </option>
        <option v-if="showInput" :value="STUDIO_INPUT_LANE">
          {{ t('mixtape.studio.inputLane') }}
        </option>
      </select>
      <button type="button" :disabled="sampleImportDisabled" @click="emit('addSample', importLane)">
        {{
          importLane === STUDIO_INPUT_LANE
            ? t('mixtape.studio.importInput')
            : t('mixtape.studio.addSample', { lane: importLane + 1 })
        }}
      </button>
      <BubbleBoxTrigger
        tag="button"
        type="button"
        wrapper-tag="span"
        class="studio-add-row"
        :title="t('mixtape.studio.sampleCountHint', { count: STUDIO_SAMPLE_LANE_LIMIT })"
        :disabled="sampleCount >= STUDIO_SAMPLE_LANE_LIMIT"
        @click="addLane"
      >
        ＋ {{ t('mixtape.studio.addSampleLane') }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        type="button"
        class="select-input"
        :aria-pressed="importLane === STUDIO_INPUT_LANE"
        :title="t('mixtape.studio.inputHint')"
        @click="selectInput"
        >{{ t('mixtape.studio.inputLane') }}</BubbleBoxTrigger
      >
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        :disabled="!sampleSource"
        :aria-pressed="selectedMixParam === 'sample'"
        :title="t(sampleSource ? 'mixtape.sampleSelectionHint' : 'mixtape.studio.sampleEmpty')"
        @click="selectedMixParam === 'sample' ? selectStudioPanel('samples') : openStudioSample()"
      >
        {{ t('mixtape.studio.selectSample') }}
      </BubbleBoxTrigger>
      <input
        v-if="samples.length >= 4"
        v-model="sampleSearch"
        type="search"
        class="sample-search-input"
        data-sample-search
        :aria-label="t('mixtape.studio.sampleSearchPlaceholder')"
        :placeholder="t('mixtape.studio.sampleSearchPlaceholder')"
        @keydown.stop="onSampleSearchKeydown"
      />
    </div>
    <MixtapeBuiltinSfxStrip
      :mix="mix"
      :ui="ui"
      :studio="studio"
      :disabled="sampleImportDisabled"
      @placed="revealSample"
    />
    <div v-if="filteredSamples.length" class="sample-list">
      <div v-for="sample in filteredSamples" :key="sample.id" class="studio-sample-row">
        <BubbleBoxTrigger
          tag="button"
          type="button"
          class="sample-row-main"
          :title="t('mixtape.studio.locateSample')"
          @click="revealSample(sample.start, sample.end, sample.lane)"
          @dblclick="playSampleFromStart(sample.start)"
          @keydown="handleSampleRowKeydown(sample, $event)"
        >
          <span v-if="sample.lane !== undefined" class="sample-row-meta">{{
            sample.lane === STUDIO_INPUT_LANE
              ? t('mixtape.studio.inputLane')
              : t('mixtape.studio.sampleLane', { lane: sample.lane + 1 })
          }}</span>
          <span class="sample-row-time">{{ formatPlayerTime(sample.start) }}</span
          ><strong>{{ sample.name }}</strong>
          <span class="sample-row-meta">{{ t('mixtape.sampleSources.' + sample.kind) }}</span>
          <span v-if="sample.gainDb !== 0" class="sample-gain-pill"
            >{{ sample.gainDb > 0 ? '+' : '' }}{{ sample.gainDb.toFixed(1) }} dB</span
          >
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="sample-row-icon-btn"
          :data-sample-play="sample.id"
          :title="t('mixtape.studio.samplePlayHint')"
          :aria-label="t('mixtape.studio.samplePlayHint')"
          @click="playSampleFromStart(sample.start)"
          >▶</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="sample-row-icon-btn"
          :data-sample-zoom="sample.id"
          :title="t('mixtape.studio.sampleZoomHint')"
          :aria-label="t('mixtape.studio.sampleZoomHint')"
          @click="zoomToSample(sample)"
          >⌖</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="sample-row-icon-btn"
          :data-sample-move-playhead="sample.id"
          :disabled="ui.sampleClipProps.value.busy || mix.outputRunning.value"
          :title="t('mixtape.studio.sampleMovePlayheadHint')"
          :aria-label="t('mixtape.studio.sampleMovePlayheadHint')"
          @click="moveSampleToPlayhead(sample.id)"
          >→|</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="sample-row-icon-btn"
          :data-sample-dup-playhead="sample.id"
          :disabled="ui.sampleClipProps.value.busy || mix.outputRunning.value"
          :title="t('mixtape.studio.sampleDupPlayheadHint')"
          :aria-label="t('mixtape.studio.sampleDupPlayheadHint')"
          @click="duplicateSampleAtPlayhead(sample.id)"
          >＋</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="sample-row-icon-btn"
          :data-sample-autofit="sample.id"
          shortcut="A"
          :disabled="!commit || ui.sampleClipProps.value.busy || mix.outputRunning.value"
          :title="t('mixtape.studio.voiceoverAutoFitHint')"
          :aria-label="t('mixtape.studio.voiceoverAutoFitHint')"
          @click="autoFitSampleVoiceover(sample.id)"
          >⇄</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          type="button"
          class="open-sample-fx"
          :data-sample-fx="sample.id"
          :title="t('mixtape.studio.sampleFx')"
          @click="switchSampleFx(sample.id)"
          >FX{{ sample.fxCount ? ' · ' + sample.fxCount : '' }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="sample-row-icon-btn remove-sample-btn"
          :data-sample-remove="sample.id"
          :disabled="ui.sampleClipProps.value.busy || mix.outputRunning.value"
          :title="t('mixtape.sampleRemove')"
          :aria-label="t('mixtape.sampleRemove')"
          @click="ui.sampleClipProps.value.onRemove(sample.id)"
          >×</BubbleBoxTrigger
        >
        <label v-if="sample.lane === STUDIO_INPUT_LANE" class="input-duck">
          {{ t('mixtape.studio.inputDuck') }}
          <select
            :value="sample.duckDb"
            :disabled="ui.sampleClipProps.value.busy"
            @change="changeDuck(sample.id, $event)"
            @wheel.prevent="wheelDuck(sample.id, $event)"
          >
            <option v-for="db in DUCK_DB_STEPS" :key="db" :value="db">
              {{ db === 0 ? t('mixtape.studio.inputDuckOff') : '−' + db + ' dB' }}
            </option>
          </select></label
        >
      </div>
    </div>
    <div v-else class="studio-panel-empty">{{ t('mixtape.studio.emptySamples') }}</div>
  </template>
</template>

<style scoped src="./MixtapeStudioDock.css"></style>
