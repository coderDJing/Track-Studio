<script setup lang="ts">
import { useStudioListening } from './composables/mixtape/useStudioListening'
import { useMixtapeTransportToast } from './composables/mixtape/useMixtapeTransportToast'
import MixtapeStatusOverlays from './components/mixtape/MixtapeStatusOverlays.vue'
import MixtapeTransitionRuler from './components/mixtape/MixtapeTransitionRuler.vue'
import MixtapeTransitionLevelResult from './components/mixtape/MixtapeTransitionLevelResult.vue'
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { formatPlayerTime } from '@shared/playerTime'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import MixtapeDialogsLayer from '@renderer/components/MixtapeDialogsLayer.vue'
import MixtapeGlobalBpmEditor from '@renderer/components/mixtape/MixtapeGlobalBpmEditor.vue'
import MixtapePrimaryPlayhead, {
  type MixtapePrimaryPlayheadBridge
} from './components/mixtape/MixtapePrimaryPlayhead.vue'
import MixtapeReviewFlag from './components/mixtape/MixtapeReviewFlag.vue'
import MixtapePositionLocks from '@renderer/components/mixtape/MixtapePositionLocks.vue'
import MixtapeHandoffOverlay from './components/mixtape/MixtapeHandoffOverlay.vue'
import MixtapeRulerMarks from '@renderer/components/mixtape/MixtapeRulerMarks.vue'
import MixtapeArrangementLanes from './components/mixtape/MixtapeArrangementLanes.vue'
import MixtapeSampleClips from '@renderer/components/mixtape/MixtapeSampleClips.vue'
import { hasStemRangeEdits } from '@shared/mixtapeVocalOnly'
import MixtapeStemRangeMarks from '@renderer/components/mixtape/MixtapeStemRangeMarks.vue'
import MixtapeTrackSplitOverlay from './components/mixtape/MixtapeTrackSplitOverlay.vue'
import MixtapeInlineBeatGridOverlay from './components/mixtape/MixtapeInlineBeatGridOverlay.vue'
import MixtapeSampleSelection from '@renderer/components/mixtape/MixtapeSampleSelection.vue'
import MixtapeStemHandoff from '@renderer/components/mixtape/MixtapeStemHandoff.vue'
import MixtapeTrackLoopOverlay from '@renderer/components/mixtape/MixtapeTrackLoopOverlay.vue'
import MixtapeTrackCueOverlay from '@renderer/components/mixtape/MixtapeTrackCueOverlay.vue'
import MixtapeStudioTrackHeaders from './components/mixtape/MixtapeStudioTrackHeaders.vue'
import MixtapeLoopHandles from './components/mixtape/MixtapeLoopHandles.vue'
import MixtapeStudioTransport from './components/mixtape/MixtapeStudioTransport.vue'
import MixtapeStudioTitleBar from './components/mixtape/MixtapeStudioTitleBar.vue'
import MixtapeCoverCarousel from './components/mixtape/MixtapeCoverCarousel.vue'
import MixtapeStudioOverview from './components/mixtape/MixtapeStudioOverview.vue'
import MixtapeStudioDock from './components/mixtape/MixtapeStudioDock.vue'
import MixtapeStudioTransitionBar from './components/mixtape/MixtapeStudioTransitionBar.vue'
import MixtapeStudioCurveTabs from './components/mixtape/MixtapeStudioCurveTabs.vue'
import MixtapeStudioViewOptions from './components/mixtape/MixtapeStudioViewOptions.vue'
import MixtapeStudioTrackAutomation from './components/mixtape/MixtapeStudioTrackAutomation.vue'
import MixtapeStudioKeyBadge from './components/mixtape/MixtapeStudioKeyBadge.vue'
import MixtapeTrackPitchPopover from './components/mixtape/MixtapeTrackPitchPopover.vue'
import MixtapeStudioSongMute from './components/mixtape/MixtapeStudioSongMute.vue'
import MixtapeStudioClipRuler from './components/mixtape/MixtapeStudioClipRuler.vue'
import MixtapeStudioMarkers from './components/mixtape/MixtapeStudioMarkers.vue'
import { useStudioPhraseEditing } from './composables/mixtape/useStudioPhraseEditing'
import { useStudioLoopRegion } from './composables/mixtape/useStudioLoopRegion'
import MixtapeStudioPhraseRail from './components/mixtape/MixtapeStudioPhraseRail.vue'
import { useStudioMarkers } from './composables/mixtape/useStudioMarkers'
import { useMixtapeStudioUi } from './composables/mixtape/useMixtapeStudioUi'
import { useStudioDisplay } from './composables/mixtape/useStudioDisplay'
import { masterClock, visibleStudioBars } from './composables/mixtape/timelineBeatNavigation'
import { mixtapeGlobalTempoPhaseOffsetSec } from './composables/mixtape/mixtapeGlobalTempoState'
import {
  studioTempoLaneHeight,
  studioTimelineStyle
} from './composables/mixtape/studioTimelineGeometry'
import { zoomToTimelineRange } from '@renderer/composables/mixtape/timelineRangeZoom'
import {
  isTimelineSpanInViewport,
  shouldMountTrackOverlays
} from '@renderer/composables/mixtape/timelineViewportVirtualization'
import type { TimelineTrackLayout } from '@renderer/composables/mixtape/types'
import { useMixtape } from '@renderer/composables/useMixtape'
import { useMixtapePageUi } from '@renderer/composables/mixtape/useMixtapePageUi'
import { useMixtapeDialogsLayerBindings } from '@renderer/composables/mixtape/useMixtapeDialogsLayerBindings'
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
const display = useStudioDisplay()
const {
  keepZoom,
  followTransition,
  showMarkers,
  carouselVisible,
  showCueMarkers,
  showPhrases,
  showClipRuler,
  showBars,
  studioCurveView
} = display
const rulerClock = computed(() => masterClock(mixtapeGlobalTempoPhaseOffsetSec.value))

function openStudioDetails() {
  carouselVisible.value = false
  studio.expandDock()
}
function openFocusedTrack(): void {
  openStudioDetails()
  if (studio.studioPanel.value !== 'track') studio.selectStudioPanel('track')
}
const mixtape = useMixtape({ display, tempoLaneExpanded, onFocusItem: openFocusedTrack })
const {
  t,
  locatedTrackId,
  mixtapeItemsLoading,
  mixtapePlaylistId,
  tracks,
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
  transportPlaying,
  transportDecoding,
  playheadVisible,
  playheadSec,
  rulerMinuteTicks,
  rulerInactiveStyle,
  timelinePlayheadStyle,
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
  handleMixtapeSongDragEnter,
  handleMixtapeSongDragOver,
  handleMixtapeSongDragLeave,
  handleMixtapeSongDrop,
  outputRunning,
  handleRetryTrackStem
} = mixtape
const rulerTicks = computed(() =>
  showBars.value && rulerClock.value
    ? visibleStudioBars(
        rulerClock.value,
        mixtape.resolveSampleTimelineScale(),
        timelineScrollLeft.value,
        timelineViewportWidth.value,
        mixtape.timelineDurationSec.value
      )
    : rulerMinuteTicks.value
)
const rulerHover = shallowRef<{ left: number; label: string } | null>(null)
function handleRulerHoverMove(event: PointerEvent) {
  const el = event.currentTarget as HTMLElement | null
  if (!el) return
  const pxPerSec = mixtape.resolveSampleTimelineScale()
  const duration = mixtape.timelineDurationSec.value
  if (!(pxPerSec > 0) || !(duration > 0)) {
    rulerHover.value = null
    return
  }
  const rect = el.getBoundingClientRect()
  const left = Math.max(0, Math.min(rect.width, event.clientX - rect.left))
  const sec = Math.max(0, Math.min(duration, left / pxPerSec))
  let label = formatPlayerTime(sec)
  if (showBars.value && rulerClock.value) {
    const beat = Math.max(0, rulerClock.value.beatAt(sec))
    const bar = Math.floor(beat / 4) + 1
    const beatInBar = (Math.floor(beat) % 4) + 1
    label = `${bar}.${beatInBar}`
  }
  rulerHover.value = { left, label }
}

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
  titleMenus,
  handleTitleMenuOpen: openTitleMenu,
  stemPlaceholderStateByTrackId,
  positionLocks,
  savingPositionLock,
  togglePositionLock,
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
  isLoopParamMode,
  isSegmentSelectionActive,
  isStemMixMode,
  isTrackPositionMode,
  selectedMixParam,
  showTrackEnvelopeEditor,
  resolveTrackLoopOverlay,
  resolveTrackLoopTrackUiState,
  handleTrackLoopGridLineClick,
  handleTrackLoopSelectLoop,
  handleTrackLoopRepeatStep,
  handleRemoveTrackLoop,
  timelineAdaptiveStyle,
  handleToggleMasterTempoLane,
  autoGainColumnMenuVisible,
  resolveVolumeSegmentMasks,
  canSelectSample,
  sampleSelectionProps,
  sampleClipProps,
  pushExternalUndoStep,
  handleLaneTrackMouseDown,
  handleLaneTrackMouseDownCapture,
  handleZoomIn,
  handleZoomOut,
  isLightTheme
} = pageUi

const studio = useMixtapeStudioUi(
  mixtape,
  pageUi,
  tempoLaneHeight,
  toast.showTransportToast,
  keepZoom,
  followTransition
)
const {
  dockCollapsed,
  studioPanel,
  isStudioPairLocked,
  studioTrackAreaStyle,
  studioRows,
  hasStudioSampleSource,
  studioTransition,
  studioCurveCenter,
  timelineHandoffs,
  studioCategory,
  selectStudioCurve,
  selectStudioCategory,
  selectStudioTransition,
  openTrackMenuTransition,
  auditionStudioTransition,
  presetBusy,
  hasStudioCurve
} = studio
const playheadSecBridge = { ref: playheadSec }
const primaryPlayheadBridge: MixtapePrimaryPlayheadBridge = {
  playheadVisible,
  timelinePlayheadStyle,
  playheadSize: studio.playheadSize
}
const clipsUi = computed(() => ({ ...sampleClipProps.value, input: studio.inputRecorder }))
const markerMenu = useTemplateRef<InstanceType<typeof MixtapeStudioMarkers>>('markerMenu')
const projectMarkers = useStudioMarkers(mixtape, pushExternalUndoStep, toast.showTransportToast)
const loopRegion = useStudioLoopRegion(mixtape, audition, studio.navigateTransition)
const dialogsLayerProps = useMixtapeDialogsLayerBindings(mixtape, pageUi, studio, loopRegion)
const loopPosition = computed(() =>
  audition.markRange(loopRegion.draft.value ?? loopRegion.range.value)
)

watch(transportError, (message) => {
  const text = String(message || '').trim()
  if (!text) return
  toast.showTransportToast(text)
  transportError.value = ''
})
async function handleTitleMenuOpen(key: string) {
  if (key === 'mixtape.menuOutput' && studio.recorder.armed.value) {
    await studio.recorder.finish()
    if (studio.recorder.armed.value) return
  }
  openTitleMenu(key)
}
function locateStudioTrack(id: string) {
  if (!mixtape.locateTrackOnTimeline(id)) return
  mixtape.arrangementSelection.value = new Set([id])
  locatedTrackId.value = id
}
const inspectedTrackId = ref('')
watch(
  mixtape.arrangementSelection,
  (selected) => {
    const track = tracks.value.find((track) => selected.has(track.id))
    if (track) inspectedTrackId.value = track.id
  },
  { flush: 'sync' }
)
const selectedStudioTrackId = computed(
  () =>
    tracks.value.find((track) => track.id === inspectedTrackId.value)?.id ??
    tracks.value[0]?.id ??
    ''
)
const keepMountedTrackIds = computed(() => {
  const ids = new Set<string>()
  if (selectedStudioTrackId.value) ids.add(selectedStudioTrackId.value)
  if (locatedTrackId.value) ids.add(locatedTrackId.value)
  if (trackPitchTarget.value?.id) ids.add(trackPitchTarget.value.id)
  if (envelopeEditor.selectedEnvelopePoint.value?.trackId) {
    ids.add(envelopeEditor.selectedEnvelopePoint.value.trackId)
  }
  if (envelopeEditor.envelopeRange.value?.trackId) {
    ids.add(envelopeEditor.envelopeRange.value.trackId)
  }
  if (envelopeEditor.envelopeContextMenu.value?.trackId) {
    ids.add(envelopeEditor.envelopeContextMenu.value.trackId)
  }
  for (const id of mixtape.arrangementSelection.value) {
    if (!id.startsWith('sample:')) ids.add(id)
  }
  return ids
})
const isTrackOverlaysActive = (item: TimelineTrackLayout) =>
  shouldMountTrackOverlays({
    trackId: item.track.id,
    startX: item.startX,
    width: item.width,
    scrollLeft: timelineScrollLeft.value,
    viewportWidth: timelineViewportWidth.value,
    keepMountedTrackIds: keepMountedTrackIds.value
  })
const listening = useStudioListening(mixtape, studio, audition, selectedStudioTrackId)
const phraseEdit = useStudioPhraseEditing(
  mixtape,
  pageUi,
  loopRegion,
  selectedStudioTrackId,
  openFocusedTrack
)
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
function handleRulerMarkerKey(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (!['ArrowLeft', 'ArrowRight', '[', ']'].includes(event.key)) return
  const host = (event.currentTarget as HTMLElement | null)?.parentElement
  const buttons = host ? [...host.querySelectorAll<HTMLButtonElement>('.studio-ruler-marker')] : []
  const idx = buttons.indexOf(event.currentTarget as HTMLButtonElement)
  const next = buttons[idx + (event.key === 'ArrowRight' || event.key === ']' ? 1 : -1)]
  if (!next) return
  event.preventDefault()
  event.stopPropagation()
  next.focus({ preventScroll: true })
  next.click()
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
    <MixtapeStudioTitleBar
      v-model:cover-view="carouselVisible"
      :tracklist="studio.tracklistFull.value"
      :title="mixtapeWindowTitle"
      :project-name="mixtape.displayName.value"
      :menus="titleMenus"
      :project="mixtapePlaylistId"
      :item="selectedStudioTrackId"
      :empty="!tracks.length"
      :stem-mode="isStemMixMode"
      @tracklist="studio.showTracklist"
      @menu="handleTitleMenuOpen"
      @error="toast.showTransportToast"
    />
    <div class="mixtape-window">
      <section
        class="mixtape-body"
        @copy.capture="phraseEdit.copy($event)"
        @paste="arrangementLanes?.clipboard($event)"
        @keydown.capture="phraseEdit.keydown"
      >
        <MixtapeCoverCarousel
          v-if="carouselVisible && tracks.length"
          :mix="mixtape"
          :studio="studio"
          :selected-id="selectedStudioTrackId"
          :editor="envelopeEditor"
          :lock-busy="savingPositionLock"
          :pitch-id="trackPitchTarget?.source === 'cover' ? trackPitchTarget.id : undefined"
          @pitch="toggleTrackPitch"
          @details="openStudioDetails"
          @track="locateStudioTrack"
        />
        <div
          class="mixtape-main"
          :class="{ 'tracklist-background': studio.tracklistFull.value }"
          :inert="studio.tracklistFull.value"
        >
          <section
            id="mixtape-studio-timeline"
            ref="timelineRootRef"
            class="timeline"
            tabindex="0"
            :aria-label="t('mixtape.shortcuts.timeline')"
            data-user-guide-target="mixtape-timeline"
            :style="[timelineAdaptiveStyle, studioTimelineStyle]"
            @keydown="timelineCommands.keydown"
            @copy="arrangementLanes?.clipboard($event)"
            @cut="arrangementLanes?.clipboard($event)"
          >
            <div class="timeline-primary-zone">
              <MixtapeStudioTrackHeaders
                v-model:show-bars="showBars"
                :listening="listening"
                :recorder="studio.recorder"
                :knobs="studio.deckKnobs"
                :studio="studio"
                :has-grid="!!rulerClock"
                :mix="mixtape"
                :tempo-expanded="tempoLaneExpanded"
                :tempo-height="tempoLaneHeight"
                :can-edit-tempo="tracks.length > 0"
                :has-transitions="studioRows.length > 0"
                :sample-mode="hasStudioSampleSource && selectedMixParam === 'sample'"
                :audition-active="!!audition.session.value"
                :eq-overview="studioCurveView === 'eq' && isTrackPositionMode"
                :sample-import-disabled="arrangementLanes?.sampleImportDisabled ?? true"
                @add-sample="(lane) => arrangementLanes?.chooseSamples(lane)"
                @tempo="handleToggleMasterTempoLane"
                @monitor="(lane, mode) => arrangementLanes?.monitor(lane, mode)"
              />
              <MixtapeStudioOverview
                :markers="showMarkers ? projectMarkers.items.value : []"
                :loop-range="loopRegion.range.value"
                :loop-active="loopRegion.active.value"
                :mix="mixtape"
                @zoom-in="handleZoomIn"
                @zoom-out="handleZoomOut"
              >
                <MixtapeStudioViewOptions
                  v-model:markers="showMarkers"
                  v-model:follow-transition="followTransition"
                  v-model:keep-zoom="keepZoom"
                  v-model:view="studioCurveView"
                  v-model:cues="showCueMarkers"
                  v-model:phrases="showPhrases"
                  v-model:ruler="showClipRuler"
                  :display="display"
                  :stem-mode="isStemMixMode"
                />
                <MixtapeStudioMarkers
                  ref="markerMenu"
                  v-model:visible="showMarkers"
                  :markers="projectMarkers"
                  :duration="mixtape.timelineDurationSec.value"
                  :project="mixtapePlaylistId"
                />
              </MixtapeStudioOverview>
              <div class="timeline-ruler-wrap">
                <div
                  ref="rulerRef"
                  class="timeline-ruler timeline-ruler--pannable"
                  v-on="loopRegion.navigation"
                  @mousedown.self.left.exact="projectMarkers.rulerDown"
                  @pointermove="handleRulerHoverMove"
                  @pointerleave="rulerHover = null"
                  @pointerup.capture="projectMarkers.rulerRelease"
                  @dblclick.self.exact="markerMenu?.openAt(projectMarkers.rulerTime())"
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
                    :ruler-minute-ticks="rulerTicks"
                    :ruler-inactive-style="rulerInactiveStyle"
                    :hover-cursor="rulerHover"
                  />
                  <MixtapeLoopHandles
                    v-if="loopPosition"
                    :region="loopRegion"
                    :position="loopPosition"
                    @seek="mixtape.transitionAudio.seek"
                  />
                  <bubbleBoxTrigger
                    v-for="{ marker, left } in showMarkers ? projectMarkers.visible.value : []"
                    :key="marker.id"
                    tag="button"
                    type="button"
                    class="studio-ruler-marker"
                    :style="{
                      left: left + 'px',
                      '--marker-color': 'var(--marker-' + (marker.color ?? 'amber') + ')'
                    }"
                    :title="marker.name + ' · ' + t('mixtape.studio.markerEditHint')"
                    :aria-label="marker.name"
                    @contextmenu.stop.prevent="markerMenu?.openAt(marker.sec, marker)"
                    @pointerdown.stop
                    @mousedown.stop
                    @keydown="handleRulerMarkerKey"
                    @click.stop="
                      $event.shiftKey ? projectMarkers.play(marker) : projectMarkers.jump(marker)
                    "
                    @dblclick.stop="projectMarkers.play(marker)"
                    >{{ marker.name }}</bubbleBoxTrigger
                  >
                </div>
              </div>
              <MixtapeStudioTransitionBar
                :rows="studioRows"
                :source-duration-of="mixtape.resolveTrackSourceDurationSeconds"
                :studio="studio"
                :busy="presetBusy || savingPositionLock"
                :locked="isStudioPairLocked"
                :scale="mixtape.resolveSampleTimelineScale()"
                :scroll-left="timelineScrollLeft"
                :viewport-width="timelineViewportWidth"
                :title-of="resolveTrackTitle"
                @toggle-lock="studio.toggleStudioPairLock"
                @select="selectStudioTransition"
                @stems="studio.toggleTransitionStems"
                @audition="auditionStudioTransition"
                @zoom="
                  (row) => {
                    if (row.end > row.start) {
                      mixtape.suspendFollowPlayhead()
                      void zoomToTimelineRange(mixtape, row.start, row.end, 0.72)
                    }
                  }
                "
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
                    id="mixtape-timeline-content"
                    ref="timelineViewport"
                    class="timeline-viewport"
                    :style="{
                      width: `${timelineContentWidth}px`,
                      '--timeline-scroll-left': `${timelineScrollLeft}px`,
                      '--timeline-viewport-width': `${timelineViewportWidth}px`
                    }"
                  >
                    <MixtapeGlobalBpmEditor
                      visible
                      :expanded="tempoLaneExpanded"
                      :is-light-theme="isLightTheme"
                      :playlist-id="mixtapePlaylistId"
                      :tracks="tracks"
                      :height-px="tempoLaneHeight"
                      :render-zoom-level="renderZoomLevel"
                      :timeline-scroll-left="timelineScrollLeft"
                      :timeline-viewport-width="timelineViewportWidth"
                      :playhead-sec-bridge="playheadSecBridge"
                      :playhead-visible="playheadVisible"
                      :timeline-content-width="timelineContentWidth"
                      :resolve-track-duration-seconds="resolveTrackDurationSeconds"
                      :lane="studio.tempoLane"
                      :ramp="studio.tempoPivot.value"
                      @expand="masterTempoLaneExpanded = true"
                    />
                    <MixtapeArrangementLanes
                      ref="arrangementLanes"
                      v-slot="{ selection, commit }"
                      :markers="projectMarkers"
                      :mix="mixtape"
                      :position="isTrackPositionMode"
                      :splits="pageUi.trackSplits"
                      :sample-lanes="sampleClipProps.displayLanes"
                      :record="pushExternalUndoStep"
                      :audition-active="!!audition.session.value"
                      :track-pitch="trackPitch"
                      :batch-master-tempo="studio.batchSetMasterTempo"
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
                            :key="item.track.id"
                            tag="div"
                            class="lane-track"
                            :data-mixtape-item-id="item.track.id"
                            :class="{
                              'arrangement-selected': selection.has(item.track.id),
                              'is-located': locatedTrackId === item.track.id,
                              'is-monitor-muted': listening.dimmed(item.track.id, laneIndex),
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
                            <template v-if="isTrackOverlaysActive(item)">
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
                              <MixtapeTrackSplitOverlay
                                v-if="item.track.studioSplitPoints?.length"
                                :item="item"
                                :splits="pageUi.trackSplits"
                                :interactive="isTrackPositionMode || canSelectSample(item)"
                              />
                              <MixtapeInlineBeatGridOverlay
                                v-bind="pageUi.inlineBeatGridProps(item)"
                              />
                              <MixtapeSampleSelection
                                v-if="canSelectSample(item)"
                                v-bind="sampleSelectionProps(item, loopRegion)"
                                :scroll-left="timelineScrollLeft"
                                :viewport-width="timelineViewportWidth"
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
                                v-if="showCueMarkers"
                                :item="item"
                                :source-duration-sec="resolveTrackSourceDurationSeconds(item.track)"
                                :render-zoom="renderZoomLevel"
                                :top-offset-px="
                                  !item.track.fileMissing && item.width >= 44 ? 34 : 20
                                "
                                @seek="mixtape.transitionAudio.seek"
                                @play="
                                  (sec) => {
                                    mixtape.transitionAudio.seek(sec)
                                    if (!mixtape.transportPlaying.value)
                                      void mixtape.handleTransportToggle()
                                  }
                                "
                              />
                              <MixtapeStudioTrackAutomation
                                v-if="!item.track.fileMissing"
                                :editor="envelopeEditor"
                                :recorder="studio.recorder"
                                :isolate="display.isolateCurve.value"
                                :item="item"
                                :duration="resolveTrackDurationSeconds(item.track)"
                                :view="
                                  studio.recorder.armed.value
                                    ? selectedMixParam === 'volume'
                                      ? 'volume'
                                      : 'eq'
                                    : selectedMixParam === 'sample'
                                      ? 'waveform'
                                      : studioCurveView
                                "
                                :param="selectedMixParam"
                                :editable="
                                  !studio.recorder.armed.value &&
                                  showTrackEnvelopeEditor &&
                                  hasStudioCurve(item.track.id) &&
                                  (studioPanel !== 'track' ||
                                    selectedStudioTrackId === item.track.id)
                                "
                                :segment-mode="isSegmentSelectionActive"
                                :transition-mode="studio.transitionMode(item.track.id)"
                                :visible="
                                  item.startX < timelineScrollLeft + timelineViewportWidth &&
                                  item.startX + item.width > timelineScrollLeft
                                "
                                @select-curve="selectStudioCurve"
                              />
                            </template>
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
                              <MixtapeStudioSongMute :listening="listening" :item="item" />
                              <MixtapeStudioKeyBadge
                                v-if="item.width >= 36 && !item.track.fileMissing"
                                editable
                                :musical-key="formatArrangementKey(item.track)"
                                :expanded="
                                  trackPitchTarget?.source === 'timeline' &&
                                  trackPitchTarget.id === item.track.id
                                "
                                :disabled="outputRunning"
                                @edit="toggleTrackPitch(item.track.id, $event, 'timeline')"
                              />
                              <bubbleBoxTrigger
                                tag="div"
                                class="lane-track__meta-title"
                                :title="t('mixtape.studio.precision.dragHint')"
                                @mousedown.stop="pageUi.dragStudioHeader(item, $event)"
                                @dblclick.stop="studio.selectStudioPanel('track')"
                              >
                                {{ item.track.mixOrder }}.
                                {{
                                  item.track.fileMissing
                                    ? resolveTrackTitleWithOriginalMeta(item.track)
                                    : resolveTrackTitle(item.track)
                                }}
                              </bubbleBoxTrigger>
                              <bubbleBoxTrigger
                                v-if="item.track.masterTempo === false && item.width >= 225"
                                tag="span"
                                class="studio-clip-vinyl"
                                data-clip-vinyl
                                :title="t('mixtape.studio.keyLockOff')"
                              >
                                Vinyl
                              </bubbleBoxTrigger>
                              <span v-if="item.width >= 190" class="studio-clip-bpm">
                                {{ formatTrackBpm(item.track.originalBpm ?? item.track.bpm) }}
                                {{ t('mixtape.bpm') }}
                              </span>
                            </div>
                            <MixtapeStudioClipRuler
                              v-if="
                                showClipRuler &&
                                !item.track.fileMissing &&
                                item.width >= 44 &&
                                item.startX < timelineScrollLeft + timelineViewportWidth &&
                                item.startX + item.width > timelineScrollLeft
                              "
                              :track-time="display.showTrackTime.value"
                              :item="item"
                              :source-duration-sec="resolveTrackSourceDurationSeconds(item.track)"
                              :render-zoom="renderZoomLevel"
                            />
                            <MixtapeStudioPhraseRail
                              v-if="
                                showPhrases &&
                                isTrackPositionMode &&
                                item.startX < timelineScrollLeft + timelineViewportWidth &&
                                item.startX + item.width > timelineScrollLeft
                              "
                              class="studio-timeline-phrases"
                              :track="item.track"
                              :duration="resolveTrackSourceDurationSeconds(item.track)"
                              :origin="item.startSec"
                              :selected-start="
                                selectedStudioTrackId === item.track.id
                                  ? phraseEdit.selected.value?.start
                                  : undefined
                              "
                              @select="phraseEdit.select"
                              @loop="phraseEdit.loopPhrase"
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
                            v-for="mark in reviewMarkers.filter(
                              (m) =>
                                m.lane === laneIndex &&
                                isTimelineSpanInViewport(
                                  m.left,
                                  28,
                                  timelineScrollLeft,
                                  timelineViewportWidth
                                )
                            )"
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
                                  laneIndex &&
                                (isTrackOverlaysActive(p.outgoing.item) ||
                                  isTrackOverlaysActive(p.incoming.item))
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
                        v-for="lane in display.sampleRows.value"
                        :key="'sample-' + lane"
                        class="studio-sample-lane"
                        :data-sample-row="lane"
                        :style="{ height: display.sampleHeight(lane) }"
                      ></div>
                      <MixtapeSampleClips v-bind="{ ...clipsUi, selection, commit }" />
                    </MixtapeArrangementLanes>
                  </div>
                </OverlayScrollbarsComponent>
                <canvas ref="timelineCanvasRef" class="timeline-waveform-canvas"></canvas>
                <MixtapeHandoffOverlay
                  :mix="mixtape"
                  :ui="pageUi"
                  :studio="studio"
                  :loop-position="loopPosition"
                />
                <MixtapeStudioCurveTabs
                  v-if="studio.showCurveTabs.value && studioCurveCenter !== null"
                  :center="studioCurveCenter"
                  :param="selectedMixParam"
                  :category="studioCategory"
                  :row="studio.studioTransition.value"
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
              <MixtapePrimaryPlayhead :bridge="primaryPlayheadBridge" />
            </div>
          </section>
        </div>
        <MixtapeStudioTransport
          :focused-id="inspectedTrackId"
          :commit-time="arrangementLanes?.commitTime"
          :listening="listening"
          :mix="mixtape"
          :page-ui="pageUi"
          :studio="studio"
          :loop-region="loopRegion"
          :carousel-visible="carouselVisible"
          :export-disabled="
            !pageUi.canOutputFromTitle.value ||
            sampleClipProps.busy ||
            !!arrangementLanes?.sampleMutePending
          "
          @record="openStudioDetails"
          @output="handleTitleMenuOpen('mixtape.menuOutput')"
          @error="toast.showTransportToast($event)"
        />
        <MixtapeStudioDock
          v-model:collapsed="dockCollapsed"
          :compact="carouselVisible && tracks.length > 0"
          :mix="mixtape"
          :ui="pageUi"
          :studio="studio"
          :selected-track-id="selectedStudioTrackId"
          :phrase-edit="phraseEdit"
          :sample-import-disabled="arrangementLanes?.sampleImportDisabled ?? true"
          :commit="arrangementLanes?.commit"
          @locate="locateStudioTrack"
          @add-sample="(lane) => arrangementLanes?.chooseSamples(lane)"
          @master-change="onStudioMasterChanged"
          @error="toast.showTransportToast($event)"
        />
      </section>
    </div>
    <MixtapeDialogsLayer
      v-bind="dialogsLayerProps"
      @update:auto-gain-column-menu-visible="autoGainColumnMenuVisible = $event"
      @toggle-vocal-only="toggleVocalOnly"
      @review-transition="toggleMenuReview"
      @edit-transition="openTrackMenuTransition()"
      @audition-transition="openTrackMenuTransition(true)"
      @check-transition="checkTransition"
    />
    <MixtapeTrackPitchPopover
      v-if="trackPitchTarget && trackPitch.track.value"
      :key="trackPitchTarget.source + ':' + trackPitchTarget.id"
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
