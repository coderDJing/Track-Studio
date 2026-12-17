<script setup lang="ts">
import { useStudioAudioEditMenu } from '../../composables/mixtape/useStudioAudioEditMenu'
import MixtapeStudioListening from './MixtapeStudioListening.vue'
import type { useStudioListening } from '../../composables/mixtape/useStudioListening'
import { computed, onMounted, onScopeDispose } from 'vue'
import { stepStudioLaneHeight } from '../../composables/mixtape/studioTimelineGeometry'
import MixtapeTransportControls from './MixtapeTransportControls.vue'
import MixtapeStudioSourceGridControls from './MixtapeStudioSourceGridControls.vue'
import { useMixtapeShortcutLabels } from '../../composables/mixtape/useMixtapeShortcutLabels'
import MixtapeInsertTime from './MixtapeInsertTime.vue'
import MixtapeStudioPlaybackTools from './MixtapeStudioPlaybackTools.vue'
import MixtapeTransportHealthBadge from './MixtapeTransportHealthBadge.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapePageUi } from '../../composables/mixtape/useMixtapePageUi'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import type { useStudioLoopRegion } from '../../composables/mixtape/useStudioLoopRegion'
import { useStudioMetronome } from '../../composables/mixtape/studioMetronome'
import { formatPlayerTime } from '@shared/playerTime'
import {
  mixtapeGlobalTempoEnvelope,
  mixtapeGlobalTempoPhaseOffsetSec
} from '../../composables/mixtape/mixtapeGlobalTempoState'
import { resolveDefaultGlobalBpmFromTracks } from '../../composables/mixtape/mixtapeGlobalTempoModel'
import {
  createMixtapeMasterGrid,
  sampleMixtapeMasterGridBpmAtSec
} from '../../composables/mixtape/mixtapeMasterGrid'
const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  pageUi: ReturnType<typeof useMixtapePageUi>
  studio: ReturnType<typeof useMixtapeStudioUi>
  loopRegion: ReturnType<typeof useStudioLoopRegion>
  listening: ReturnType<typeof useStudioListening>
  commitTime?: (
    change: import('@shared/mixtapeSampleClips').ArrangementChanges,
    at: number,
    length: number
  ) => Promise<boolean>
  focusedId: string
  carouselVisible: boolean
  exportDisabled: boolean
}>()
const { mix, pageUi, studio, loopRegion, listening } = props
const emit = defineEmits<{ error: [message: string]; output: []; record: [] }>()
const {
  audition,
  mixtapeWindowVolume,
  handleMixtapeWindowVolumeChange,
  canUndoMixParam,
  handleUndoMixParam
} = pageUi
const {
  t,
  transportPlaying,
  transportDecoding,
  transportPreloading,
  followPlayheadEnabled,
  timelineDurationLabel,
  playheadTimeLabel,
  handleToggleFollowPlayhead,
  handleTransportStop,
  handleTransportPlayFromStart
} = mix
const { studioTransition, studioPanel, dockCollapsed, recorder } = studio
const metronome = useStudioMetronome(mix, audition)
const fxRecorder = studio.fxRecorder
const fxMode = computed(
  () => !!fxRecorder.toggle.value && !recorder.armed.value && !dockCollapsed.value
)
const isRecording = computed(() => recorder.armed.value || fxRecorder.active.value)
const recordTitle = computed(() =>
  t(
    isRecording.value
      ? 'mixtape.studio.finishRecording'
      : fxMode.value
        ? 'mixtape.studio.motion'
        : 'mixtape.studio.recordAutomation'
  )
)
const recordDisabled = computed(
  () =>
    !!studio.blockSolo.target.value ||
    studio.inputRecorder.active.value ||
    (fxMode.value && fxRecorder.disabled.value && !fxRecorder.active.value) ||
    recorder.busy.value ||
    !!listening.solo.value ||
    audition.reviewing.value ||
    !mix.tracks.value.length ||
    mix.outputRunning.value ||
    !!audition.session.value?.trackOverrides
)
function toggleRecording() {
  if (fxMode.value || fxRecorder.active.value) {
    fxRecorder.toggle.value?.()
    return
  }
  if (!recorder.armed.value) {
    emit('record')
    studio.selectStudioCategory('curves')
  }
  recorder.toggle()
}
const { laneSize, showGrid } = mix.display
const { formatChord, undoShortcut, redoShortcut } = useMixtapeShortcutLabels()
const splitDisabled = computed(
  () =>
    pageUi.trackSplits.disabled.value ||
    isRecording.value ||
    studio.inputRecorder.active.value ||
    studio.presetBusy.value ||
    !mix.tracks.value.length
)
const audioMenu = useStudioAudioEditMenu(mix, pageUi, studio, () => splitDisabled.value)
function studioKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return
  const mod = event.ctrlKey || event.metaKey
  if (
    event.altKey &&
    !mod &&
    !event.shiftKey &&
    (event.code === 'KeyD' ||
      event.code === 'KeyL' ||
      event.code === 'KeyF' ||
      event.code === 'KeyG' ||
      event.code === 'KeyM') &&
    !document.querySelector('[aria-modal="true"],.dialog-visible,:popover-open') &&
    !(
      event.target instanceof Element &&
      event.target.closest(
        'input,select,textarea,[contenteditable=true],[role=dialog],[role=combobox]'
      )
    )
  ) {
    if (event.code === 'KeyD' && !props.carouselVisible) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) dockCollapsed.value = !dockCollapsed.value
      return
    }
    if (event.code === 'KeyL' && mix.timelineDurationSec.value > 0) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) loopRegion.toggle()
      return
    }
    if (event.code === 'KeyF' && !props.carouselVisible) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) handleToggleFollowPlayhead()
      return
    }
    if (event.code === 'KeyG' && !props.carouselVisible) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) showGrid.value = !showGrid.value
      return
    }
    if (event.code === 'KeyM' && metronome.available.value) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) metronome.toggle()
      return
    }
  }
  if (
    mod &&
    event.shiftKey &&
    !event.altKey &&
    event.code === 'KeyE' &&
    !document.querySelector('[aria-modal="true"],.dialog-visible,:popover-open') &&
    !(
      event.target instanceof Element &&
      event.target.closest(
        'input,select,textarea,[contenteditable=true],[role=dialog],[role=combobox]'
      )
    )
  ) {
    event.preventDefault()
    event.stopPropagation()
    if (
      !event.repeat &&
      !props.exportDisabled &&
      !recorder.busy.value &&
      !studio.inputRecorder.active.value
    )
      emit('output')
    return
  }
  if (event.shiftKey || event.altKey) return
  if (
    mod &&
    event.code === 'KeyA' &&
    event.target === mix.timelineRootRef.value &&
    pageUi.isTrackPositionMode.value &&
    !mix.display.carouselVisible.value &&
    !splitDisabled.value &&
    mix.arrangementSelection.value.size === 1 &&
    !document.querySelector('[aria-modal="true"],.dialog-visible,:popover-open')
  ) {
    const row = mix.laneTracks.value
      .flat()
      .find((item) => mix.arrangementSelection.value.has(item.track.id))
    if (!row || row.track.fileMissing) return
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat)
      pageUi.trackSplits.select(row, { start: 0, end: mix.resolveTrackDurationSeconds(row.track) })
    return
  }
  const height = mod && (event.code === 'ArrowUp' || event.code === 'ArrowDown')
  const split = mod && (event.code === 'KeyE' || event.code === 'KeyJ')
  if (
    split &&
    (mix.display.carouselVisible.value ||
      (event.target instanceof Element &&
        event.target.closest('.sample-clip,[data-sample-clip],.sample-volume')) ||
      [...mix.arrangementSelection.value].some((id) => id.startsWith('sample:')))
  )
    return
  const navOrTrackKey =
    !mod &&
    (event.code === 'Home' ||
      event.code === 'End' ||
      event.code === 'KeyM' ||
      event.code === 'KeyS' ||
      event.code === 'Escape')
  if (
    !split &&
    !height &&
    !navOrTrackKey &&
    !(mod ? event.code === 'KeyK' : event.code === 'KeyB' || event.code === 'F9')
  )
    return
  if (
    document.querySelector('[aria-modal="true"],.dialog-visible,:popover-open') ||
    (event.target instanceof Element &&
      !(
        event.code === 'F9' &&
        event.target.matches(
          'input[data-live-fx],input[data-trial-mix],select[data-fx-period], [data-vst-rack] input[type=range], [data-vst-rack] select'
        )
      ) &&
      event.target.closest(
        'input,select,textarea,[contenteditable=true],[role=dialog],[role=combobox]'
      ))
  )
    return
  if (event.code === 'Escape') {
    if (
      props.carouselVisible ||
      !!pageUi.trackSplits.target.value ||
      pageUi.trackSplits.active.value ||
      audition.session.value
    )
      return
    const duration = mix.timelineDurationSec.value
    if (!(duration > 0)) return
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) {
      mix.scrollTimelineToRatio(Math.max(0, Math.min(1, mix.playheadSec.value / duration)))
    }
    return
  }
  if (event.code === 'Home' || event.code === 'End') {
    if (props.carouselVisible || !mix.tracks.value.length) return
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) {
      if (event.code === 'Home') {
        mix.playheadSec.value = 0
        mix.scrollTimelineToRatio(0)
      } else {
        const duration = mix.timelineDurationSec.value
        if (duration > 0) {
          mix.playheadSec.value = duration
          mix.scrollTimelineToRatio(1)
        }
      }
    }
    return
  }
  if (event.code === 'KeyM' || event.code === 'KeyS') {
    const selectedId =
      props.focusedId ||
      [...mix.arrangementSelection.value].find((id) => !id.startsWith('sample:')) ||
      ''
    if (!selectedId || !mix.tracks.value.some((track) => track.id === selectedId)) return
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) {
      if (event.code === 'KeyM') {
        mix.laneMonitor.toggleTrackMute(selectedId)
      } else {
        const activeSolo = mix.laneMonitor.trackSolo.value?.id === selectedId
        mix.laneMonitor.selectTrack(activeSolo ? null : selectedId)
      }
    }
    return
  }
  event.preventDefault()
  event.stopPropagation()
  if (split) {
    if (!event.repeat && !splitDisabled.value)
      void pageUi.trackSplits.command(event.code === 'KeyJ')
    return
  }
  if (height) {
    laneSize.value = stepStudioLaneHeight(
      laneSize.value || mix.laneHeight.value,
      event.code === 'ArrowUp' ? 1 : -1
    )
  } else if (!event.repeat) {
    if (event.code === 'KeyB') showGrid.value = !showGrid.value
    if (event.code === 'KeyK' && metronome.available.value) metronome.toggle()
    if (event.code === 'F9' && !recordDisabled.value) toggleRecording()
  }
}
onMounted(() => window.addEventListener('keydown', studioKey, true))
onScopeDispose(() => window.removeEventListener('keydown', studioKey, true))
function toggleDockPlayback() {
  if (audition.session.value) audition.toggle()
  else if (transportPlaying.value || transportDecoding.value) handleTransportStop()
  else handleTransportPlayFromStart()
}
function jumpToMixStart() {
  if (!mix.tracks.value.length) return
  mix.playheadSec.value = 0
  mix.scrollTimelineToRatio(0)
}
function centerPlayheadInView() {
  const duration = mix.timelineDurationSec.value
  if (!(duration > 0)) return
  mix.scrollTimelineToRatio(Math.max(0, Math.min(1, mix.playheadSec.value / duration)))
}
const remainingTimeLabel = computed(() =>
  mix.timelineDurationSec.value > 0
    ? '-' + formatPlayerTime(Math.max(0, mix.timelineDurationSec.value - mix.playheadSec.value))
    : undefined
)
const livePlayheadBpm = computed(() => {
  if (!mix.tracks.value.length) return ''
  const fallback = resolveDefaultGlobalBpmFromTracks(mix.tracks.value)
  const bpm = sampleMixtapeMasterGridBpmAtSec(
    mixtapeGlobalTempoEnvelope.value,
    mix.playheadSec.value,
    fallback
  )
  return Number.isFinite(bpm) && bpm > 0 ? bpm.toFixed(1) : ''
})
const masterClockGrid = computed(() => {
  if (!mix.tracks.value.length || mix.timelineDurationSec.value <= 0) return null
  return createMixtapeMasterGrid({
    points: mixtapeGlobalTempoEnvelope.value,
    fallbackBpm: resolveDefaultGlobalBpmFromTracks(mix.tracks.value),
    phaseOffsetSec: mixtapeGlobalTempoPhaseOffsetSec.value
  })
})
const musicalBarBeatLabel = computed(() => {
  const grid = masterClockGrid.value
  if (!grid) return ''
  const beat = Math.max(0, grid.mapSecToBeats(mix.playheadSec.value))
  const bar = Math.floor(beat / 4) + 1
  const beatInBar = Math.floor(beat % 4) + 1
  return `${bar}.${beatInBar}`
})
const musicalTotalBarsLabel = computed(() => {
  const grid = masterClockGrid.value
  if (!grid) return ''
  const totalBars = Math.max(1, Math.ceil(grid.mapSecToBeats(mix.timelineDurationSec.value) / 4))
  return `${totalBars} ${t('mixtape.studio.bars')}`
})
</script>
<template>
  <MixtapeTransportControls
    :panel-expanded="
      carouselVisible && mix.tracks.value.length
        ? null
        : !dockCollapsed && studioPanel !== 'timeline'
    "
    :playing="
      audition.session.value ? audition.playing.value : transportPlaying || transportDecoding
    "
    :audition="!!audition.session.value"
    :preparing="!!audition.session.value && !audition.ready.value"
    :preloading="transportPreloading"
    :decoding="transportDecoding"
    :current="playheadTimeLabel"
    :remaining="remainingTimeLabel"
    :duration="timelineDurationLabel"
    :bar-beat="musicalBarBeatLabel"
    :total-bars="musicalTotalBarsLabel"
    :bpm="livePlayheadBpm"
    :follow="followPlayheadEnabled"
    :volume="mixtapeWindowVolume"
    :can-previous="
      studioTransition
        ? !!studio.previousStudioTransition.value
        : mix.transitionNavigation.canPrevious.value
    "
    :can-next="
      studioTransition
        ? !!studio.nextStudioTransition.value
        : mix.transitionNavigation.canNext.value
    "
    @toggle-panel="studio.toggleDock"
    @jump="studio.navigateTransition"
    @jump-start="jumpToMixStart"
    @center-playhead="centerPlayheadInView"
    @toggle="toggleDockPlayback"
    @follow="handleToggleFollowPlayhead"
    @volume="handleMixtapeWindowVolumeChange"
    @open-tempo="studio.openTempoLane"
  >
    <template #leading>
      <div class="studio-footer-actions">
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :disabled="!canUndoMixParam || isRecording"
          :title="t('mixtape.studio.undo')"
          :shortcut="undoShortcut"
          @click="handleUndoMixParam"
        >
          {{ t('mixtape.studio.undo') }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :disabled="!pageUi.canRedoMixParam.value || isRecording"
          :title="t('mixtape.studio.redo')"
          :shortcut="redoShortcut"
          @click="pageUi.handleRedoMixParam"
        >
          {{ t('mixtape.studio.redo') }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          v-if="!carouselVisible"
          tag="button"
          wrapper-tag="span"
          type="button"
          data-track-split
          class="track-split-button"
          :title="t('mixtape.studio.trackSplit')"
          :aria-label="t('mixtape.studio.trackSplit')"
          :shortcut="formatChord('Mod+E')"
          :disabled="splitDisabled"
          @click="pageUi.trackSplits.command()"
          @contextmenu.prevent="audioMenu"
        >
          <svg
            viewBox="0 0 16 16"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
            aria-hidden="true"
          >
            <circle cx="4" cy="4" r="2.25" />
            <circle cx="4" cy="12" r="2.25" />
            <path d="m5.6 5.6 8.8 8m-8.8-3.2 8.8-8" />
          </svg>
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          v-if="!carouselVisible"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="track-split-menu"
          data-track-edit
          aria-haspopup="menu"
          :title="t('mixtape.studio.splitEdit')"
          :aria-label="t('mixtape.studio.splitEdit')"
          :disabled="splitDisabled"
          @click="audioMenu"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="m1 3 4 4 4-4" stroke="currentColor" fill="none" stroke-width="1.3" />
          </svg>
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="automation-record"
          :title="recordTitle"
          :aria-label="recordTitle"
          :aria-pressed="isRecording"
          shortcut="F9"
          :disabled="recordDisabled"
          @click="toggleRecording"
          ><span aria-hidden="true">{{ isRecording ? '■' : '●' }}</span></BubbleBoxTrigger
        >
        <button
          v-if="recorder.saveFailed.value"
          type="button"
          :disabled="recorder.busy.value"
          @click="recorder.discardFailedTake"
        >
          {{ t('mixtape.studio.discardRecording') }}
        </button>
        <MixtapeInsertTime
          v-if="!carouselVisible"
          :mix="mix"
          :ui="pageUi"
          :commit="commitTime"
          :blocked="isRecording || studio.inputRecorder.active.value || studio.presetBusy.value"
          @insert="loopRegion.clear()"
        />
        <MixtapeStudioPlaybackTools
          :mix="mix"
          :region="loopRegion"
          :metronome="metronome"
          :duration="mix.timelineDurationSec.value"
        />
      </div>
    </template>
    <template #trailing>
      <MixtapeStudioListening
        :mix="mix"
        :studio="studio"
        :listening="listening"
        :pending="audition.soloPending.value"
        :review-disabled="
          recorder.armed.value ||
          recorder.busy.value ||
          mix.outputRunning.value ||
          !!audition.session.value?.trackOverrides ||
          !!audition.soloEffect.value
        "
      />
      <MixtapeStudioSourceGridControls
        :mix="mix"
        :ui="pageUi"
        :focused-id="focusedId"
        :blocked="isRecording || studio.inputRecorder.active.value || recorder.busy.value"
        @error="emit('error', $event)"
      />
      <MixtapeTransportHealthBadge
        :mix="mix"
        :page-ui="pageUi"
        :studio="studio"
        :disabled="exportDisabled || recorder.busy.value || studio.inputRecorder.active.value"
        @output="emit('output')"
      />
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        class="studio-export"
        type="button"
        :shortcut="formatChord('Mod+Shift+E')"
        :title="t('mixtape.menuOutput')"
        :disabled="exportDisabled || recorder.busy.value || studio.inputRecorder.active.value"
        @click="emit('output')"
      >
        {{ t('mixtape.menuOutput') }}
      </BubbleBoxTrigger>
    </template>
  </MixtapeTransportControls>
</template>
<style scoped>
.studio-footer-actions {
  display: flex;
  gap: 4px;
  align-items: center;
}

.studio-footer-actions button,
.studio-export {
  font: inherit;
  font-size: 11px;
  color: var(--text);
  padding: 3px 7px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  cursor: pointer;
  white-space: nowrap;
}

.studio-footer-actions button:enabled:hover,
.studio-export:enabled:hover {
  background: var(--hover);
}

.studio-footer-actions button:enabled:is([aria-expanded='true'], [aria-pressed='true']) {
  border-color: var(--studio-amber);
  background: color-mix(in srgb, var(--studio-amber) 30%, var(--bg));
}

.studio-footer-actions button:disabled,
.studio-export:disabled {
  opacity: 0.5;
  cursor: default;
}

.studio-footer-actions .track-split-menu {
  display: grid;
  place-items: center;
  margin-left: -5px;
  width: 15px;
  height: 23px;
  padding: 0;
  border-radius: 0 3px 3px 0;
}
.studio-footer-actions .track-split-button {
  border-radius: 3px 0 0 3px;
  display: grid;
  place-items: center;
  width: 22px;
  height: 23px;
  padding: 0;
}
.automation-record {
  color: var(--studio-amber) !important;
}
.automation-record[aria-pressed='true'] {
  outline: 1px solid var(--studio-amber);
}
</style>
