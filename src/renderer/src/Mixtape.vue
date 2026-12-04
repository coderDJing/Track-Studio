<script setup lang="ts">
import MixtapeAuditionTools from './components/mixtape/MixtapeAuditionTools.vue'
import { useMixtapeTransportToast } from './composables/mixtape/useMixtapeTransportToast'
import MixtapeStatusOverlays from './components/mixtape/MixtapeStatusOverlays.vue'
import MixtapeArrangementPanels from './components/mixtape/MixtapeArrangementPanels.vue'
import MixtapeTransitionRuler from './components/mixtape/MixtapeTransitionRuler.vue'
import MixtapeTransitionLevelResult from './components/mixtape/MixtapeTransitionLevelResult.vue'
import { ref, useTemplateRef, watch } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import titleComponent from '@renderer/components/titleComponent.vue'
import TitleBarAudioVisualizer from '@renderer/components/TitleBarAudioVisualizer.vue'
import { useMixtapeShortcutLabels } from '@renderer/composables/mixtape/useMixtapeShortcutLabels'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import MixtapeDialogsLayer from '@renderer/components/MixtapeDialogsLayer.vue'
import MixtapeEnvelopeLegend from './components/mixtape/MixtapeEnvelopeLegend.vue'
import MixtapeEnvelopePreviewTrack from '@renderer/components/mixtape/MixtapeEnvelopePreviewTrack.vue'
import MixtapeGlobalBpmEditor from '@renderer/components/mixtape/MixtapeGlobalBpmEditor.vue'
import MixtapeShortcutGuide from '@renderer/components/mixtape/MixtapeShortcutGuide.vue'
import MixtapeToolRail from '@renderer/components/mixtape/MixtapeToolRail.vue'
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
import MixtapeProjectGainButtons from '@renderer/components/mixtape/MixtapeProjectGainButtons.vue'
import MixtapeEnvelopeOverlay from '@renderer/components/mixtape/MixtapeEnvelopeOverlay.vue'
import MixtapeEnvelopeToolbar from '@renderer/components/mixtape/MixtapeEnvelopeToolbar.vue'
import { useMixtape } from '@renderer/composables/useMixtape'
import { DEFAULT_LANE_COUNT, MAX_LANE_COUNT } from '@renderer/composables/mixtape/constants'
import { useMixtapePageUi } from '@renderer/composables/mixtape/useMixtapePageUi'
import { useMixtapeWindowUserGuide } from '@renderer/composables/mixtape/useMixtapeWindowUserGuide'
import UserGuideCard from '@renderer/components/userGuide/UserGuideCard.vue'

const arrangementLanes =
  useTemplateRef<InstanceType<typeof MixtapeArrangementLanes>>('arrangementLanes')
const { undoShortcut } = useMixtapeShortcutLabels()
const masterTempoLaneExpanded = ref(false)
const toast = useMixtapeTransportToast()

const mixtape = useMixtape({ layoutScaleDeps: [masterTempoLaneExpanded] })
const {
  laneCount,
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
  formatTrackMixMeta,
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
  overviewPlayheadStyle,
  timelinePlayheadStyle,
  handleTransportPlayFromStart,
  handleTransportStop,
  handleRulerSeek,
  handleToggleFollowPlayhead,
  transportError,
  timelineScrollWrapRef,
  isTimelinePanning,
  handleTimelinePanStart,
  handleTimelineHorizontalPanStart,
  timelineScrollRef,
  timelineScrollbarOptions,
  timelineViewport,
  timelineContentWidth,
  timelineScrollLeft,
  timelineViewportWidth,
  timelineCanvasRef,
  envelopePreviewRef,
  overviewRef,
  isOverviewDragging,
  handleOverviewMouseDown,
  handleOverviewClick,
  resolveOverviewTrackStyle,
  overviewViewportStyle,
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
  autoGainProgressText,
  canStartAutoGain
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

const pageUi = useMixtapePageUi({
  mixtape,
  masterTempoLaneExpanded,
  showToast: (message) => toast.showTransportToast(message, 'polite')
})
const {
  mixtapeWindowVolume,
  mixtapeWindowTitle,
  handleMixtapeWindowVolumeChange,
  titleMenus,
  handleTitleMenuOpen,
  stemPlaceholderStateByTrackId,
  envelopeHintKey,
  positionLocks,
  savingPositionLock,
  togglePositionLock,
  timelineHandoffs,
  vocalOnlyAction,
  toggleVocalOnly,
  harmonicOrder,
  reviews,
  reviewMarkers,
  closePanels,
  directoryOpen,
  showDirectory,
  playDirectoryRow,
  timelineCommands,
  audition,
  auditionTools,
  vocalMenuAction,
  transitionMove,
  auditionTransition,

  overlapPreview,
  levelCheck,
  checkTransition,
  swapStems,
  openTrackMenu,
  jumpFromTrackMenu,
  applyStemSwap,
  envelopeEditor,
  envelopeLaneExpanded,
  isLoopParamMode,
  isSegmentSelectionActive,
  isSegmentSelectionSupported,
  isStemMixMode,
  isStemParamMode,
  isTrackPositionMode,
  isVolumeParamMode,
  handleToggleSegmentSelectionMode,
  mixParamOptions,
  selectedMixParam,
  showEnvelopeCurve,
  showTrackEnvelopeEditor,
  resolveTrackLoopOverlay,
  resolveOverviewTrackLoopBlocks,
  resolveTrackLoopTrackUiState,
  handleTrackLoopGridLineClick,
  handleTrackLoopSelectLoop,
  handleTrackLoopRepeatStep,
  handleRemoveTrackLoop,
  trackEnvelopePreviewLegend,
  timelineAdaptiveStyle,
  resolveTrackEnvelopePreviewLines,
  resolveTrackStemPreviewRows,
  trackEnvelopePreviewViewportStyle,
  handleToggleMasterTempoLane,
  masterTempoEdited,
  masterTempoLaneHeight,
  timelineTrackAreaStyle,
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
  handleOpenAutoGainDialog,
  handleAutoGainDialogCancelClick,
  handleAutoGainDialogConfirmClick,
  handleAutoGainSelectLoudestReferenceClick,
  handleAutoGainSelectQuietestReferenceClick,
  resolveStemMuteOverlayRows,
  resolveVolumeSegmentMasks,
  canUndoMixParam,
  overviewSamplesByLane,
  canSelectSample,
  sampleSelectionProps,
  sampleClipProps,
  projectGainBusy,
  canDecreaseProjectGain,
  canIncreaseProjectGain,
  projectGainUnavailableReason,
  adjustProjectGain,
  handleUndoMixParam,
  pushExternalUndoStep,
  handleLaneTrackMouseDown,
  handleLaneTrackMouseDownCapture,
  handleZoomIn,
  handleZoomOut,
  isLightTheme,
  handleGlobalBpmTrackTargetsSync
} = pageUi

const handleToggleLaneCount = () => {
  const nextLaneCount = laneCount.value === MAX_LANE_COUNT ? DEFAULT_LANE_COUNT : MAX_LANE_COUNT
  void mixtape.setMixtapeLaneCount(nextLaneCount)
}

watch(transportError, (message) => {
  const text = String(message || '').trim()
  if (!text) return
  toast.showTransportToast(text)
  transportError.value = ''
})
function toggleDockPlayback() {
  if (audition.session.value) {
    auditionTools.value.dropAlignment.reset()
    audition.toggle()
  } else if (transportPlaying.value || transportDecoding.value) handleTransportStop()
  else handleTransportPlayFromStart()
}
function compareAudition() {
  if (audition.session.value && audition.ready.value && audition.changed.value)
    audition.choose(audition.version.value === 'before' ? 'current' : 'before')
}
function toggleMenuReview() {
  const ids = overlapPreview.value?.reviewIds
  mixtape.closeTrackContextMenu()
  if (ids) void reviews.toggle(ids)
}
</script>
<template>
  <div
    class="mixtape-shell"
    :class="{ 'is-light-theme': isLightTheme, 'is-dark-theme': !isLightTheme }"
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
          <MixtapeShortcutGuide :stem-mode="isStemMixMode" />
          <TitleBarAudioVisualizer target="mixtapeWindow" />
        </template>
      </titleComponent>
    </div>
    <div class="mixtape-window">
      <MixtapeToolRail
        v-model="selectedMixParam"
        :options="mixParamOptions"
        :stem="isStemMixMode"
        :panel="directoryOpen ? 'directory' : harmonicOrder.visible.value ? 'order' : null"
        :can-order="harmonicOrder.canOpen.value"
        :transition-names="pageUi.currentTransitionNames.value"
        @order="handleTitleMenuOpen('mixtape.harmonicOrder.edit')"
        @close-panel="closePanels"
        @directory="showDirectory"
      />
      <section class="mixtape-body">
        <header class="mixtape-param-bar">
          <div class="workspace-heading">
            <h1>{{ t('mixtape.shortcuts.timeline') }}</h1>
            <span>{{ t('mixtape.trackCount', { count: tracks.length }) }}</span>
          </div>
          <div class="mixtape-param-bar__actions mixtape-param-bar__actions--context">
            <bubbleBoxTrigger
              wrapper-tag="span"
              tag="button"
              class="button mixtape-tool-button mixtape-param-bar__action-btn--icon"
              type="button"
              v-if="!showEnvelopeCurve || isSegmentSelectionActive"
              :disabled="!canUndoMixParam || projectGainBusy"
              :title="t('mixtape.undoActionHint', { shortcut: undoShortcut })"
              :aria-label="t('mixtape.undoActionHint', { shortcut: undoShortcut })"
              @click="handleUndoMixParam"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                <path d="M6 3.5 2.5 7l3.5 3.5"></path>
                <path d="M3 7h5.5a3.5 3.5 0 1 1 0 7H7.5"></path>
              </svg>
            </bubbleBoxTrigger>
            <bubbleBoxTrigger
              v-if="selectedMixParam === 'gain'"
              wrapper-tag="span"
              tag="button"
              class="button mixtape-tool-button"
              type="button"
              :disabled="!canStartAutoGain || projectGainBusy"
              :title="t('mixtape.autoGainActionHint')"
              @click="handleOpenAutoGainDialog"
            >
              {{ t('mixtape.autoGainAction') }}
            </bubbleBoxTrigger>
            <MixtapeProjectGainButtons
              v-if="selectedMixParam === 'gain'"
              :can-decrease="canDecreaseProjectGain"
              :can-increase="canIncreaseProjectGain"
              :busy="projectGainBusy"
              :unavailable-reason="projectGainUnavailableReason"
              @adjust="adjustProjectGain"
            />
            <button
              v-if="isSegmentSelectionSupported"
              class="button mixtape-tool-button"
              :class="{ 'is-active': isSegmentSelectionActive }"
              type="button"
              :aria-pressed="isSegmentSelectionActive"
              @click="handleToggleSegmentSelectionMode"
            >
              {{ t(isVolumeParamMode ? 'mixtape.segmentMuteAction' : 'mixtape.stemSegmentAction') }}
            </button>
          </div>
          <div class="mixtape-param-bar__actions">
            <button
              class="mixtape-tool-button tempo-toggle"
              :class="{ 'is-active': masterTempoLaneExpanded || expandBpmLane }"
              data-user-guide-target="mixtape-bpm"
              type="button"
              :disabled="!tracks.length"
              :aria-pressed="masterTempoLaneExpanded || expandBpmLane"
              @click="handleToggleMasterTempoLane"
            >
              <span class="tempo-indicator" aria-hidden="true"></span>
              <span>{{ t('mixtape.bpm') }}</span>
              <span class="tempo-state">
                {{
                  t(
                    masterTempoLaneExpanded || expandBpmLane
                      ? 'mixtape.masterTempoLaneSwitchOn'
                      : 'mixtape.masterTempoLaneSwitchOff'
                  )
                }}
              </span>
            </button>
            <bubbleBoxTrigger
              tag="button"
              class="button mixtape-tool-button mixtape-param-bar__action-btn--lane"
              :class="{ 'is-active': laneCount === MAX_LANE_COUNT }"
              type="button"
              :title="
                laneCount === MAX_LANE_COUNT
                  ? t('mixtape.laneCountCollapseHint')
                  : t('mixtape.laneCountExpandHint')
              "
              :aria-label="t('mixtape.laneCountActionLabel')"
              :aria-pressed="laneCount === MAX_LANE_COUNT"
              @click="handleToggleLaneCount"
            >
              {{
                laneCount === MAX_LANE_COUNT
                  ? t('mixtape.laneCountFour')
                  : t('mixtape.laneCountTwo')
              }}
            </bubbleBoxTrigger>
          </div>
        </header>
        <div class="mixtape-context-bar">
          <MixtapeEnvelopeToolbar
            v-if="showEnvelopeCurve && !isSegmentSelectionActive"
            :editor="envelopeEditor"
            :disabled="projectGainBusy"
            :expanded="envelopeLaneExpanded"
            @toggle-expanded="envelopeLaneExpanded = !envelopeLaneExpanded"
          />
          <bubbleBoxTrigger
            v-else
            class="mixtape-context-bar__hint"
            :title="t(envelopeHintKey)"
            only-when-overflow
          >
            {{ t(envelopeHintKey) }}
          </bubbleBoxTrigger>
        </div>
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
            :style="timelineAdaptiveStyle"
          >
            <div class="timeline-primary-zone">
              <div class="timeline-ruler-wrap">
                <div ref="rulerRef" class="timeline-ruler" @mousedown="handleRulerSeek">
                  <MixtapeTransitionRuler
                    v-if="audition.session.value"
                    :move="transitionMove"
                    :range-style="audition.rulerStyle.value"
                  />
                  <i
                    v-else-if="pageUi.currentTransition.value"
                    aria-hidden="true"
                    class="current-transition-range"
                    :style="audition.markRange(pageUi.currentTransition.value)"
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
              <div
                ref="timelineScrollWrapRef"
                class="timeline-scroll-wrap"
                :class="{ 'is-panning': isTimelinePanning }"
                :style="timelineTrackAreaStyle"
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
                    class="timeline-viewport"
                    :style="{
                      width: `${timelineContentWidth}px`,
                      '--timeline-scroll-left': `${timelineScrollLeft}px`,
                      '--timeline-viewport-width': `${timelineViewportWidth}px`
                    }"
                  >
                    <div v-if="tracks.length > 0" class="timeline-master-bpm-divider">
                      <div class="timeline-master-bpm-divider__inner">
                        <span class="timeline-master-bpm-divider__title">
                          {{ t('mixtape.masterBpm') }}
                        </span>
                        <span v-if="masterTempoEdited" class="timeline-master-bpm-divider__badge">
                          {{ t('mixtape.masterTempoLaneEdited') }}
                        </span>
                      </div>
                    </div>
                    <MixtapeGlobalBpmEditor
                      @save-failed="toast.showTransportToast(t('mixtape.masterBpmSaveFailed'))"
                      :visible="tracks.length > 0"
                      :expanded="masterTempoLaneExpanded || expandBpmLane"
                      :is-light-theme="isLightTheme"
                      :playlist-id="mixtapePlaylistId"
                      :tracks="tracks"
                      :height-px="masterTempoLaneHeight"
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
                      @timeline-monitor="audition.returnToTimeline"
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
                              <template v-if="isStemParamMode">
                                <div
                                  v-for="row in resolveStemMuteOverlayRows(item)"
                                  :key="`mute-row-${item.track.id}-${row.key}`"
                                  class="lane-track__stem-mute-row"
                                  :class="{ 'is-active': row.isActive }"
                                  :data-handoff-stem="row.key"
                                  :style="row.style"
                                >
                                  <div
                                    v-for="segment in row.segments"
                                    :key="`mute-${item.track.id}-${row.key}-${segment.key}`"
                                    class="lane-track__mute-segment"
                                    :style="{
                                      left: `${segment.left}%`,
                                      width: `${segment.width}%`
                                    }"
                                  ></div>
                                </div>
                              </template>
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
                            />
                            <MixtapeEnvelopeOverlay
                              v-if="showTrackEnvelopeEditor"
                              :editor="envelopeEditor"
                              :item="item"
                              :curve="showEnvelopeCurve"
                              :segment-mode="isSegmentSelectionActive"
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
                            <div v-if="isTrackPositionMode" class="lane-track__meta">
                              <div class="lane-track__meta-title">
                                {{ item.track.mixOrder }}.
                                {{ resolveTrackTitleWithOriginalMeta(item.track) }}
                              </div>
                              <div class="lane-track__meta-sub">
                                {{ formatTrackMixMeta(item.track) }}
                              </div>
                            </div>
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
                      <MixtapeSampleClips v-bind="sampleClipProps" :selection="selection" />
                    </MixtapeArrangementLanes>
                  </div>
                </OverlayScrollbarsComponent>
                <canvas ref="timelineCanvasRef" class="timeline-waveform-canvas"></canvas>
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
              <div v-if="tracks.length" class="timeline-envelope-preview">
                <MixtapeEnvelopeLegend
                  :items="trackEnvelopePreviewLegend"
                  :active="selectedMixParam"
                />
                <div
                  ref="envelopePreviewRef"
                  class="timeline-envelope-preview__stage"
                  :class="{ 'is-dragging': isTimelinePanning }"
                  @mousedown="handleTimelineHorizontalPanStart"
                >
                  <div
                    class="timeline-envelope-preview__viewport"
                    :style="trackEnvelopePreviewViewportStyle"
                  >
                    <div class="timeline-envelope-preview__lanes">
                      <div
                        v-for="laneIndex in laneIndices"
                        :key="`envelope-preview-${laneIndex}`"
                        class="timeline-envelope-preview__lane"
                      >
                        <MixtapeEnvelopePreviewTrack
                          v-for="item in laneTracks[laneIndex]"
                          :key="`envelope-preview-${item.track.id}`"
                          :item="item"
                          :active="selectedMixParam"
                          :track-style="resolveTrackBlockStyle(item)"
                          :lines="resolveTrackEnvelopePreviewLines(item)"
                          :loop-blocks="resolveOverviewTrackLoopBlocks(item)"
                          :stem-rows="resolveTrackStemPreviewRows(item)"
                          :mute-segments="resolveVolumeSegmentMasks(item)"
                          :show-stem-rows="isStemMixMode"
                        />
                      </div>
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
            <div
              class="timeline-overview"
              role="group"
              :aria-label="t('mixtape.workspace.overview')"
            >
              <div class="timeline-overview__heading">
                {{ t('mixtape.workspace.overview') }}
              </div>
              <div
                ref="overviewRef"
                class="overview-stage"
                :class="{ 'is-dragging': isOverviewDragging }"
                @mousedown="handleOverviewMouseDown"
                @click="handleOverviewClick"
              >
                <div class="overview-lanes">
                  <div
                    v-for="laneIndex in laneIndices"
                    :key="`overview-${laneIndex}`"
                    class="overview-lane"
                  >
                    <div
                      v-for="item in laneTracks[laneIndex]"
                      :key="`overview-${item.track.id}`"
                      class="overview-track"
                      :style="resolveOverviewTrackStyle(item)"
                    >
                      <div
                        v-for="block in resolveOverviewTrackLoopBlocks(item)"
                        :key="block.key"
                        class="overview-track__loop"
                        :class="`overview-track__loop--${block.kind}`"
                        :style="block.style"
                      ></div>
                    </div>
                    <div
                      v-for="sample in overviewSamplesByLane[laneIndex]"
                      :key="sample.id"
                      class="overview-track overview-track--sample"
                      :style="sample.style"
                    ></div>
                  </div>
                </div>
                <div
                  v-if="playheadVisible && overviewPlayheadStyle"
                  class="overview-playhead"
                  :style="overviewPlayheadStyle"
                ></div>
                <div class="overview-viewport" :style="overviewViewportStyle"></div>
              </div>
            </div>
          </section>
        </div>
        <MixtapeArrangementPanels :ui="pageUi" :title-of="resolveTrackTitle" />
        <MixtapeAuditionTools :tools="auditionTools" />
      </section>
      <MixtapeTransportControls
        :lanes="laneCount"
        :midi-blocked="
          mixtapeItemsLoading ||
          outputRunning ||
          outputDialogVisible ||
          chapterDialogVisible ||
          autoGainDialogVisible ||
          beatAlignDialogVisible ||
          transportPreloading ||
          trackContextMenuVisible
        "
        @compare="compareAudition"
        @lane-eq="
          (lane, band, value, relative) => arrangementLanes?.changeEq(lane, band, value, relative)
        "
        @monitor="(lane, mode) => arrangementLanes?.monitor(lane, mode)"
        :playing="
          audition.session.value ? audition.playing.value : transportPlaying || transportDecoding
        "
        :audition="!!audition.session.value"
        :preparing="!!audition.session.value && !audition.ready.value"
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
      />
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
      :can-previous-transition="mixtape.transitionNavigation.canPrevious.value"
      :can-next-transition="mixtape.transitionNavigation.canNext.value"
      @jump-transition="jumpFromTrackMenu"
      :vocal-only-label="vocalOnlyAction?.label"
      @toggle-vocal-only="toggleVocalOnly"
      :can-check-transition="!!overlapPreview"
      :transition-fades="pageUi.menuFades.value"
      :transition-fades-disabled="pageUi.menuFadesDisabled.value"
      @transition-fade="pageUi.runMenuFade"
      @transition-directory="showDirectory"
      :review-marked="!!overlapPreview && reviews.has(overlapPreview.reviewIds)"
      :review-available="reviews.ready.value && !reviews.busy.value"
      @review-transition="toggleMenuReview"
      @audition-transition="auditionTransition"
      @find-track-mashup="auditionTools.findTrackMashup"
      :vocal-menu-action="vocalMenuAction"
      @check-transition="checkTransition"
      :swap-stems="swapStems"
      :apply-stem-swap="applyStemSwap"
      :track-context-menu-visible="trackContextMenuVisible"
      :track-pitch="pageUi.trackPitch"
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
