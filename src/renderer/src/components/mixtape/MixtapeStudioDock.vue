<script setup lang="ts">
import type { useStudioPhraseEditing } from '../../composables/mixtape/useStudioPhraseEditing'
import {
  STUDIO_INPUT_LANE,
  STUDIO_SAMPLE_LANE_LIMIT,
  DEFAULT_INPUT_DUCK_DB
} from '@shared/mixtapeSampleClips'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, provide } from 'vue'
import MixtapeVstRack from './MixtapeVstRack.vue'
import MixtapeStudioFxEditor from './MixtapeStudioFxEditor.vue'
import { fxDragKey } from '../../composables/mixtape/studioFxDrag'
import { fxRecorderKey } from '../../composables/mixtape/studioFxRecorder'
import { useI18n } from 'vue-i18n'
import type { useMixtape } from '../../composables/useMixtape'
import type { StudioPanel } from '../../composables/mixtape/useMixtapeStudioUi'
import type { useMixtapePageUi } from '../../composables/mixtape/useMixtapePageUi'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import { formatPlayerTime, formatTransitionTime } from '@shared/playerTime'
import {
  sampleClipLength,
  sampleSourceDuration
} from '../../composables/mixtape/timelineSampleClips'
import { zoomToTimelineRange } from '../../composables/mixtape/timelineRangeZoom'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import MixtapeBandFades from './MixtapeBandFades.vue'
import MixtapeHandoffOptions from './MixtapeHandoffOptions.vue'
import MixtapeInputBar from './MixtapeInputBar.vue'
import MixtapeReplacementPreview from './MixtapeReplacementPreview.vue'
import MixtapePanelSplitter from './MixtapePanelSplitter.vue'
import MixtapeStudioTracklist from './MixtapeStudioTracklist.vue'
import MixtapeStudioMasterControls from './MixtapeStudioMasterControls.vue'
import MixtapeStudioPersonalPresets from './MixtapeStudioPersonalPresets.vue'
import MixtapeTrackEffects from './MixtapeTrackEffects.vue'
import MixtapeStudioTrackEditor from './MixtapeStudioTrackEditor.vue'
import MixtapeStudioInspector from './MixtapeStudioInspector.vue'
import { useStudioCurveNavigation } from '../../composables/mixtape/useStudioCurveNavigation'
import { useStudioClearCurves } from '../../composables/mixtape/useStudioClearCurves'
import {
  buildPhraseStemIsolateChanges,
  buildTrackStemIsolateChanges,
  type TrackStemIsolateMode
} from '../../composables/mixtape/studioTrackStemIsolate'
import MixtapeEnvelopeToolbar from './MixtapeEnvelopeToolbar.vue'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  ui: ReturnType<typeof useMixtapePageUi>
  studio: ReturnType<typeof useMixtapeStudioUi>
  phraseEdit: ReturnType<typeof useStudioPhraseEditing>
  compact: boolean
  selectedTrackId: string
  sampleImportDisabled: boolean
}>()
provide(fxDragKey, props.studio.fxDrag)
provide(fxRecorderKey, props.studio.fxRecorder)
const trackFx = props.studio.trackFx
const blocks = trackFx.state
const clipFx = props.studio.sampleFx.state
const clipRack = props.studio.sampleFx.vst
const clipPlugins = clipRack.visible
watch(
  () => props.selectedTrackId,
  (id) => {
    if (trackFx.trackId.value && trackFx.trackId.value !== id) trackFx.open(id)
  }
)
const collapsed = defineModel<boolean>('collapsed', { required: true })
const emit = defineEmits<{
  locate: [id: string]
  addSample: [lane: number]
  masterChange: []
  error: [message: string]
}>()
const {
  isStudioPairLocked,
  toggleStudioPairLock,
  selectStudioPanel,
  studioTransition,
  previousStudioTransition,
  nextStudioTransition,
  studioCategory,
  selectStudioCurve,
  selectStudioCategory,
  transitionEffects,
  studioTransitionNames,
  selectStudioTransition,
  closeStudioTransition,
  openStudioSample,
  auditionStudioTransition,
  applyStudioPreset,
  applyStudioStemFade,
  canUndoStudioPreset,
  undoStudioPreset,
  canResetStudioCurve,
  resetStudioCurve,
  presetBusy,
  previewOverlap,
  applyOverlap,
  stemPreparation,
  prepareStudioStems,
  studioPanel: panel,
  studioRows: rows,
  trackOrder: order,
  hasStudioSampleSource: sampleSource
} = props.studio
const {
  toggleTrackPitch,
  savingPositionLock,
  audition,
  envelopeEditor,
  envelopeLaneExpanded,
  selectedMixParam,
  showEnvelopeCurve,
  projectGainBusy
} = props.ui
const { t } = useI18n()
const curveActions = {
  ...useStudioClearCurves(props, (message) => emit('error', message)),
  ...useStudioCurveNavigation(props.mix, props.ui, props.studio, cycleTab)
}
const bandFades = computed(() => {
  const lane = selectedMixParam.value
  if (lane === 'volume' || lane === 'low' || lane === 'mid' || lane === 'high')
    return props.studio.handoff.value?.bandFades(lane)
  return undefined
})
const height = ref<number | null>(null)
const sampleSearch = ref('')
const filteredSamples = computed(() => {
  const q = sampleSearch.value.trim().toLowerCase()
  if (!q) return samples.value
  return samples.value.filter((s) =>
    `${s.name} ${t('mixtape.sampleSources.' + s.kind)}`.toLowerCase().includes(q)
  )
})
function wheelSampleFxClip(event: WheelEvent) {
  if (props.studio.fxRecorder.active.value || clipFx.value?.controls.busy || !event.deltaY) return
  const list = samples.value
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
function zoomToSample(sample: { start: number; end: number; lane?: number }) {
  if (sample.lane !== undefined) revealRow(sample.lane)
  props.mix.suspendFollowPlayhead()
  if (sample.end > sample.start) {
    void zoomToTimelineRange(props.mix, sample.start, sample.end, 0.72)
  } else {
    revealSample(sample.start, sample.end, sample.lane)
  }
}
const tabs = [
  { id: 'timeline', path: 'M2 7V3h4m4 0h4v4M2 9v4h4m4 0h4V9' },
  { id: 'tracks', path: 'M5 4h9M5 8h9M5 12h9M2 4h.1M2 8h.1M2 12h.1' },
  { id: 'track', path: 'M2 8h2l2-5 3 10 2-7 1 2h2' },
  { id: 'transition', path: 'M1 4h3c4 0 4 8 8 8h3M1 12h3c4 0 4-8 8-8h3' },
  { id: 'effects', path: 'M2 8h2l2-5 3 10 2-7 1 2h2' },
  { id: 'samples', path: 'M2 6v4m3-7v10m3-8v6m3-9v12m3-8v4' },
  { id: 'master', path: 'M3 2v4m0 3v5m5-12v7m0 3v2m5-12v2m0 3v7M1 7h4m1 3h4m1-5h4' }
] as const
const activeTab = computed(() => (collapsed.value ? 'timeline' : panel.value))
function collapseFromPanel() {
  collapsed.value = true
  void nextTick(() =>
    document.getElementById('studio-tab-timeline')?.focus({ preventScroll: true })
  )
}
function activateTab(tab: StudioPanel) {
  if (tab === 'timeline') {
    collapsed.value = true
    return
  }
  if (!collapsed.value && tab === panel.value) {
    collapsed.value = true
    return
  }
  collapsed.value = false
  if (tab !== panel.value) selectStudioPanel(tab)
}
const { importLane, showInput } = props.mix.display
function selectInput() {
  showInput.value = true
  importLane.value = STUDIO_INPUT_LANE
  revealRow(STUDIO_INPUT_LANE)
}
watch(showInput, (on) => {
  if (!on && importLane.value === STUDIO_INPUT_LANE) importLane.value = 0
})
const DUCK_DB_STEPS = [0, 3, 6, 9, 12, 15, 18, 24, 30, 36] as const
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
  const current = item.duckDb ?? DEFAULT_INPUT_DUCK_DB
  const idx = DUCK_DB_STEPS.indexOf(current as (typeof DUCK_DB_STEPS)[number])
  const baseIdx = idx >= 0 ? idx : DUCK_DB_STEPS.findIndex((db) => db >= current)
  const next = DUCK_DB_STEPS[(baseIdx < 0 ? 0 : baseIdx) + (event.deltaY > 0 ? 1 : -1)]
  if (next !== undefined && next !== current) {
    props.ui.sampleClipProps.value.onUpdate({ ...item, duckDb: next })
  }
}
function handleSampleSearchEsc(event: KeyboardEvent) {
  if (sampleSearch.value) {
    sampleSearch.value = ''
    return
  }
  ;(event.currentTarget as HTMLElement | null)?.blur()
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
  if (
    event.key === 'ArrowDown' ||
    event.key === 'ArrowUp' ||
    event.key === 'Home' ||
    event.key === 'End' ||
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
      const forward = event.key === 'ArrowDown' || event.key === ']'
      const targetIdx =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? rows.length - 1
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
function wheelDockTabs(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  cycleTab(delta > 0 ? 1 : -1)
}
const sampleCount = computed(() =>
  Math.max(props.mix.display.sampleLaneCount.value, props.mix.display.requiredSampleLanes.value)
)
watch(sampleCount, (count) => {
  if (importLane.value !== STUDIO_INPUT_LANE && importLane.value >= count)
    importLane.value = count - 1
})
watch(props.mix.mixtapePlaylistId, () => {
  importLane.value = 0
})
function revealRow(index: number) {
  void nextTick(() =>
    document
      .querySelector<HTMLElement>('.studio-sample-header[data-lane="' + index + '"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  )
}
function addLane() {
  if (sampleCount.value >= STUDIO_SAMPLE_LANE_LIMIT) return
  const index = sampleCount.value
  props.mix.display.setSampleCount(index + 1)
  importLane.value = index
  revealRow(index)
}
const samples = computed(() => {
  const mix = props.mix
  const tracks = new Map(mix.tracks.value.map((track) => [track.id, track]))
  return mix.sampleClips.clips.value
    .flatMap((clip) => {
      const source = tracks.get(clip.trackId)
      const length = sampleClipLength(
        clip,
        source ? sampleSourceDuration(source, mix.resolveTrackDurationSeconds, clip) : 0
      )
      if (!length) return []
      const name =
        clip.externalSource?.label ||
        clip.externalSource?.filePath.split(/[\\/]/).pop() ||
        source?.title
      return [
        {
          id: clip.id,
          fxCount:
            Object.keys(clip.studioFxRanges ?? {}).length +
            (clip.studioFxBlocks?.length ?? 0) +
            (clip.studioVst?.length ?? 0),
          name,
          lane: props.ui.sampleClipProps.value.displayLanes.get(clip.id),
          duckDb: clip.duckDb ?? DEFAULT_INPUT_DUCK_DB,
          gainDb: clip.gainDb,
          kind: clip.kind,
          start: clip.startSec,
          end: clip.startSec + length
        }
      ]
    })
    .sort((a, b) => a.start - b.start)
})
function revealSample(start: number, end: number, lane?: number) {
  if (lane !== undefined) {
    if (lane === STUDIO_INPUT_LANE) showInput.value = true
    importLane.value = lane
    revealRow(lane)
  }
  props.mix.suspendFollowPlayhead()
  void zoomToTimelineRange(props.mix, start, end, 0.65)
}
watch(
  [props.mix.timelineViewport, () => clipFx.value?.id],
  ([el, id], _, dispose) => {
    if (!el || !id) return
    const observer = new ResizeObserver(() => {
      const lane = samples.value.find((s) => s.id === id)?.lane
      if (lane !== undefined) revealRow(lane)
    })
    observer.observe(el)
    dispose(() => observer.disconnect())
  },
  { flush: 'post' }
)
function switchSampleFx(id: string) {
  const sample = samples.value.find((s) => s.id === id)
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
function unavailableHint(tab: StudioPanel) {
  if ((tab === 'tracks' || tab === 'track') && !props.mix.tracks.value.length)
    return t('mixtape.trackEmptyHint')
  if ((tab === 'transition' || tab === 'effects') && !rows.value.length)
    return t('mixtape.studio.editTransitionEmpty')
  return ''
}
function tabBadge(tab: StudioPanel): number {
  if (tab === 'tracks') return props.mix.tracks.value.length
  if (tab === 'transition') return rows.value.length
  if (tab === 'samples') return samples.value.length
  if (tab === 'effects') return transitionEffects.value?.active.length ?? 0
  return 0
}
function cycleTab(direction: number) {
  const available = tabs.filter((tab) => !unavailableHint(tab.id))
  const index = available.findIndex((tab) => tab.id === activeTab.value)
  const next = available[(index + direction + available.length) % available.length]
  activateTab(next.id)
  void nextTick(() =>
    document
      .getElementById('studio-tab-' + next.id)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  )
}
function navigateTabs(event: KeyboardEvent) {
  const group = event.currentTarget as HTMLElement
  const buttons = [...group.querySelectorAll<HTMLButtonElement>('button:enabled')]
  const index = buttons.indexOf(event.target as HTMLButtonElement)
  if (index < 0) return
  let next: HTMLButtonElement
  switch (event.key) {
    case 'ArrowLeft':
    case '[':
      next = buttons[(index + buttons.length - 1) % buttons.length]
      break
    case 'ArrowRight':
    case ']':
      next = buttons[(index + 1) % buttons.length]
      break
    case 'Home':
      next = buttons[0]
      break
    case 'End':
      next = buttons[buttons.length - 1]
      break
    default:
      return
  }
  event.preventDefault()
  event.stopPropagation()
  next.focus()
  next.click()
}
function preparePresetStems() {
  selectStudioCategory('stems')
  void prepareStudioStems()
}
function isolateTrackStems(trackId: string, mode: TrackStemIsolateMode) {
  const track = props.mix.tracks.value.find((t) => t.id === trackId)
  if (!track) return
  const changes = buildTrackStemIsolateChanges(
    track,
    mode,
    props.mix.resolveTrackDurationSeconds(track)
  )
  if (changes.length) void props.studio.applyChanges(changes)
}
function isolatePhraseStems(
  trackId: string,
  mode: TrackStemIsolateMode,
  startSec: number,
  endSec: number
) {
  const track = props.mix.tracks.value.find((t) => t.id === trackId)
  if (!track) return
  const changes = buildPhraseStemIsolateChanges(
    track,
    mode,
    startSec,
    endSec,
    props.mix.resolveTrackDurationSeconds(track)
  )
  if (changes.length) void props.studio.applyChanges(changes)
}
function handleDockTabShortcut(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    !event.altKey ||
    !event.shiftKey ||
    event.ctrlKey ||
    event.metaKey ||
    props.compact ||
    props.studio.tracklistFull.value
  )
    return
  const match = /^Digit([1-7])$/.exec(event.code)
  if (!match) return
  if (document.querySelector('[aria-modal="true"],.dialog-visible,:popover-open')) return
  if (
    event.target instanceof Element &&
    event.target.closest(
      'input,select,textarea,[contenteditable=true],[role=dialog],[role=combobox]'
    )
  )
    return
  const tab = tabs[Number(match[1]) - 1]
  if (!tab || unavailableHint(tab.id)) return
  event.preventDefault()
  event.stopPropagation()
  if (!event.repeat) activateTab(tab.id)
}
onMounted(() => window.addEventListener('keydown', handleDockTabShortcut))
onBeforeUnmount(() => window.removeEventListener('keydown', handleDockTabShortcut))
</script>

<template>
  <MixtapeInputBar
    v-if="
      studio.inputRecorder.active.value ||
      (!compact && activeTab === 'samples' && importLane === STUDIO_INPUT_LANE)
    "
    :input="studio.inputRecorder"
    :disabled="
      ui.sampleClipProps.value.busy ||
      mix.outputRunning.value ||
      studio.recorder.armed.value ||
      studio.recorder.busy.value
    "
  />
  <MixtapeReplacementPreview :replacement="studio.replacement" />
  <MixtapePanelSplitter
    v-show="!compact && activeTab !== 'timeline'"
    v-slot="{ panelStyle }"
    v-model="height"
    :full="studio.tracklistFull.value"
    controls="mixtape-studio-panel"
    @close="collapseFromPanel"
  >
    <section
      id="mixtape-studio-panel"
      class="studio-panel"
      :data-panel="panel"
      :class="{ 'track-fx-panel': !!blocks || !!clipFx }"
      role="tabpanel"
      :aria-labelledby="'studio-tab-' + panel"
      :style="studio.tracklistFull.value ? { flex: 1 } : panelStyle"
    >
      <MixtapeStudioTracklist
        v-if="panel === 'tracks'"
        :mix="mix"
        :rows="rows"
        :order="order"
        :pitch="ui.trackPitch"
        :full="studio.tracklistFull.value"
        @pitch="toggleTrackPitch"
        @transition="selectStudioTransition($event)"
        @locate="emit('locate', $event)"
        @resolve-all-clashes="studio.resolveAllStudioTransitionClashes"
        @close-gaps="studio.closeArrangementGaps"
        @mute-all-unused-audio="
          (targets) => {
            for (const target of targets) {
              ui.envelopeEditor.toggleVolumeMuteRange(
                target.trackId,
                target.startSec,
                target.endSec
              )
            }
          }
        "
        @open-auto-gain="ui.handleOpenAutoGainDialog"
        @batch-master-tempo="studio.batchSetMasterTempo"
        @batch-clear-loops="studio.batchClearTrackLoops"
        @batch-clear-mutes="studio.batchClearTrackMutes"
      />
      <MixtapeTrackEffects
        v-else-if="panel === 'track' && blocks"
        :key="blocks.track.id"
        :mix="mix"
        :state="blocks"
        :fx="trackFx"
      />
      <MixtapeStudioTrackEditor
        v-else-if="panel === 'track'"
        :id="selectedTrackId"
        :phrase-edit="phraseEdit"
        :mix="mix"
        :param="selectedMixParam"
        :source-grids="ui.sourceGrids"
        :grid-busy="projectGainBusy"
        :transition-rows="rows"
        @effects="trackFx.open"
        @locate="emit('locate', $event)"
        @transition="selectStudioTransition($event)"
        @select="selectedMixParam = $event"
        @pitch="toggleTrackPitch"
        @isolate-stem="isolateTrackStems"
        @isolate-phrase-stem="isolatePhraseStems"
        @toggle-master-tempo="studio.toggleTrackMasterTempo"
        @add-quick-loop="studio.addQuickTrackLoop"
        @clear-loops="studio.clearTrackLoops"
        @clear-mutes="studio.clearTrackMutes"
      >
        <MixtapeEnvelopeToolbar
          v-if="showEnvelopeCurve"
          :editor="envelopeEditor"
          :curve-actions="curveActions"
          :disabled="projectGainBusy"
          :expanded="envelopeLaneExpanded"
          @toggle-expanded="envelopeLaneExpanded = !envelopeLaneExpanded"
        />
      </MixtapeStudioTrackEditor>
      <template v-else-if="panel === 'samples' && clipFx">
        <div
          class="sample-fx-bar"
          @keydown.esc.stop.prevent="
            !studio.fxRecorder.active.value && !clipFx.controls.busy && studio.sampleFx.close()
          "
        >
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
            @click="
              clipFx.insert(clipFx.controls.selected, mix.playheadSec.value, undefined, 4, true)
            "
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
            VST3<template v-if="clipRack.usedSlots.value">
              · {{ clipRack.usedSlots.value }}</template
            >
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
      <template v-else-if="panel === 'samples'">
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
          <button
            type="button"
            :disabled="sampleImportDisabled"
            @click="emit('addSample', importLane)"
          >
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
            @click="
              selectedMixParam === 'sample' ? selectStudioPanel('samples') : openStudioSample()
            "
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
            @keydown.stop
            @keydown.enter.prevent="($event.currentTarget as HTMLElement | null)?.blur()"
            @keydown.esc.prevent="handleSampleSearchEsc"
          />
        </div>
        <div v-if="filteredSamples.length" class="sample-list">
          <div v-for="sample in filteredSamples" :key="sample.id" class="studio-sample-row">
            <BubbleBoxTrigger
              tag="button"
              type="button"
              :title="t('mixtape.studio.locateSample')"
              @click="revealSample(sample.start, sample.end, sample.lane)"
              @dblclick="playSampleFromStart(sample.start)"
              @keydown="handleSampleRowKeydown(sample, $event)"
            >
              <span v-if="sample.lane !== undefined">{{
                sample.lane === STUDIO_INPUT_LANE
                  ? t('mixtape.studio.inputLane')
                  : t('mixtape.studio.sampleLane', { lane: sample.lane + 1 })
              }}</span>
              <span>{{ formatPlayerTime(sample.start) }}</span
              ><strong>{{ sample.name }}</strong>
              <span>{{ t('mixtape.sampleSources.' + sample.kind) }}</span>
              <span v-if="sample.gainDb !== 0" class="sample-gain-pill"
                >{{ sample.gainDb > 0 ? '+' : '' }}{{ sample.gainDb.toFixed(1) }} dB</span
              >
            </BubbleBoxTrigger>
            <BubbleBoxTrigger
              tag="button"
              wrapper-tag="span"
              type="button"
              class="open-sample-fx"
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
              class="open-sample-fx"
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
              class="open-sample-fx"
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
              class="open-sample-fx"
              :data-sample-dup-playhead="sample.id"
              :disabled="ui.sampleClipProps.value.busy || mix.outputRunning.value"
              :title="t('mixtape.studio.sampleDupPlayheadHint')"
              :aria-label="t('mixtape.studio.sampleDupPlayheadHint')"
              @click="duplicateSampleAtPlayhead(sample.id)"
              >＋</BubbleBoxTrigger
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
              class="remove-sample-btn"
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
      <MixtapeStudioInspector
        v-else-if="studioTransition"
        :mix="mix"
        :names="studioTransitionNames"
        :row="studioTransition"
        :source-duration-of="mix.resolveTrackSourceDurationSeconds"
        :audition="audition"
        :locked="isStudioPairLocked(studioTransition)"
        :lock-busy="savingPositionLock || presetBusy"
        :param="selectedMixParam"
        :category="studioCategory"
        :curve-keys="curveActions.lanes.value"
        :isolate-curve="curveActions.isolateCurve.value"
        :curve-busy="curveActions.blocked.value"
        :can-previous="!!previousStudioTransition"
        :can-next="!!nextStudioTransition"
        :effects="transitionEffects"
        :stem-preparation="stemPreparation"
        :preset-busy="presetBusy"
        :can-undo-preset="canUndoStudioPreset"
        :can-reset-curve="canResetStudioCurve"
        :preview-overlap="previewOverlap"
        :volume-swap="!!studio.handoff.value?.volumeSwap"
        @prepare-stems="prepareStudioStems"
        @toggle-lock="toggleStudioPairLock"
        @apply-overlap="applyOverlap"
        @apply-overlap-all="studio.applyOverlapToAll"
        @select="selectStudioCurve"
        @category="selectStudioCategory"
        @navigate="studio.navigateTransition($event < 0 ? 'previous' : 'next')"
        @preset="applyStudioPreset"
        @apply-preset-to-all="studio.applyStudioPresetToAll"
        @undo-preset="undoStudioPreset"
        @stem-fade="applyStudioStemFade"
        @resolve-clash="studio.resolveStudioTransitionClash"
        @toggle-loop="studio.toggleStudioTransitionLoop"
        @toggle-mute-tail="
          (tail) =>
            ui.envelopeEditor.toggleVolumeMuteRange(tail.trackId, tail.startSec, tail.endSec)
        "
        @toggle-mute-intro="
          (intro) =>
            ui.envelopeEditor.toggleVolumeMuteRange(intro.trackId, intro.startSec, intro.endSec)
        "
        @stem-mute="studio.toggleStudioStemMute"
        @solo="curveActions.solo"
        @reset-curve="resetStudioCurve"
        @mirror-curve="studio.mirrorStudioTransitionCurve"
        @paste-transition="studio.applySavedCurves"
        @audition="auditionStudioTransition()"
        @close="closeStudioTransition"
        @edit-track="
          (trackId) => {
            emit('locate', trackId)
            selectStudioPanel('track')
          }
        "
      >
        <template #tempo-sync>
          <BubbleBoxTrigger
            v-if="studio.tempo.model.value?.pair"
            tag="button"
            wrapper-tag="span"
            wrapper-class="tempo-sync-wrap"
            class="tempo-sync"
            type="button"
            :disabled="savingPositionLock || presetBusy || isStudioPairLocked(studioTransition)"
            :aria-pressed="!studio.tempo.model.value.free"
            :title="
              t(
                studio.tempo.model.value.free
                  ? 'mixtape.studio.restoreSync'
                  : 'mixtape.studio.releaseSync'
              )
            "
            @click="studio.tempo.apply('sync')"
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 16 16"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
            >
              <path d="M2 5h11l-3-3M14 11H3l3 3" />
              <path v-if="studio.tempo.model.value.free" d="M3 15 13 1" />
            </svg>
            {{
              t(studio.tempo.model.value.free ? 'mixtape.studio.syncOff' : 'mixtape.studio.syncOn')
            }}
          </BubbleBoxTrigger>
        </template>
        <template #handoff-options
          ><MixtapeHandoffOptions
            :studio="studio"
            :disabled="presetBusy || savingPositionLock || isStudioPairLocked(studioTransition)"
        /></template>
        <template #band-fades>
          <MixtapeBandFades
            v-if="
              studioTransition.items.length === 2 &&
              (selectedMixParam === 'volume' ||
                selectedMixParam === 'low' ||
                selectedMixParam === 'mid' ||
                selectedMixParam === 'high')
            "
            :key="
              JSON.stringify([selectedMixParam, ...studioTransition.items.map((i) => i.track.id)])
            "
            :param="selectedMixParam"
            :fades="bandFades"
            :disabled="presetBusy || savingPositionLock || isStudioPairLocked(studioTransition)"
            :timing="studio.activeSwap.value?.timing"
            :beats="studio.handoff.value?.beats ?? 0"
            @swap="studio.applySwap"
            @apply="studio.applyBand"
          />
        </template>
        <template #personal-presets>
          <MixtapeStudioPersonalPresets
            :row="studioTransition"
            :all-rows="studio.studioRows.value"
            :is-locked="isStudioPairLocked"
            :source-duration-of="mix.resolveTrackSourceDurationSeconds"
            :busy="presetBusy || savingPositionLock || !!transitionEffects?.busy"
            :locked="isStudioPairLocked(studioTransition)"
            :audition="audition"
            @prepare="preparePresetStems"
            @apply="studio.applySavedCurves"
            @error="emit('error', $event)"
          />
        </template>
        <MixtapeEnvelopeToolbar
          v-if="showEnvelopeCurve && studioCategory !== 'effects'"
          :editor="envelopeEditor"
          :curve-actions="curveActions"
          :disabled="projectGainBusy || !!stemPreparation"
          :expanded="envelopeLaneExpanded"
          @toggle-expanded="envelopeLaneExpanded = !envelopeLaneExpanded"
        />
      </MixtapeStudioInspector>
      <MixtapeStudioMasterControls
        v-show="panel === 'master'"
        :ui="ui"
        :mix="mix"
        :selected-track-id="selectedTrackId"
        :monitor="!compact && activeTab === 'master'"
        :running="mix.transportPlaying.value || ui.audition.playing.value"
        :busy="mix.outputRunning.value || studio.inputRecorder.active.value"
        @locate="emit('locate', $event)"
        @channel-change="ui.audition.refreshMaster()"
        @change="emit('masterChange')"
        @error="emit('error', $event)"
      />
    </section>
  </MixtapePanelSplitter>
  <div
    v-show="!compact && !studio.tracklistFull.value"
    class="studio-tabs"
    role="tablist"
    :aria-label="t('mixtape.studio.panelNavigation')"
    @keydown="navigateTabs"
    @wheel.prevent="wheelDockTabs"
  >
    <BubbleBoxTrigger
      v-for="(tab, tabIndex) in tabs"
      :id="'studio-tab-' + tab.id"
      :key="tab.id"
      wrapper-tag="span"
      tag="button"
      type="button"
      :data-panel-tab="tab.id"
      role="tab"
      :aria-selected="activeTab === tab.id"
      :aria-controls="tab.id === 'timeline' ? 'mixtape-studio-timeline' : 'mixtape-studio-panel'"
      :tabindex="activeTab === tab.id ? 0 : -1"
      :disabled="!!unavailableHint(tab.id)"
      :title="
        unavailableHint(tab.id) ||
        `${t('mixtape.studio.panels.' + tab.id)} · Alt+Shift+${tabIndex + 1}`
      "
      @click="activateTab(tab.id)"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true"><path :d="tab.path" /></svg>
      {{ t('mixtape.studio.panels.' + tab.id) }}
      <span v-if="tabBadge(tab.id) > 0" class="studio-tab-badge">{{ tabBadge(tab.id) }}</span>
    </BubbleBoxTrigger>
  </div>
</template>

<style scoped src="./MixtapeStudioDock.css"></style>
