<script setup lang="ts">
import { useMixtapeTransportToast } from './composables/mixtape/useMixtapeTransportToast'
import MixtapeStatusOverlays from './components/mixtape/MixtapeStatusOverlays.vue'
import MixtapeTransitionRuler from './components/mixtape/MixtapeTransitionRuler.vue'
import MixtapeTransitionLevelResult from './components/mixtape/MixtapeTransitionLevelResult.vue'
import { computed, ref, useTemplateRef, watch } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import titleComponent from '@renderer/components/titleComponent.vue'
import TitleBarAudioVisualizer from '@renderer/components/TitleBarAudioVisualizer.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import MixtapeDialogsLayer from '@renderer/components/MixtapeDialogsLayer.vue'
import MixtapeGlobalBpmEditor from '@renderer/components/mixtape/MixtapeGlobalBpmEditor.vue'
import MixtapeShortcutGuide from '@renderer/components/mixtape/MixtapeShortcutGuide.vue'
import MixtapeTransportControls from '@renderer/components/mixtape/MixtapeTransportControls.vue'
import MixtapeReviewFlag from './components/mixtape/MixtapeReviewFlag.vue'
import MixtapePositionLocks from '@renderer/components/mixtape/MixtapePositionLocks.vue'
import MixtapeRulerMarks from '@renderer/components/mixtape/MixtapeRulerMarks.vue'
import MixtapeArrangementLanes from './components/mixtape/MixtapeArrangementLanes.vue'
import MixtapeSampleClips from '@renderer/components/mixtape/MixtapeSampleClips.vue'
import { hasStemRangeEdits } from '@shared/mixtapeVocalOnly'
import MixtapeStemRangeMarks from '@renderer/components/mixtape/MixtapeStemRangeMarks.vue'
import MixtapeSampleSelection from '@renderer/components/mixtape/MixtapeSampleSelection.vue'
import MixtapeStemHandoff from '@renderer/components/mixtape/MixtapeStemHandoff.vue'
import MixtapeTrackLoopOverlay from '@renderer/components/mixtape/MixtapeTrackLoopOverlay.vue'
import MixtapeTrackCueOverlay from '@renderer/components/mixtape/MixtapeTrackCueOverlay.vue'
import MixtapeEnvelopeToolbar from '@renderer/components/mixtape/MixtapeEnvelopeToolbar.vue'
import MixtapeStudioTrackHeaders from './components/mixtape/MixtapeStudioTrackHeaders.vue'
import MixtapeStudioOverview from './components/mixtape/MixtapeStudioOverview.vue'
import MixtapeStudioMasterControls from './components/mixtape/MixtapeStudioMasterControls.vue'
import MixtapeStudioSourceGridControls from './components/mixtape/MixtapeStudioSourceGridControls.vue'
import MixtapeStudioTransitionBar from './components/mixtape/MixtapeStudioTransitionBar.vue'
import MixtapeStudioInspector from './components/mixtape/MixtapeStudioInspector.vue'
import MixtapeStudioCurveTabs from './components/mixtape/MixtapeStudioCurveTabs.vue'
import MixtapeStudioCurveView from './components/mixtape/MixtapeStudioCurveView.vue'
import MixtapeStudioTrackAutomation from './components/mixtape/MixtapeStudioTrackAutomation.vue'
import MixtapeStudioKeyBadge from './components/mixtape/MixtapeStudioKeyBadge.vue'
import MixtapeTrackPitchPopover from './components/mixtape/MixtapeTrackPitchPopover.vue'
import MixtapeStudioClipRuler from './components/mixtape/MixtapeStudioClipRuler.vue'
import { useMixtapeStudioUi } from './composables/mixtape/useMixtapeStudioUi'
import type { StudioCurveView } from './composables/mixtape/studioTransitionControls'
import {
  studioTempoLaneHeight,
  studioTimelineStyle
} from './composables/mixtape/studioTimelineGeometry'
import { useMixtape } from '@renderer/composables/useMixtape'
import { useMixtapePageUi } from '@renderer/composables/mixtape/useMixtapePageUi'
import { useMixtapeWindowUserGuide } from '@renderer/composables/mixtape/useMixtapeWindowUserGuide'
import UserGuideCard from '@renderer/components/userGuide/UserGuideCard.vue'

const arrangementLanes =
  useTemplateRef<InstanceType<typeof MixtapeArrangementLanes>>('arrangementLanes')
const masterTempoLaneExpanded = ref(false)
const guideTempoLaneExpanded = ref(false)
const tempoLaneExpanded = computed(
  () => masterTempoLaneExpanded.value || guideTempoLaneExpanded.value
)
const tempoLaneHeight = computed(() => studioTempoLaneHeight(tempoLaneExpanded.value))
const toast = useMixtapeTransportToast()
const studioCurveView = ref<StudioCurveView>('volume')

const mixtape = useMixtape({ tempoLaneExpanded })
const {
  t,
  locatedTrackId,
  mixtapeItemsLoading,
  mixtapePlaylistId,
  tracks,
  clearTimelineLayoutCache,
  updateTimelineWidth,
  scheduleTimelineDraw,
  scheduleFullPreRender,
  scheduleWorkerPreRender,
  laneIndices,
  laneHeight,
  laneTracks,
  renderZoomLevel,
  resolveTrackDurationSeconds,
  resolveTrackSourceDurationSeconds,
  resolveTrackBlockStyle,
  resolveTrackTitle,
  resolveTrackTitleWithOriginalMeta,
  formatArrangementKey,
  formatTrackBpm,
  isRawWaveformLoading,
  preRenderState,
  preRenderPercent,
  timelineRootRef,
  rulerRef,
  trackContextMenuVisible,
  trackContextMenuStyle,
  trackMenuMasterTempoChecked,
  beatAlignDialogVisible,
  beatAlignTrack,
  handleBeatAlignDialogCancel,
  handleBeatAlignGridDefinitionSave,
  transportPlaying,
  transportDecoding,
  transportPreloading,
  transportPreloadDone,
  transportPreloadTotal,
  transportPreloadPercent,
  playheadVisible,
  playheadSec,
  followPlayheadEnabled,
  playheadTimeLabel,
  timelineDurationLabel,
  rulerMinuteTicks,
  rulerInactiveStyle,
  timelinePlayheadStyle,
  handleTransportPlayFromStart,
  handleTransportStop,
  rulerNavigation,
  handleToggleFollowPlayhead,
  transportError,
  timelineScrollWrapRef,
  isTimelinePanning,
  handleTimelinePanStart,
  timelineScrollRef,
  timelineScrollbarOptions,
  timelineViewport,
  timelineContentWidth,
  timelineScrollLeft,
  timelineViewportWidth,
  timelineCanvasRef,
  bpmAnalysisActive,
  bpmAnalysisFailed,
  bpmAnalysisFailedCount,
  bpmAnalysisFailedReason,
  dismissBpmAnalysisFailure,
  retryBpmAnalysis,
  handleMixtapeSongDragEnter,
  handleMixtapeSongDragOver,
  handleMixtapeSongDragLeave,
  handleMixtapeSongDrop,
  sampleOutput,
  outputDialogVisible,
  chapterDialogVisible,
  chapterText,
  updateChapterText,
  closeChapterDialog,
  outputPath,
  outputFormat,
  outputFilename,
  outputRunning,
  outputProgressText,
  outputProgressPercent,
  handleOutputDialogConfirm,
  handleOutputDialogCancel,
  handleOutputCancelRunning,
  stemSeparationProgressVisible,
  stemSeparationProgressPercent,
  stemSeparationProgressText,
  stemSeparationRunningProgressLines,
  handleRetryTrackStem,
  autoGainDialogVisible,
  autoGainReferenceTrackId,
  autoGainReferenceFeedback,
  autoGainBusy,
  autoGainProgressText
} = mixtape

const {
  expandBpmLane,
  activeStep: userGuideActiveStep,
  activeBeat: userGuideActiveBeat,
  beatNumber: userGuideBeatNumber,
  beatCount: userGuideBeatCount,
  hasNextBeat: userGuideHasNextBeat,
  isRekordboxUser: userGuideIsRekordboxUser,
  confirmShow: userGuideConfirmShow,
  goNextBeat: goNextUserGuideBeat,
  dismissActiveStep: dismissUserGuideStep
} = useMixtapeWindowUserGuide(mixtapeItemsLoading)

watch(expandBpmLane, (expanded) => (guideTempoLaneExpanded.value = expanded), { immediate: true })

const pageUi = useMixtapePageUi({
  mixtape,
  masterTempoLaneExpanded,
  showToast: (message) => toast.showTransportToast(message, 'polite')
})
const {
  mixtapeWindowVolume,
  trackPitch,
  trackPitchTarget,
  toggleTrackPitch,
  closeTrackPitch,
  mixtapeWindowTitle,
  handleMixtapeWindowVolumeChange,
  titleMenus,
  handleTitleMenuOpen,
  stemPlaceholderStateByTrackId,
  positionLocks,
  savingPositionLock,
  togglePositionLock,
  timelineHandoffs,
  vocalOnlyAction,
  toggleVocalOnly,
  reviews,
  reviewMarkers,
  playDirectoryRow,
  timelineCommands,
  audition,
  transitionMove,

  overlapPreview,
  levelCheck,
  checkTransition,
  swapStems,
  openTrackMenu,
  applyStemSwap,
  envelopeEditor,
  envelopeLaneExpanded,
  isLoopParamMode,
  isSegmentSelectionActive,
  isStemMixMode,
  isTrackPositionMode,
  selectedMixParam,
  showEnvelopeCurve,
  showTrackEnvelopeEditor,
  resolveTrackLoopOverlay,
  resolveTrackLoopTrackUiState,
  handleTrackLoopGridLineClick,
  handleTrackLoopSelectLoop,
  handleTrackLoopRepeatStep,
  handleRemoveTrackLoop,
  timelineAdaptiveStyle,
  handleToggleMasterTempoLane,
  ascendingOrder,
  descendingOrder,
  autoGainHeaderTranslate,
  autoGainColumnMenuVisible,
  autoGainColumnMenuEvent,
  autoGainDialogColumns,
  autoGainSongColumns,
  autoGainSongTotalWidth,
  autoGainDialogSongs,
  autoGainSelectedRowKeys,
  handleAutoGainSongClick,
  handleAutoGainSongDragStart,
  handleAutoGainColumnsUpdate,
  handleAutoGainColumnClick,
  handleAutoGainHeaderContextMenu,
  handleAutoGainToggleColumnVisibility,
  handleAutoGainDialogCancelClick,
  handleAutoGainDialogConfirmClick,
  handleAutoGainSelectLoudestReferenceClick,
  handleAutoGainSelectQuietestReferenceClick,
  resolveVolumeSegmentMasks,
  canUndoMixParam,
  canSelectSample,
  sampleSelectionProps,
  sampleClipProps,
  projectGainBusy,
  handleUndoMixParam,
  pushExternalUndoStep,
  handleLaneTrackMouseDown,
  handleLaneTrackMouseDownCapture,
  handleZoomIn,
  handleZoomOut,
  isLightTheme,
  handleGlobalBpmTrackTargetsSync
} = pageUi

const {
  studioTrackAreaStyle,
  studioRows,
  hasStudioSampleSource,
  studioTransition,
  previousStudioTransition,
  nextStudioTransition,
  studioCurveCenter,
  studioCategory,
  selectStudioCurve,
  selectStudioCategory,
  transitionEffects,
  studioTransitionNames,
  selectStudioTransition,
  openStudioTransition,
  openTrackMenuTransition,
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
  lengthOptions,
  resizeStudioTransition,
  hasStudioCurve,
  stemPreparation,
  prepareStudioStems
} = useMixtapeStudioUi(mixtape, pageUi, tempoLaneHeight, toast.showTransportToast)

watch(transportError, (message) => {
  const text = String(message || '').trim()
  if (!text) return
  toast.showTransportToast(text)
  transportError.value = ''
})
function toggleDockPlayback() {
  if (audition.session.value) audition.toggle()
  else if (transportPlaying.value || transportDecoding.value) handleTransportStop()
  else handleTransportPlayFromStart()
}
function onStudioMasterChanged() {
  if (audition.session.value) audition.refreshMaster()
  else if (transportPlaying.value || transportDecoding.value)
    void mixtape.startTransportFrom(playheadSec.value)
}
function toggleMenuReview() {
  const ids = overlapPreview.value?.reviewIds
  mixtape.closeTrackContextMenu()
  if (ids) void reviews.toggle(ids)
}
</script>
<template>
  <div
    class="mixtape-shell mixtape-studio"
    :class="{
      'is-light-theme': isLightTheme,
      'is-dark-theme': !isLightTheme
    }"
    @dragenter="handleMixtapeSongDragEnter"
    @dragover="handleMixtapeSongDragOver"
    @dragleave="handleMixtapeSongDragLeave"
    @drop="handleMixtapeSongDrop"
  >
    <div class="mixtape-title-wrap">
      <titleComponent
        control-prefix="mixtapeWindow"
        max-event-channel="mixtapeWindow-max"
        :title-text="mixtapeWindowTitle"
        :menu-override="titleMenus"
        :enable-menu-hotkeys="false"
        @open-dialog="handleTitleMenuOpen"
      >
        <template #rightExtra>
          <MixtapeStudioCurveView v-model="studioCurveView" />
          <MixtapeShortcutGuide :stem-mode="isStemMixMode" />
          <TitleBarAudioVisualizer target="mixtapeWindow" />
        </template>
      </titleComponent>
    </div>
    <div class="mixtape-window">
      <section class="mixtape-body">
        <div class="mixtape-main">
          <section
            ref="timelineRootRef"
            @keydown="timelineCommands.keydown"
            @copy="arrangementLanes?.clipboard($event)"
            @cut="arrangementLanes?.clipboard($event)"
            @paste="arrangementLanes?.clipboard($event)"
            class="timeline"
            tabindex="0"
            :aria-label="t('mixtape.shortcuts.timeline')"
            data-user-guide-target="mixtape-timeline"
            :style="[timelineAdaptiveStyle, studioTimelineStyle]"
          >
            <div class="timeline-primary-zone">
              <MixtapeStudioTrackHeaders
                :mix="mixtape"
                :tempo-expanded="tempoLaneExpanded"
                :tempo-height="tempoLaneHeight"
                :can-edit-tempo="tracks.length > 0"
                :has-transitions="studioRows.length > 0"
                :sample-mode="hasStudioSampleSource && selectedMixParam === 'sample'"
                :eq-overview="studioCurveView === 'eq' && isTrackPositionMode"
                :sample-import-disabled="arrangementLanes?.sampleImportDisabled ?? true"
                :record-tempo-edit="pushExternalUndoStep"
                @add-sample="(lane) => arrangementLanes?.chooseSamples(lane)"
                @tempo="handleToggleMasterTempoLane"
                @monitor="(lane, mode) => arrangementLanes?.monitor(lane, mode)"
              />
              <MixtapeStudioOverview :mix="mixtape" />
              <div class="timeline-ruler-wrap">
                <div
                  ref="rulerRef"
                  class="timeline-ruler timeline-ruler--pannable"
                  v-on="rulerNavigation"
                >
                  <MixtapeTransitionRuler
                    v-if="audition.session.value"
                    :move="transitionMove"
                    :range-style="audition.rulerStyle.value"
                  />
                  <i
                    v-else-if="studioTransition || pageUi.currentTransition.value"
                    aria-hidden="true"
                    class="current-transition-range"
                    :style="audition.markRange(studioTransition || pageUi.currentTransition.value)"
                  />
                  <i
                    v-if="audition.filterActive.value"
                    class="filter-ruler-range"
                    :style="audition.filterRulerStyle.value"
                    aria-hidden="true"
                  />
                  <MixtapeRulerMarks
                    v-bind="{
                      rulerMinuteTicks,
                      rulerInactiveStyle
                    }"
                  />
                </div>
              </div>
              <MixtapeStudioTransitionBar
                :rows="studioRows"
                :active="studioTransition"
                :scale="mixtape.resolveSampleTimelineScale()"
                :scroll-left="timelineScrollLeft"
                :viewport-width="timelineViewportWidth"
                :title-of="resolveTrackTitle"
                @select="selectStudioTransition"
                @audition="auditionStudioTransition"
              />
              <div
                ref="timelineScrollWrapRef"
                class="timeline-scroll-wrap"
                :class="{ 'is-panning': isTimelinePanning }"
                :style="studioTrackAreaStyle"
                @mousedown="handleTimelinePanStart"
              >
                <OverlayScrollbarsComponent
                  ref="timelineScrollRef"
                  class="timeline-scroll"
                  :options="timelineScrollbarOptions"
                  element="div"
                  defer
                >
                  <div
                    ref="timelineViewport"
                    id="mixtape-timeline-content"
                    class="timeline-viewport"
                    :style="{
                      width: `${timelineContentWidth}px`,
                      '--timeline-scroll-left': `${timelineScrollLeft}px`,
                      '--timeline-viewport-width': `${timelineViewportWidth}px`
                    }"
                  >
                    <MixtapeGlobalBpmEditor
                      @save-failed="toast.showTransportToast(t('mixtape.masterBpmSaveFailed'))"
                      visible
                      :expanded="tempoLaneExpanded"
                      :is-light-theme="isLightTheme"
                      :playlist-id="mixtapePlaylistId"
                      :tracks="tracks"
                      :height-px="tempoLaneHeight"
                      :render-zoom-level="renderZoomLevel"
                      :timeline-scroll-left="timelineScrollLeft"
                      :timeline-viewport-width="timelineViewportWidth"
                      :playhead-sec="playheadSec"
                      :playhead-visible="playheadVisible"
                      :timeline-content-width="timelineContentWidth"
                      :resolve-track-duration-seconds="resolveTrackDurationSeconds"
                      :resolve-track-source-duration-seconds="resolveTrackSourceDurationSeconds"
                      :push-external-undo-step="pushExternalUndoStep"
                      :on-tracks-sync="handleGlobalBpmTrackTargetsSync"
                      :on-envelope-preview-changed="
                        () => {
                          clearTimelineLayoutCache()
                          updateTimelineWidth(false)
                          scheduleTimelineDraw()
                        }
                      "
                      :on-envelope-committed="
                        () => {
                          clearTimelineLayoutCache()
                          updateTimelineWidth(false)
                          scheduleTimelineDraw()
                          scheduleFullPreRender()
                          scheduleWorkerPreRender()
                        }
                      "
                    />
                    <MixtapeArrangementLanes
                      ref="arrangementLanes"
                      v-slot="{ selection }"
                      :mix="mixtape"
                      :position="isTrackPositionMode"
                      :sample-lanes="sampleClipProps.displayLanes"
                      :record="pushExternalUndoStep"
                      :audition-active="!!audition.session.value"
                      @message="toast.showTransportToast"
                      @close-audition="audition.close"
                    >
                      <div
                        v-for="laneIndex in laneIndices"
                        :key="laneIndex"
                        class="timeline-lane"
                        :data-arrangement-lane="laneIndex"
                      >
                        <div
                          class="lane-body"
                          :class="{ 'has-overlap-preview': overlapPreview?.lanes.has(laneIndex) }"
                          :style="{ height: `${laneHeight}px`, minHeight: `${laneHeight}px` }"
                        >
                          <bubbleBoxTrigger
                            v-for="item in laneTracks[laneIndex]"
                            :key="`${item.track.id}-${item.startX}`"
                            tag="div"
                            class="lane-track"
                            :data-mixtape-item-id="item.track.id"
                            :class="{
                              'arrangement-selected': selection.has(item.track.id),
                              'is-located': locatedTrackId === item.track.id,
                              'is-loop-mode': isLoopParamMode,
                              'is-loop-selecting': resolveTrackLoopTrackUiState(item.track)
                                .selecting,
                              'is-loop-disabled': resolveTrackLoopTrackUiState(item.track).disabled,
                              'is-loop-selected': resolveTrackLoopTrackUiState(item.track)
                                .selectedLoop,
                              'is-stem-pending':
                                stemPlaceholderStateByTrackId[item.track.id]?.kind === 'pending',
                              'is-stem-running':
                                stemPlaceholderStateByTrackId[item.track.id]?.kind === 'running',
                              'is-stem-failed':
                                stemPlaceholderStateByTrackId[item.track.id]?.kind === 'failed'
                            }"
                            :style="resolveTrackBlockStyle(item)"
                            :title="
                              isTrackPositionMode
                                ? t('mixtape.positionModeTrackHoverHint')
                                : undefined
                            "
                            :show-delay="240"
                            :hide-delay="60"
                            :show-when-mouse-idle="true"
                            :interactive="false"
                            :max-width="260"
                            @mousedown.capture="handleLaneTrackMouseDownCapture(item, $event)"
                            @animationend.self="locatedTrackId = ''"
                            @mousedown.stop="handleLaneTrackMouseDown(item, $event)"
                            @contextmenu.stop.prevent="openTrackMenu(item, $event)"
                          >
                            <div class="lane-track__mute-segments">
                              <div
                                v-for="segment in resolveVolumeSegmentMasks(item)"
                                :key="`volume-mute-${item.track.id}-${segment.key}`"
                                class="lane-track__mute-segment"
                                :style="{
                                  left: `${segment.left}%`,
                                  width: `${segment.width}%`
                                }"
                              ></div>
                            </div>
                            <MixtapeStemRangeMarks
                              v-if="hasStemRangeEdits(item.track)"
                              :track="item.track"
                              :duration="resolveTrackDurationSeconds(item.track)"
                            />
                            <MixtapeSampleSelection
                              v-if="canSelectSample(item)"
                              v-bind="sampleSelectionProps(item)"
                            />
                            <MixtapeTrackLoopOverlay
                              :item="item"
                              :overlay="resolveTrackLoopOverlay(item)"
                              :loop-edit-mode="isLoopParamMode"
                              :handle-track-loop-grid-line-click="handleTrackLoopGridLineClick"
                              :handle-track-loop-select-loop="handleTrackLoopSelectLoop"
                              :handle-track-loop-repeat-step="handleTrackLoopRepeatStep"
                              :handle-track-loop-remove="handleRemoveTrackLoop"
                            />
                            <MixtapeTrackCueOverlay
                              :item="item"
                              :source-duration-sec="resolveTrackSourceDurationSeconds(item.track)"
                              :render-zoom="renderZoomLevel"
                              :top-offset-px="!item.track.fileMissing && item.width >= 44 ? 34 : 20"
                            />
                            <MixtapeStudioTrackAutomation
                              v-if="!item.track.fileMissing"
                              :editor="envelopeEditor"
                              :item="item"
                              :duration="resolveTrackDurationSeconds(item.track)"
                              :view="selectedMixParam === 'sample' ? 'waveform' : studioCurveView"
                              :param="selectedMixParam"
                              :editable="showTrackEnvelopeEditor && hasStudioCurve(item.track.id)"
                              :segment-mode="isSegmentSelectionActive"
                              :editing-stems="
                                studioCategory === 'stems' &&
                                !!studioTransition?.items.some(
                                  ({ track }) => track.id === item.track.id
                                )
                              "
                              :visible="
                                item.startX < timelineScrollLeft + timelineViewportWidth &&
                                item.startX + item.width > timelineScrollLeft
                              "
                              @select-stem="selectStudioCurve"
                            />
                            <div
                              v-if="stemPlaceholderStateByTrackId[item.track.id]"
                              class="lane-track__stem-placeholder"
                              :class="`is-${stemPlaceholderStateByTrackId[item.track.id].kind}`"
                            >
                              <div class="lane-track__stem-placeholder-top">
                                <span class="lane-track__stem-placeholder-pill">
                                  {{ stemPlaceholderStateByTrackId[item.track.id].label }}
                                </span>
                                <span
                                  v-if="
                                    stemPlaceholderStateByTrackId[item.track.id].percent !== null
                                  "
                                  class="lane-track__stem-placeholder-percent"
                                >
                                  {{ stemPlaceholderStateByTrackId[item.track.id].percent }}%
                                </span>
                              </div>
                              <div class="lane-track__stem-placeholder-detail">
                                {{ stemPlaceholderStateByTrackId[item.track.id].detail }}
                              </div>
                              <div
                                class="lane-track__stem-placeholder-bar"
                                :class="{
                                  'is-indeterminate':
                                    stemPlaceholderStateByTrackId[item.track.id].kind === 'pending'
                                }"
                              >
                                <div
                                  class="lane-track__stem-placeholder-fill"
                                  :class="{
                                    'is-indeterminate':
                                      stemPlaceholderStateByTrackId[item.track.id].kind ===
                                      'pending'
                                  }"
                                  :style="
                                    stemPlaceholderStateByTrackId[item.track.id].kind !== 'running'
                                      ? undefined
                                      : {
                                          width: `${stemPlaceholderStateByTrackId[item.track.id].percent}%`
                                        }
                                  "
                                ></div>
                              </div>
                              <div
                                v-if="
                                  stemPlaceholderStateByTrackId[item.track.id].kind === 'failed'
                                "
                                class="lane-track__stem-placeholder-actions"
                              >
                                <button
                                  class="lane-track__stem-retry-btn"
                                  type="button"
                                  @mousedown.stop.prevent
                                  @click.stop="handleRetryTrackStem(item.track.id)"
                                >
                                  {{ t('common.retry') }}
                                </button>
                              </div>
                            </div>
                            <div class="lane-track__meta">
                              <MixtapeStudioKeyBadge
                                v-if="item.width >= 36 && !item.track.fileMissing"
                                editable
                                :musical-key="formatArrangementKey(item.track)"
                                :expanded="trackPitchTarget?.id === item.track.id"
                                :disabled="outputRunning"
                                @edit="toggleTrackPitch(item.track.id, $event)"
                              />
                              <div class="lane-track__meta-title">
                                {{ item.track.mixOrder }}.
                                {{
                                  item.track.fileMissing
                                    ? resolveTrackTitleWithOriginalMeta(item.track)
                                    : resolveTrackTitle(item.track)
                                }}
                              </div>
                              <span v-if="item.width >= 190" class="studio-clip-bpm">
                                {{ formatTrackBpm(item.track.originalBpm ?? item.track.bpm) }}
                                {{ t('mixtape.bpm') }}
                              </span>
                            </div>
                            <MixtapeStudioClipRuler
                              v-if="
                                !item.track.fileMissing &&
                                item.width >= 44 &&
                                item.startX < timelineScrollLeft + timelineViewportWidth &&
                                item.startX + item.width > timelineScrollLeft
                              "
                              :item="item"
                              :source-duration-sec="resolveTrackSourceDurationSeconds(item.track)"
                              :render-zoom="renderZoomLevel"
                            />
                            <div v-if="isRawWaveformLoading(item.track)" class="lane-loading">
                              {{ t('mixtape.rawWaveformLoading') }}
                            </div>
                          </bubbleBoxTrigger>
                          <span
                            v-if="overlapPreview?.lanes.has(laneIndex)"
                            class="lane-overlap-preview"
                            aria-hidden="true"
                            :style="overlapPreview.style"
                          ></span>
                          <MixtapeReviewFlag
                            v-for="mark in reviewMarkers.filter((m) => m.lane === laneIndex)"
                            :key="mark.row.start"
                            class="timeline-review-flag"
                            :style="{ left: mark.left + 'px', top: 2 + mark.stack * 21 + 'px' }"
                            marked
                            playback
                            :label="
                              t('mixtape.review.listen', {
                                names: mark.row.items
                                  .map((i) => resolveTrackTitle(i.track))
                                  .join(' → ')
                              })
                            "
                            @activate="playDirectoryRow(mark.row)"
                          />
                          <MixtapePositionLocks
                            :markers="positionLocks"
                            :lane="laneIndex"
                            :busy="savingPositionLock"
                            @toggle="togglePositionLock"
                          />
                          <MixtapeStemHandoff
                            v-for="pair in timelineHandoffs.filter(
                              (p) =>
                                Math.min(p.outgoing.item.laneIndex, p.incoming.item.laneIndex) ===
                                laneIndex
                            )"
                            :key="pair.key"
                            :pair="pair"
                            :editor="envelopeEditor"
                            :lane-height="laneHeight"
                            @audition="mixtape.startTransportFrom"
                          />
                        </div>
                      </div>
                      <div
                        v-for="lane in 2"
                        :key="'sample-' + lane"
                        class="studio-sample-lane"
                        :data-sample-row="lane - 1"
                      ></div>
                      <MixtapeSampleClips v-bind="sampleClipProps" :selection="selection" />
                    </MixtapeArrangementLanes>
                  </div>
                </OverlayScrollbarsComponent>
                <canvas ref="timelineCanvasRef" class="timeline-waveform-canvas"></canvas>
                <div v-if="studioTransition" class="studio-transition-visual" aria-hidden="true">
                  <div
                    class="studio-selected-transition"
                    :style="audition.markRange(studioTransition)"
                  ></div>
                </div>
                <MixtapeStudioCurveTabs
                  v-if="studioCurveCenter !== null"
                  :center="studioCurveCenter"
                  :param="selectedMixParam"
                  :category="studioCategory"
                  @select="selectStudioCurve"
                  @category="selectStudioCategory"
                />
                <div v-if="preRenderState.active" class="timeline-preload">
                  <div class="preload-card">
                    <div class="preload-title">
                      {{ t('mixtape.waveformPreparing') }} {{ preRenderPercent }}%
                    </div>
                    <div class="preload-bar">
                      <div
                        class="preload-bar__fill"
                        :style="{ width: `${preRenderPercent}%` }"
                      ></div>
                    </div>
                    <div class="preload-sub">
                      {{ preRenderState.done }} / {{ preRenderState.total }}
                    </div>
                  </div>
                </div>
              </div>
              <div
                v-if="playheadVisible && timelinePlayheadStyle"
                class="timeline-primary-playhead"
                :style="timelinePlayheadStyle"
              ></div>
            </div>
          </section>
        </div>
        <MixtapeStudioInspector
          v-if="studioTransition"
          :names="studioTransitionNames"
          :audition="!!audition.session.value"
          :param="selectedMixParam"
          :category="studioCategory"
          :can-previous="!!previousStudioTransition"
          :can-next="!!nextStudioTransition"
          :effects="transitionEffects"
          :stem-preparation="stemPreparation"
          :preset-busy="presetBusy"
          :can-undo-preset="canUndoStudioPreset"
          :can-reset-curve="canResetStudioCurve"
          @prepare-stems="prepareStudioStems"
          :length-options="lengthOptions"
          @resize="resizeStudioTransition"
          @select="selectStudioCurve"
          @category="selectStudioCategory"
          @navigate="
            (direction) => {
              const row = direction < 0 ? previousStudioTransition : nextStudioTransition
              if (row) selectStudioTransition(row)
            }
          "
          @preset="applyStudioPreset"
          @undo-preset="undoStudioPreset"
          @stem-fade="applyStudioStemFade"
          @reset-curve="resetStudioCurve"
          @audition="auditionStudioTransition()"
          @close="closeStudioTransition"
        >
          <MixtapeEnvelopeToolbar
            v-if="showEnvelopeCurve && studioCategory !== 'effects'"
            :editor="envelopeEditor"
            :disabled="projectGainBusy || !!stemPreparation"
            :expanded="envelopeLaneExpanded"
            @toggle-expanded="envelopeLaneExpanded = !envelopeLaneExpanded"
          />
        </MixtapeStudioInspector>
      </section>
      <MixtapeTransportControls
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
        :can-previous="mixtape.transitionNavigation.canPrevious.value"
        :can-next="mixtape.transitionNavigation.canNext.value"
        @jump="mixtape.transitionNavigation.jump"
        @toggle="toggleDockPlayback"
        @zoom-in="handleZoomIn"
        @zoom-out="handleZoomOut"
        @follow="handleToggleFollowPlayhead"
        @volume="handleMixtapeWindowVolumeChange"
        @volume-step="handleMixtapeWindowVolumeChange(mixtapeWindowVolume + $event)"
      >
        <template #leading>
          <div class="studio-footer-actions">
            <button type="button" :disabled="!canUndoMixParam" @click="handleUndoMixParam">
              {{ t('mixtape.studio.undo') }}
            </button>
            <button
              type="button"
              :aria-pressed="isTrackPositionMode && !studioTransition"
              @click="closeStudioTransition"
            >
              {{ t('mixtape.mixParamPosition') }}
            </button>
            <bubbleBoxTrigger
              wrapper-tag="span"
              tag="button"
              type="button"
              class="studio-edit-transition"
              :disabled="!studioRows.length"
              :aria-expanded="!!studioTransition"
              :title="
                t(
                  studioRows.length
                    ? 'mixtape.studio.editTransitionHint'
                    : 'mixtape.studio.editTransitionEmpty'
                )
              "
              @click="openStudioTransition"
            >
              {{ t('mixtape.studio.editTransition') }}
            </bubbleBoxTrigger>
            <bubbleBoxTrigger
              wrapper-tag="span"
              tag="button"
              type="button"
              :disabled="!hasStudioSampleSource"
              :aria-pressed="hasStudioSampleSource && selectedMixParam === 'sample'"
              :title="
                t(
                  hasStudioSampleSource
                    ? 'mixtape.sampleSelectionHint'
                    : 'mixtape.studio.sampleEmpty'
                )
              "
              @click="openStudioSample"
            >
              {{ t('mixtape.studio.selectSample') }}
            </bubbleBoxTrigger>
          </div>
        </template>
        <template #trailing>
          <MixtapeStudioSourceGridControls
            :mix="mixtape"
            :audition="audition"
            @error="toast.showTransportToast($event)"
          />
          <MixtapeStudioMasterControls
            :busy="outputRunning"
            @change="onStudioMasterChanged"
            @error="toast.showTransportToast($event)"
          />
          <button
            class="studio-export"
            type="button"
            :disabled="
              !pageUi.canOutputFromTitle.value ||
              sampleClipProps.busy ||
              arrangementLanes?.sampleMutePending
            "
            @click="handleTitleMenuOpen('mixtape.menuOutput')"
          >
            {{ t('mixtape.menuOutput') }}
          </button>
        </template>
      </MixtapeTransportControls>
    </div>
    <MixtapeDialogsLayer
      :t="t"
      :transport-preloading="transportPreloading"
      :transport-preload-done="transportPreloadDone"
      :transport-preload-total="transportPreloadTotal"
      :transport-preload-percent="transportPreloadPercent"
      :stem-separation-progress-visible="stemSeparationProgressVisible"
      :stem-separation-progress-percent="stemSeparationProgressPercent"
      :stem-separation-progress-text="stemSeparationProgressText"
      :stem-separation-running-progress-lines="stemSeparationRunningProgressLines"
      :bpm-analysis-active="bpmAnalysisActive"
      :bpm-analysis-failed="bpmAnalysisFailed"
      :bpm-analysis-failed-count="bpmAnalysisFailedCount"
      :bpm-analysis-failed-reason="bpmAnalysisFailedReason"
      :retry-bpm-analysis="retryBpmAnalysis"
      :dismiss-bpm-analysis-failure="dismissBpmAnalysisFailure"
      :auto-gain-busy="autoGainBusy"
      :auto-gain-dialog-visible="autoGainDialogVisible"
      :auto-gain-progress-text="autoGainProgressText"
      :output-running="outputRunning"
      :output-progress-text="outputProgressText"
      :output-progress-percent="outputProgressPercent"
      :auto-gain-reference-feedback="autoGainReferenceFeedback"
      :auto-gain-dialog-columns="autoGainDialogColumns"
      :auto-gain-song-columns="autoGainSongColumns"
      :auto-gain-song-total-width="autoGainSongTotalWidth"
      :auto-gain-dialog-songs="autoGainDialogSongs"
      :auto-gain-selected-row-keys="autoGainSelectedRowKeys"
      :auto-gain-column-menu-visible="autoGainColumnMenuVisible"
      :auto-gain-column-menu-event="autoGainColumnMenuEvent"
      :auto-gain-header-translate="autoGainHeaderTranslate"
      :ascending-order="ascendingOrder"
      :descending-order="descendingOrder"
      :mixtape-playlist-id="mixtapePlaylistId"
      :handle-auto-gain-columns-update="handleAutoGainColumnsUpdate"
      :handle-auto-gain-column-click="handleAutoGainColumnClick"
      :handle-auto-gain-header-context-menu="handleAutoGainHeaderContextMenu"
      :handle-auto-gain-toggle-column-visibility="handleAutoGainToggleColumnVisibility"
      :handle-auto-gain-song-click="handleAutoGainSongClick"
      @update:auto-gain-column-menu-visible="autoGainColumnMenuVisible = $event"
      :handle-auto-gain-song-drag-start="handleAutoGainSongDragStart"
      :handle-auto-gain-select-loudest-reference-click="handleAutoGainSelectLoudestReferenceClick"
      :handle-auto-gain-select-quietest-reference-click="handleAutoGainSelectQuietestReferenceClick"
      :handle-auto-gain-dialog-cancel-click="handleAutoGainDialogCancelClick"
      :handle-auto-gain-dialog-confirm-click="handleAutoGainDialogConfirmClick"
      :auto-gain-reference-track-id="autoGainReferenceTrackId"
      :selection-output="sampleOutput?.selection"
      :sample-source-kind="sampleOutput?.clip?.kind"
      :sample-output-name="sampleOutput?.filename"
      :output-dialog-visible="outputDialogVisible"
      :chapter-dialog-visible="chapterDialogVisible"
      :chapter-text="chapterText"
      :handle-chapter-dialog-close="closeChapterDialog"
      :handle-chapter-text-update="updateChapterText"
      :output-path="outputPath"
      :output-format="outputFormat"
      :output-filename="outputFilename"
      :handle-output-dialog-confirm="handleOutputDialogConfirm"
      :handle-output-dialog-cancel="handleOutputDialogCancel"
      :handle-output-cancel-running="handleOutputCancelRunning"
      :vocal-only-label="vocalOnlyAction?.label"
      @toggle-vocal-only="toggleVocalOnly"
      :can-check-transition="!!overlapPreview"
      :review-marked="!!overlapPreview && reviews.has(overlapPreview.reviewIds)"
      :review-available="reviews.ready.value && !reviews.busy.value"
      @review-transition="toggleMenuReview"
      @edit-transition="openTrackMenuTransition()"
      @audition-transition="openTrackMenuTransition(true)"
      @check-transition="checkTransition"
      :swap-stems="swapStems"
      :apply-stem-swap="applyStemSwap"
      :track-context-menu-visible="trackContextMenuVisible"
      :source-menu="pageUi.sourceMenu"
      :track-context-menu-style="trackContextMenuStyle"
      :handle-track-menu-adjust-grid="mixtape.handleTrackMenuAdjustGrid"
      :handle-track-menu-toggle-master-tempo="mixtape.handleTrackMenuToggleMasterTempo"
      :handle-track-menu-remove-from-mixtape="mixtape.handleTrackMenuRemoveFromMixtape"
      :track-menu-master-tempo-checked="trackMenuMasterTempoChecked"
      :beat-align-dialog-visible="beatAlignDialogVisible"
      :beat-align-track="beatAlignTrack"
      :beat-align-window-volume="mixtapeWindowVolume"
      :resolve-track-title="resolveTrackTitle"
      :handle-beat-align-grid-definition-save="handleBeatAlignGridDefinitionSave"
      :handle-beat-align-dialog-cancel="handleBeatAlignDialogCancel"
    />
    <MixtapeTrackPitchPopover
      v-if="trackPitchTarget && trackPitch.track.value"
      :key="trackPitchTarget.id"
      :anchor="trackPitchTarget.anchor"
      :tool="trackPitch"
      @close="closeTrackPitch"
    />
    <MixtapeTransitionLevelResult
      v-if="levelCheck.result.value"
      :state="levelCheck.result.value"
      @close="levelCheck.close"
      @audition="levelCheck.audition"
    />
    <MixtapeStatusOverlays :mix="mixtape" :toast="toast" />
    <UserGuideCard
      v-if="userGuideActiveStep && !userGuideConfirmShow"
      :key="userGuideActiveStep"
      :step="userGuideActiveStep"
      :beat="userGuideActiveBeat"
      :rekordbox-user="userGuideIsRekordboxUser"
      :beat-number="userGuideBeatNumber"
      :beat-count="userGuideBeatCount"
      :has-next="userGuideHasNextBeat"
      @next="goNextUserGuideBeat"
      @skip="dismissUserGuideStep"
    />
  </div>
</template>

<style scoped lang="scss" src="./Mixtape.scss"></style>
