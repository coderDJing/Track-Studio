<script setup lang="ts">
import MixtapeStudioListening from './MixtapeStudioListening.vue'
import type { useStudioListening } from '../../composables/mixtape/useStudioListening'
import { computed, onMounted, onScopeDispose } from 'vue'
import { stepStudioLaneHeight } from '../../composables/mixtape/studioTimelineGeometry'
import MixtapeTransportControls from './MixtapeTransportControls.vue'
import MixtapeStudioSourceGridControls from './MixtapeStudioSourceGridControls.vue'
import MixtapeInsertTime from './MixtapeInsertTime.vue'
import MixtapeStudioPlaybackTools from './MixtapeStudioPlaybackTools.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapePageUi } from '../../composables/mixtape/useMixtapePageUi'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import type { useStudioLoopRegion } from '../../composables/mixtape/useStudioLoopRegion'
import { useStudioMetronome } from '../../composables/mixtape/studioMetronome'
const { mix, pageUi, studio, loopRegion, listening } = defineProps<{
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
  carouselVisible: boolean
  exportDisabled: boolean
}>()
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
function studioKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey) return
  const mod = event.ctrlKey || event.metaKey
  const height = mod && (event.code === 'ArrowUp' || event.code === 'ArrowDown')
  if (!height && !(mod ? event.code === 'KeyK' : event.code === 'KeyB' || event.code === 'F9'))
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
  event.preventDefault()
  event.stopPropagation()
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
    :duration="timelineDurationLabel"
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
    @toggle="toggleDockPlayback"
    @follow="handleToggleFollowPlayhead"
    @volume="handleMixtapeWindowVolumeChange"
  >
    <template #leading>
      <div class="studio-footer-actions">
        <button
          type="button"
          :disabled="!canUndoMixParam || isRecording"
          @click="handleUndoMixParam"
        >
          {{ t('mixtape.studio.undo') }}
        </button>
        <button
          type="button"
          :disabled="!pageUi.canRedoMixParam.value || isRecording"
          @click="pageUi.handleRedoMixParam"
        >
          {{ t('mixtape.studio.redo') }}
        </button>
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
        :audition="audition"
        @error="emit('error', $event)"
      />
      <button
        class="studio-export"
        type="button"
        :disabled="exportDisabled || recorder.busy.value || studio.inputRecorder.active.value"
        @click="emit('output')"
      >
        {{ t('mixtape.menuOutput') }}
      </button>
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

.automation-record {
  color: var(--studio-amber) !important;
}
.automation-record[aria-pressed='true'] {
  outline: 1px solid var(--studio-amber);
}
</style>
