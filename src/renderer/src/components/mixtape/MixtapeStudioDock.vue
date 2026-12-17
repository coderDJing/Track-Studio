<script setup lang="ts">
import type { useStudioPhraseEditing } from '../../composables/mixtape/useStudioPhraseEditing'
import { STUDIO_INPUT_LANE, type ArrangementChanges } from '@shared/mixtapeSampleClips'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, provide } from 'vue'
import { fxDragKey } from '../../composables/mixtape/studioFxDrag'
import { fxRecorderKey } from '../../composables/mixtape/studioFxRecorder'
import { useI18n } from 'vue-i18n'
import type { useMixtape } from '../../composables/useMixtape'
import type { StudioPanel } from '../../composables/mixtape/useMixtapeStudioUi'
import type { useMixtapePageUi } from '../../composables/mixtape/useMixtapePageUi'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import { buildStudioDockSampleRows } from '../../composables/mixtape/studioDockSamples'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import MixtapeBandFades from './MixtapeBandFades.vue'
import MixtapeHandoffOptions from './MixtapeHandoffOptions.vue'
import MixtapeInputBar from './MixtapeInputBar.vue'
import MixtapeReplacementPreview from './MixtapeReplacementPreview.vue'
import MixtapePanelSplitter from './MixtapePanelSplitter.vue'
import MixtapeStudioTracklist from './MixtapeStudioTracklist.vue'
import MixtapeStudioMasterControls from './MixtapeStudioMasterControls.vue'
import MixtapeStudioPersonalPresets from './MixtapeStudioPersonalPresets.vue'
import MixtapeStudioSamplesPanel from './MixtapeStudioSamplesPanel.vue'
import MixtapeTrackEffects from './MixtapeTrackEffects.vue'
import MixtapeStudioTrackEditor from './MixtapeStudioTrackEditor.vue'
import MixtapeTrackSpliceToolbar from './MixtapeTrackSpliceToolbar.vue'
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
  commit?: (change: ArrangementChanges) => Promise<boolean>
}>()
provide(fxDragKey, props.studio.fxDrag)
provide(fxRecorderKey, props.studio.fxRecorder)
const trackFx = props.studio.trackFx
const blocks = trackFx.state
const clipFx = props.studio.sampleFx.state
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
  trackOrder: order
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
watch(showInput, (on) => {
  if (!on && importLane.value === STUDIO_INPUT_LANE) importLane.value = 0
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
function wheelDockTabs(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  cycleTab(delta > 0 ? 1 : -1)
}
const samples = computed(() =>
  buildStudioDockSampleRows({
    clips: props.mix.sampleClips.clips.value,
    tracks: props.mix.tracks.value,
    displayLanes: props.ui.sampleClipProps.value.displayLanes,
    resolveTrackDurationSeconds: props.mix.resolveTrackDurationSeconds
  })
)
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
  const isBracket = event.code === 'BracketLeft' || event.code === 'BracketRight'
  const match = /^Digit([1-7])$/.exec(event.code)
  if (!match && !isBracket) return
  if (document.querySelector('[aria-modal="true"],.dialog-visible,:popover-open')) return
  if (
    event.target instanceof Element &&
    event.target.closest(
      'input,select,textarea,[contenteditable=true],[role=dialog],[role=combobox]'
    )
  )
    return
  if (isBracket) {
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) cycleTab(event.code === 'BracketRight' ? 1 : -1)
    return
  }
  const tab = tabs[Number(match![1]) - 1]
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
        <MixtapeTrackSpliceToolbar
          :mix="mix"
          :ui="ui"
          :track-id="selectedTrackId"
          :disabled="projectGainBusy"
        />
        <MixtapeEnvelopeToolbar
          v-if="showEnvelopeCurve"
          :editor="envelopeEditor"
          :curve-actions="curveActions"
          :disabled="projectGainBusy"
          :expanded="envelopeLaneExpanded"
          @toggle-expanded="envelopeLaneExpanded = !envelopeLaneExpanded"
        />
      </MixtapeStudioTrackEditor>
      <MixtapeStudioSamplesPanel
        v-else-if="panel === 'samples'"
        :mix="mix"
        :ui="ui"
        :studio="studio"
        :samples="samples"
        :sample-import-disabled="sampleImportDisabled"
        :commit="commit"
        @add-sample="emit('addSample', $event)"
      />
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
        :tempo-independent="studio.tempo.independent(studioTransition)"
        :can-toggle-tempo-sync="!!studio.tempo.model.value?.pair"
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
        @apply-advisor="studio.applyStudioAdvisorPrescription"
        @genre-bridge="studio.applyStudioGenreBridge"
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
