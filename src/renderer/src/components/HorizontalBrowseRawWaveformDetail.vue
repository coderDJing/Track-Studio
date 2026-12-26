<script setup lang="ts">
import CueShiftWaveformFlag from './CueShiftWaveformFlag.vue'
import HorizontalBrowseDetailPhraseRail from './HorizontalBrowseDetailPhraseRail.vue'
import { cueShiftKey } from '@renderer/composables/horizontalBrowse/useCueShift'
import { dragPlaybackKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseDeckPlaybackState'
import { computed, ref, watch, inject } from 'vue'
import { t } from '@renderer/utils/translate'
import {
  createSongBeatGridMapV2FromFixedGrid,
  normalizeSongBeatGridMapV2
} from '@shared/songBeatGridMapV2'
import type { MixxxWaveformData } from '@renderer/pages/modules/songPlayer/webAudioPlayer'
import type { RawWaveformData } from '@renderer/composables/mixtape/types'
import { useRuntimeStore } from '@renderer/stores/runtime'
import {
  HORIZONTAL_BROWSE_DETAIL_MAX_ZOOM,
  HORIZONTAL_BROWSE_DETAIL_MIN_ZOOM,
  HORIZONTAL_BROWSE_DETAIL_PLAYHEAD_RATIO,
  HORIZONTAL_BROWSE_DETAIL_ZOOM_STEP_FACTOR
} from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveform.constants'
import { useHorizontalBrowseGridToolbar } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseGridToolbar'
import { useHorizontalBrowseGridShiftPhase } from '@renderer/composables/horizontalBrowse/horizontalBrowseGridShiftPhase'
import { useMixtapeBeatAlignGridAdjust } from '@renderer/components/mixtapeBeatAlignGridAdjust'
import { useMixtapeBeatAlignMetronome } from '@renderer/components/mixtapeBeatAlignMetronome'
import {
  PREVIEW_DOWNBEAT_BEAT_INTERVAL,
  clampNumber
} from '@renderer/components/MixtapeBeatAlignDialog.constants'
import { useHorizontalBrowseRawWaveformCanvas } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseRawWaveformCanvas'
import { resolveHorizontalBrowseEffectiveTimelineEndSec } from '@renderer/composables/horizontalBrowse/horizontalBrowseRawWaveformTimeline'
import { useHorizontalBrowseCompactVisualWaveformStrip } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseCompactVisualWaveformStrip'
import { useHorizontalBrowseWaveformScrubPreview } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseWaveformScrubPreview'
import type {
  HorizontalBrowseRawWaveformDetailEmit,
  HorizontalBrowseRawWaveformDetailProps
} from '@renderer/composables/horizontalBrowse/horizontalBrowseRawWaveformDetailTypes'
import type {
  HorizontalBrowseLinkedGridVisualTransactionCommitOptions,
  HorizontalBrowseLinkedGridVisualTransactionDeckState
} from '@renderer/composables/horizontalBrowse/horizontalBrowseLinkedGridVisualTransaction'
import { createHorizontalBrowseRawWaveformDetailExpose } from '@renderer/composables/horizontalBrowse/horizontalBrowseRawWaveformDetailExpose'
import { createHorizontalBrowseLiveTempoPreviewController } from '@renderer/composables/horizontalBrowse/horizontalBrowseLiveTempoPreviewController'
import { createHorizontalBrowseStableRenderRevision } from '@renderer/composables/horizontalBrowse/createHorizontalBrowseStableRenderRevision'
import { useHorizontalBrowseAudioEditDetailRaw } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseAudioEditDetailRaw'
import { isHorizontalBrowseWaveformTileRenderingEnabled } from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveformTileFlag'
import { HORIZONTAL_BROWSE_WAVEFORM_TILE_SLOT_COUNT } from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveformTileLayout'
import { useHorizontalBrowseRawWaveformSourceLoader } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseRawWaveformSourceLoader'
import { useHorizontalBrowseRawWaveformAudioEditOverlay } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseRawWaveformAudioEditOverlay'
import { useHorizontalBrowseDetailPhraseOverlay } from '@renderer/composables/horizontalBrowse/horizontalBrowseDetailPhraseRail'
import {
  useHorizontalBrowseRawWaveformDetailLifecycle,
  watchHorizontalBrowseRawWaveformLoadingChange
} from '@renderer/composables/horizontalBrowse/useHorizontalBrowseRawWaveformDetailLifecycle'
import { resolveAudioEditDisplayBeatGridMap } from '@shared/audioEditBeatGrid'
import {
  createHorizontalBrowsePlaybackDiscontinuityDetector,
  normalizeHorizontalBrowseTimelineSeconds
} from '@renderer/composables/horizontalBrowse/horizontalBrowseRawWaveformDetailMath'
import { createHorizontalBrowseStablePlaybackReanchorGate } from '@renderer/composables/horizontalBrowse/horizontalBrowseStableCanvasJump'
import { createHorizontalBrowseDragReleaseHandoff } from '@renderer/composables/horizontalBrowse/horizontalBrowseDragReleaseHandoff'
import { createHorizontalBrowseStableInteractionHandoff } from '@renderer/composables/horizontalBrowse/horizontalBrowseStableInteractionHandoff'
import { createHorizontalBrowseWaveformPointerInteraction } from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveformPointerInteraction'
import { createHorizontalBrowseDetailPresentationState } from '@renderer/composables/horizontalBrowse/horizontalBrowseDetailPresentationState'
import { createHorizontalBrowseDetailPresentationActions } from '@renderer/composables/horizontalBrowse/horizontalBrowseDetailPresentationActions'
import { createHorizontalBrowseDetailGridPersistence } from '@renderer/composables/horizontalBrowse/horizontalBrowseDetailGridPersistence'
import { createHorizontalBrowseDetailPresentationConsumer } from '@renderer/composables/horizontalBrowse/horizontalBrowseDetailPresentationConsumer'
import { useHorizontalBrowseDynamicBeatGridEdit } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDynamicBeatGridEdit'
import { isRekordboxExternalPlaybackSource } from '@renderer/utils/rekordboxExternalSource'
import { usePioneerUsbGridEditing } from '@renderer/composables/horizontalBrowse/usePioneerUsbGridEditing'
import { useHorizontalBrowseGridCapabilities } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseGridCapabilities'
import { createHorizontalBrowseNativeMetronomeSync } from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeMetronome'
import {
  createHorizontalBrowseRawWaveformDynamicGridSelectionState,
  watchHorizontalBrowseRawWaveformDynamicGridSelection
} from '@renderer/composables/horizontalBrowse/horizontalBrowseRawWaveformDynamicGridSelection'
import type { SongBeatGridMapV2 } from '@shared/songBeatGridMapV2'

const HORIZONTAL_BROWSE_TIMELINE_TAIL_TOLERANCE_SEC = 0.75
const cueShift = inject(cueShiftKey, null)
const dragPlayback = inject(dragPlaybackKey, null)
const props = defineProps<HorizontalBrowseRawWaveformDetailProps>()
const emit = defineEmits<HorizontalBrowseRawWaveformDetailEmit>()
const runtime = useRuntimeStore()
const rawData = ref<RawWaveformData | null>(null)
const sourceRawData = ref<RawWaveformData | null>(null)
const mixxxData = ref<MixxxWaveformData | null>(null)
const previewLoading = ref(false)
const previewStartSec = ref(0)
const dragging = ref(false)
const previewDownbeatBeatOffset = ref(0)
const previewFirstBeatMs = ref(0)
const previewTimeBasisOffsetMs = ref(0)
const previewBpm = ref(0)
const previewBpmInput = ref('')
const deckGridMap = ref<SongBeatGridMapV2 | null>(null)
const previewBeatGridMap = computed({
  get: () => (props.audioEditGrid ? props.audioEditGrid.read() : deckGridMap.value),
  set: (map: SongBeatGridMapV2 | null) => {
    if (props.audioEditGrid) props.audioEditGrid.write(map)
    else deckGridMap.value = map
  }
})
const bpmTapTimestamps = ref<number[]>([])
const previewZoom = ref(HORIZONTAL_BROWSE_DETAIL_MIN_ZOOM)
const compactVisualWaveformActive = ref(false)
// 分块渲染 flag。关闭时块容器与块画布完全不渲染进 DOM，走原有单张超宽 canvas 路径。
const waveformTileRenderingEnabled = isHorizontalBrowseWaveformTileRenderingEnabled()
const waveformTileSlotIndexes = Array.from(
  { length: HORIZONTAL_BROWSE_WAVEFORM_TILE_SLOT_COUNT },
  (_unused, index) => index
)
const waveformTempoScalerRef = ref<HTMLDivElement | null>(null)
const waveformTempoScalerBackRef = ref<HTMLDivElement | null>(null)
const overlayTempoScalerRef = ref<HTMLDivElement | null>(null)
const overlayTempoScalerBackRef = ref<HTMLDivElement | null>(null)
const previewPlaying = ref(false)
const playbackSyncRevision = computed(() =>
  Math.max(0, Math.floor(Number(props.playbackSyncRevision) || 0))
)
const stableRenderRevision = createHorizontalBrowseStableRenderRevision(props)
const waveformPlaybackActive = computed(() => Boolean(props.playbackActive ?? props.playing))
// macOS 上播放期间不使用超宽稳定 Canvas 的 CSS transform 路径；
// 交给已有 Worker 增量滚动渲染，避免 Metal 合成超宽纹理时出现抽动。
const resolveCanvasStableWaveformSource = () =>
  compactVisualWaveformActive.value &&
  (runtime.setting.platform !== 'darwin' || !waveformPlaybackActive.value)
const {
  isRekordboxReadOnlySong,
  externalDetailWaveformUnavailable,
  gridEditingEnabled,
  canAdjustGrid,
  canAdjustBpmInput,
  previewFirstBeatMsComputed,
  metronomePlaybackRate,
  metronomeResetKey
} = useHorizontalBrowseGridCapabilities({
  song: () => props.song,
  previewLoading,
  previewFirstBeatMs,
  durationSec: () => resolvePreviewDurationSec(),
  gridEditMode: () => props.gridEditMode === true,
  interactionDisabled: () => props.interactionDisabled === true,
  hasWaveform: () => Boolean(rawData.value),
  playbackRate: () => props.playbackRate,
  seekRevision: () => props.seekRevision
})
const presentationLinkedDragActive = computed(() =>
  props.presentationState
    ? props.presentationState.owner === 'linked-drag'
    : props.linkedDragActive === true
)
const presentationLinkedDragAnchorSec = computed(() => {
  const rawStateAnchor = props.presentationState?.anchorSec
  if (
    props.presentationState?.owner === 'linked-drag' &&
    typeof rawStateAnchor === 'number' &&
    Number.isFinite(rawStateAnchor)
  ) {
    return rawStateAnchor
  }
  return props.linkedDragAnchorSec ?? null
})
const presentationLinkedGridActive = computed(
  () => props.linkedGridActive === true || props.presentationState?.linked === true
)
const presentationLinkedGridVisualPending = computed(
  () =>
    props.linkedGridVisualPending === true ||
    props.presentationState?.visualPending === true ||
    props.presentationState?.owner === 'sync-transaction'
)
const previewMaxZoom = computed(() => {
  const value = Number(props.maxZoom)
  return Number.isFinite(value) && value > HORIZONTAL_BROWSE_DETAIL_MIN_ZOOM
    ? value
    : HORIZONTAL_BROWSE_DETAIL_MAX_ZOOM
})
const resolveWaveformLayout = () =>
  props.waveformLayout === 'full' ? 'full' : props.direction === 'up' ? 'top-half' : 'bottom-half'
const resolveWaveformRenderStyle = () =>
  isRekordboxReadOnlySong.value
    ? 'columns'
    : props.waveformRenderStyle === 'raw-curve'
      ? 'raw-curve'
      : 'columns'
const resolveDetailDeck = () => (props.direction === 'up' ? 'top' : 'bottom')

const gridShiftPhase = useHorizontalBrowseGridShiftPhase({
  filePath: () => props.song?.filePath,
  linked: () => presentationLinkedGridActive.value,
  previewGrid: () => previewBeatGridMap.value,
  alignPausedPreview: () => {
    if (!previewPlaying.value || dragging.value)
      previewStartSec.value = resolvePlaybackAlignedStart(resolveWaveformCurrentSeconds())
  }
})
const resolveWaveformCurrentSeconds = () =>
  normalizePreviewTimelineSeconds(
    (Number(props.currentSeconds) || 0) + gridShiftPhase.offsetSec.value
  )
const resolveWaveformPlaybackRate = () => Math.max(0.25, Number(props.playbackRate) || 1)
const resolveWaveformDensityPlaybackRate = () =>
  props.waveformDensityPlaybackRate ?? resolveWaveformPlaybackRate()

const resolveGridEditVisibleFromSec = () =>
  gridEditingEnabled.value ? selectedDynamicGridVisibleFromSec.value : null

const liveTempoPreviewPlaybackRate = ref<number | null>(null)
const liveTempoPreviewActive = () => liveTempoPreviewPlaybackRate.value !== null
const playbackDiscontinuityDetector = createHorizontalBrowsePlaybackDiscontinuityDetector()
let linkedGridVisualTransactionCommitted = false
const stablePlaybackReanchorGate = createHorizontalBrowseStablePlaybackReanchorGate()
const dynamicGridSelection = createHorizontalBrowseRawWaveformDynamicGridSelectionState()
const {
  selectedBoundarySec: selectedDynamicGridBoundarySec,
  selectedVisibleFromSec: selectedDynamicGridVisibleFromSec
} = dynamicGridSelection
const presentationState = createHorizontalBrowseDetailPresentationState({
  song: () => props.song,
  direction: () => props.direction,
  gridBpm: () => props.gridBpm,
  resolveDurationSeconds: () => Number(rawData.value?.duration || mixxxData.value?.duration || 0),
  linkedGridActive: () => presentationLinkedGridActive.value,
  linkedGridVisualPending: () => presentationLinkedGridVisualPending.value,
  waveformLayout: resolveWaveformLayout,
  waveformPlaybackActive: () => waveformPlaybackActive.value,
  resolveWaveformCurrentSeconds,
  resolveWaveformPlaybackRate,
  resolveWaveformDensityPlaybackRate,
  liveTempoPreviewActive,
  previewBpm,
  previewFirstBeatMs,
  previewDownbeatBeatOffset,
  previewTimeBasisOffsetMs
})
const {
  previewRenderBpm,
  visualGridBpm,
  visualGridFirstBeatMs,
  visualGridDownbeatBeatOffset,
  visualGridTimeBasisOffsetMs,
  visualGridRenderBpm,
  resolveDisplayGridBpm,
  resolveIncomingPreviewTimeScale,
  resolveCanvasVisualTimeScale,
  syncVisualGridStateFromPreview,
  publishLinkedGridVisualPhaseSample
} = presentationState

const usbGridEditing = usePioneerUsbGridEditing({
  applyPlaybackPhaseCompensation: gridShiftPhase.apply,
  song: () => props.song,
  previewBpm,
  previewFirstBeatMs,
  previewDownbeatBeatOffset,
  previewBeatGridMap,
  draw: () => {
    syncVisualGridStateFromPreview()
    scheduleGridOverlayDraw()
  }
})

const resolveDetailBeatGridMap = () =>
  props.audioEditGrid
    ? props.audioEditGrid.read()
    : resolveAudioEditDisplayBeatGridMap({
        sourceMap:
          previewBeatGridMap.value ??
          normalizeSongBeatGridMapV2(props.song?.beatGridMap, { allowSingleClip: true }) ??
          (props.deferGridPersist && !isRekordboxReadOnlySong.value
            ? createSongBeatGridMapV2FromFixedGrid({
                bpm: previewBpm.value,
                firstBeatMs: previewFirstBeatMs.value,
                downbeatBeatOffset: previewDownbeatBeatOffset.value
              })
            : null),
        clips: props.audioEditClips,
        sourceDurationSec: Number(sourceRawData.value?.duration) || 0,
        fallback: {
          bpm: previewBpm.value,
          firstBeatMs: previewFirstBeatMs.value,
          downbeatBeatOffset: previewDownbeatBeatOffset.value
        }
      })

const resolveDetailRekordboxGridEntries = () =>
  usbGridEditing.previewEntries() ??
  (isRekordboxExternalPlaybackSource('', props.song) ? props.song?.rekordboxGridEntries : undefined)

const {
  wrapRef,
  waveformSurfaceRef,
  waveformCanvasRef,
  waveformCanvasBackRef,
  resolveActiveCanvasBufferIndex,
  waveformTileContainerRefs,
  waveformTileCanvasRefs,
  overlaySurfaceRef,
  overlayCanvasRef,
  overlayCanvasBackRef,
  resolvePreviewTimeScale,
  resolvePreviewDurationSec,
  resolveVisibleDurationSec,
  resolvePreviewAnchorSec,
  clampPreviewStart,
  resolvePlaybackAlignedStart,
  displayViewportStartSec,
  displayViewportDurationSec,
  resetWaveformRenderState,
  clearCanvas,
  invalidateWaveformTiles,
  mountWaveformCanvasWorker,
  scheduleDraw,
  scheduleGridOverlayDraw,
  scheduleMarkerOverlayDraw,
  resetGridRenderer,
  resetLiveWaveformData,
  stopLiveWaveformPlayback,
  measureStableCanvasPresentation,
  adoptStableCanvasRenderRevision,
  applyStableCanvasPresentation,
  applyStableCanvasSeekTarget,
  startStableCanvasPlayback,
  stopStableCanvasPlayback,
  reanchorStableCanvasPlayback,
  hideStableCanvasPresentation,
  replaceLiveWaveformRaw,
  drawWaveformNow,
  beginDragCanvasPresentation,
  updateDragCanvasPresentation,
  endDragCanvasPresentation,
  syncDragPresentationReleaseViewportStart,
  consumeDragPresentationReleaseRequiresFreshFrame,
  resolveRenderedCanvasViewportStartSec,
  dragPresentationReleaseActive,
  dispose: disposeWaveformCanvas
} = useHorizontalBrowseRawWaveformCanvas({
  song: () => props.song,
  direction: () => props.direction,
  cueSeconds: () => (props.song ? props.cueSeconds : undefined),
  hotCues: () => props.hotCues,
  memoryCues: () => props.memoryCues,
  loopRange: () => props.loopRange,
  // 音频编辑选区由 DOM 层绘制，避免 worker 帧延迟和双重叠色。
  audioEditSelection: () => null,
  audioEditPendingStartSec: () => null,
  audioEditPendingEndSec: () => null,
  currentSeconds: resolveWaveformCurrentSeconds,
  playbackRate: () => props.playbackRate,
  visualTimeScale: resolveCanvasVisualTimeScale,
  waveformGain: () => props.waveformGain,
  playing: previewPlaying,
  playbackSyncRevision,
  rawData,
  mixxxData,
  previewLoading,
  previewStartSec,
  previewZoom,
  previewBpm: visualGridRenderBpm,
  previewFirstBeatMs: visualGridFirstBeatMs,
  previewDownbeatBeatOffset: visualGridDownbeatBeatOffset,
  beatGridMap: resolveDetailBeatGridMap,
  rekordboxGridEntries: resolveDetailRekordboxGridEntries,
  beatGridEditMode: () => gridEditingEnabled.value,
  beatGridVisibleFromSec: resolveGridEditVisibleFromSec,
  beatGridSelectedBoundarySec: () => selectedDynamicGridBoundarySec.value,
  showGridClipBoundaries: () => !props.audioEditClips,
  previewTimeBasisOffsetMs: visualGridTimeBasisOffsetMs,
  dragging,
  allowNegativeTimeline: () => Boolean(props.allowNegativeTimeline),
  waveformLayout: resolveWaveformLayout,
  waveformRenderStyle: resolveWaveformRenderStyle,
  stableWaveformSource: resolveCanvasStableWaveformSource,
  stableRenderRevision: () => stableRenderRevision.value,
  linkedGridActive: () => presentationLinkedGridActive.value || props.sharedPlaybackClock === true,
  phaseAwareScrollReuse: () => Math.abs(gridShiftPhase.offsetSec.value) > 0.000001,
  onPreparingPreviewTimeScale: (timeScale, renderTargetIndex) => {
    liveTempoPreviewController.prepareBuffer(renderTargetIndex, timeScale)
  },
  onPresentedPreviewTimeScale: (timeScale) => {
    liveTempoPreviewController.presented(timeScale)
  }
})
const setWaveformTileContainer = (index: 0 | 1, element: unknown) => {
  waveformTileContainerRefs[index].value = element instanceof HTMLDivElement ? element : null
}
const setWaveformTileCanvas = (index: 0 | 1, slotIndex: number, element: unknown) => {
  waveformTileCanvasRefs[index].value[slotIndex] =
    element instanceof HTMLCanvasElement ? element : null
}

presentationState.setLastAppliedPreviewTimeScale(
  Math.max(0.25, Number(resolvePreviewTimeScale()) || 1)
)

const scrubPreview = useHorizontalBrowseWaveformScrubPreview({
  dragging,
  immediate: () => presentationLinkedDragActive.value,
  resolveAnchorSec: resolvePreviewAnchorSec,
  emitPreview: (payload) => emit('drag-session-preview', payload)
})

function resolveEffectiveTimelineEndSec() {
  return resolveHorizontalBrowseEffectiveTimelineEndSec({
    rawData: rawData.value,
    durationSec: resolvePreviewDurationSec(),
    timeBasisOffsetMs: visualGridTimeBasisOffsetMs.value,
    tailToleranceSec: HORIZONTAL_BROWSE_TIMELINE_TAIL_TOLERANCE_SEC
  })
}

const normalizePreviewTimelineSeconds = (seconds: number) =>
  normalizeHorizontalBrowseTimelineSeconds(
    seconds,
    resolveEffectiveTimelineEndSec(),
    Boolean(props.allowNegativeTimeline)
  )

const dragReleaseHandoff = createHorizontalBrowseDragReleaseHandoff({
  normalizeSeconds: normalizePreviewTimelineSeconds,
  seekRevision: () => props.seekRevision
})

const {
  applyPreviewPlaybackPosition,
  shouldRenderStableCanvasForPlaybackToggle,
  freezeStableCanvasPlaybackTogglePosition,
  holdStablePlaybackToggleRender,
  isStablePlaybackToggleRenderHeld,
  startStableSeekSyncHandoff,
  isStableSeekSyncHandoffActive,
  forceRenderStableSeekTarget,
  clearStableSeekRenderRaf
} = createHorizontalBrowseStableInteractionHandoff({
  previewStartSec,
  compactVisualWaveformActive,
  normalizeSeconds: normalizePreviewTimelineSeconds,
  clampPreviewStart,
  resolvePlaybackAlignedStart,
  resolveVisibleDurationSec,
  resolveRenderedCanvasViewportStartSec,
  suppressStablePlaybackReanchor: stablePlaybackReanchorGate.suppress,
  stopStableCanvasPlayback,
  hideStableCanvasPresentation,
  drawWaveformNow,
  scheduleDraw,
  playheadRatio: HORIZONTAL_BROWSE_DETAIL_PLAYHEAD_RATIO
})

const consumeDragReleaseStablePresentationOffsetLimit = (seconds: number) => {
  const consumed = dragReleaseHandoff.consume('stable-presentation', seconds)
  return consumed ? Number.POSITIVE_INFINITY : undefined
}

const applyStablePresentationSeekTarget = (seconds: number) => {
  if (!compactVisualWaveformActive.value) return false
  if (!applyStableCanvasSeekTarget(seconds)) return false
  if (resolveWaveformLayout() !== 'full') clearStableSeekRenderRaf()
  applyPreviewPlaybackPosition(seconds, false)
  if (waveformPlaybackActive.value) {
    reanchorStableCanvasPlayback(seconds, resolveWaveformPlaybackRate())
  } else {
    stopStableCanvasPlayback()
  }
  return true
}

const applyPresentationSeekTarget = (targetSeconds: number, revision: number) => {
  if (!props.song?.filePath) return
  const safeTargetSeconds = normalizePreviewTimelineSeconds(targetSeconds)
  if (dragReleaseHandoff.consume('seek-revision', safeTargetSeconds)) {
    applyPreviewPlaybackPosition(safeTargetSeconds, false)
    return
  }
  if (compactVisualWaveformActive.value) {
    if (applyStablePresentationSeekTarget(safeTargetSeconds)) return
    startStableSeekSyncHandoff(revision, safeTargetSeconds)
    forceRenderStableSeekTarget(safeTargetSeconds)
    return
  }
  applyPreviewPlaybackPosition(safeTargetSeconds, true, true)
}

const syncNativeMetronomeState = createHorizontalBrowseNativeMetronomeSync(() => props.direction)

const {
  buildSongGridSignature,
  clearPendingLocalGridSignature,
  clearPersistTimer,
  clearBpmTapResetTimer,
  resetPreviewBpmTap,
  schedulePreviewBpmTapReset,
  persistGridDefinition,
  schedulePersistGridDefinition,
  shouldDeferSongGridSync
} = createHorizontalBrowseDetailGridPersistence({
  song: () => props.song,
  previewBpm,
  previewFirstBeatMs,
  previewDownbeatBeatOffset,
  previewTimeBasisOffsetMs,
  previewBeatGridMap,
  resolvePreviewDurationSec,
  bpmTapTimestamps,
  deferPersistToDisk: () => props.deferGridPersist === true,
  onDirtyChange: (dirty) => emit('grid-dirty-change', dirty),
  resolvePersistBeatGridMap: () => resolveDetailBeatGridMap()
})

const forceDynamicGridFrameRefresh = () => {
  syncVisualGridStateFromPreview()
  invalidateWaveformTiles({ preserveDisplay: compactVisualWaveformActive.value })
  resetGridRenderer()
  scheduleGridOverlayDraw()
}

const dynamicBeatGridEdit = useHorizontalBrowseDynamicBeatGridEdit({
  enabled: () => gridEditingEnabled.value,
  autoSyncFromSong: false,
  usesTimelineGrid: () => !!props.audioEditGrid,
  song: () => props.song,
  previewBeatGridMap,
  previewBpm,
  previewBpmInput,
  previewFirstBeatMs,
  previewDownbeatBeatOffset,
  previewStartSec,
  previewWrapRef: wrapRef,
  resolveCurrentSec: () =>
    waveformPlaybackActive.value ? resolveWaveformCurrentSeconds() : resolvePreviewAnchorSec(),
  resolvePreviewAnchorSec,
  resolvePreviewDurationSec: () => props.audioEditGrid?.duration() || resolvePreviewDurationSec(),
  resolveVisibleDurationSec,
  resolveViewportStartSec: resolveRenderedCanvasViewportStartSec,
  clampPreviewStart,
  playbackActive: () => waveformPlaybackActive.value,
  schedulePreviewDraw: scheduleGridOverlayDraw,
  forceGridFrameRefresh: forceDynamicGridFrameRefresh,
  schedulePersistGridDefinition
})

const detailVisible = computed(() => true)
watchHorizontalBrowseRawWaveformLoadingChange({
  previewLoading,
  emitLoadingChange: (loading) => emit('edit-waveform-loading-change', loading)
})

const {
  handlePreviewMouseDownForGridTargetSelect,
  handleSetDownbeatLineAtPlayhead,
  handleGridShift
} = useMixtapeBeatAlignGridAdjust({
  previewWrapRef: wrapRef,
  previewLoading,
  previewMixxxData: mixxxData,
  canAdjustGrid,
  previewPlaying,
  previewDownbeatBeatOffset,
  previewFirstBeatMs,
  previewStartSec,
  bpm: previewBpm,
  firstBeatMs: previewFirstBeatMsComputed,
  resolvePreviewAnchorSec,
  resolvePreviewDurationSec,
  resolveVisibleDurationSec,
  clampPreviewStart,
  getPreviewPlaybackSec: resolveWaveformCurrentSeconds,
  schedulePreviewDraw: scheduleGridOverlayDraw,
  applyPlaybackPhaseCompensation: gridShiftPhase.apply,
  downbeatBeatInterval: PREVIEW_DOWNBEAT_BEAT_INTERVAL,
  dynamicGridEdit: dynamicBeatGridEdit
})

const {
  metronomeEnabled,
  metronomeVolumeLevel,
  metronomeSupported,
  cycleMetronomeState: cycleMetronomeRuntimeState
} = useMixtapeBeatAlignMetronome({
  dialogVisible: detailVisible,
  previewPlaying,
  bpm: previewBpm,
  firstBeatMs: previewFirstBeatMsComputed,
  playbackRate: metronomePlaybackRate,
  resetKey: metronomeResetKey,
  get outputMode() {
    return props.deferGridPersist && !isRekordboxExternalPlaybackSource('', props.song)
      ? 'internal'
      : 'external'
  },
  syncExternalState: syncNativeMetronomeState,
  resolveAnchorSec: () => Math.max(0, Number(props.currentSeconds) || 0),
  beatGridMap: resolveDetailBeatGridMap,
  resolveDurationSec: resolvePreviewDurationSec
})

const canToggleMetronome = computed(() => canAdjustGrid.value && metronomeSupported.value)

const {
  emitToolbarState,
  syncGridStateFromSong,
  handlePreviewBpmInputUpdate,
  handlePreviewBpmInputBlur,
  handlePreviewBpmTap,
  setDownbeatLineAtPlayhead,
  shiftGrid,
  cycleMetronomeState,
  splitAfterPlayhead,
  selectWholeAdjustment,
  deleteBoundary
} = useHorizontalBrowseGridToolbar({
  canAdjustGrid,
  canAdjustBpmInput,
  previewLoading,
  previewBpm,
  previewBpmInput,
  previewFirstBeatMs,
  previewDownbeatBeatOffset,
  previewTimeBasisOffsetMs,
  bpmTapTimestamps,
  metronomeEnabled,
  metronomeVolumeLevel,
  canToggleMetronome,
  emitToolbarStateChange: (value) => emit('toolbar-state-change', value),
  resolveDisplayGridBpm,
  resolveSongFirstBeatMs: () => Number(props.song?.firstBeatMs) || 0,
  resolveSongDownbeatBeatOffset: () => Number(props.song?.downbeatBeatOffset) || 0,
  resolveSongTimeBasisOffsetMs: () => Number(props.song?.timeBasisOffsetMs) || 0,
  scheduleDraw: scheduleGridOverlayDraw,
  schedulePreviewBpmTapReset,
  ...usbGridEditing.bindToolbar({
    persistGridDefinition,
    schedulePersistGridDefinition,
    handleGridShift
  }),
  resetPreviewBpmTap,
  handleSetDownbeatLineAtPlayhead,
  handleMetronomeStateCycle: cycleMetronomeRuntimeState,
  resolveGridControlsDisabled: () => dynamicBeatGridEdit.gridControlsDisabled.value,
  resolveShowSplitAfterPlayhead: () => gridEditingEnabled.value && canAdjustGrid.value,
  resolveShowDeleteBoundary: () => dynamicBeatGridEdit.isBoundarySelected.value,
  resolveGridAdjustScope: () => dynamicBeatGridEdit.adjustmentScope.value,
  handleSelectWholeAdjustment: dynamicBeatGridEdit.selectWholeAdjustment,
  handleSplitAfterPlayhead: dynamicBeatGridEdit.createBoundaryAfterPlayhead,
  handleDeleteBoundary: dynamicBeatGridEdit.deleteSelectedBoundary,
  applyBpmToActiveGridTarget: dynamicBeatGridEdit.setActiveGridBpm
})

watchHorizontalBrowseRawWaveformDynamicGridSelection({
  source: dynamicBeatGridEdit,
  selection: dynamicGridSelection,
  forceFrameRefresh: forceDynamicGridFrameRefresh,
  scheduleGridOverlayDraw,
  emitToolbarState
})

const syncGridStateFromSongForDisplay = () => {
  syncGridStateFromSong()
  dynamicBeatGridEdit.syncFromSong()
  emitToolbarState()
  if (!presentationLinkedGridVisualPending.value) {
    syncVisualGridStateFromPreview()
  }
}

watch(
  () => [props.audioEditGrid, props.audioEditGrid?.read()?.signature] as const,
  ([binding], [previousBinding]) => {
    if (binding !== previousBinding) {
      clearPendingLocalGridSignature()
      dynamicBeatGridEdit.clearHistory()
      syncGridStateFromSongForDisplay()
      forceDynamicGridFrameRefresh()
      return
    }
    if (!binding) return
    dynamicBeatGridEdit.syncPreviewFromActiveTarget()
    emitToolbarState()
    scheduleGridOverlayDraw()
  }
)

const { commitSource: commitAudioEditSourceRaw } = useHorizontalBrowseAudioEditDetailRaw({
  clips: () => props.audioEditClips,
  sourceRawData,
  displayRawData: rawData,
  mixxxData,
  replaceLiveWaveformRaw,
  resetPlaybackRenderState: (resetOptions) =>
    resetWaveformRenderState({
      preserveDisplay: resetOptions?.preserveDisplay !== false
    }),
  reanchorViewport: () => {
    previewStartSec.value = resolvePlaybackAlignedStart(resolveWaveformCurrentSeconds())
  },
  scheduleDraw
})

const {
  requestCompactVisualWaveformStrip,
  maybeContinueCompactVisualWaveformStrip,
  resetCompactVisualWaveformStrip,
  disposeCompactVisualWaveformStrip
} = useHorizontalBrowseCompactVisualWaveformStrip({
  song: () => props.song,
  active: compactVisualWaveformActive,
  rawData: sourceRawData,
  mixxxData,
  previewLoading,
  previewZoom,
  resolveVisibleDurationSec,
  resolvePreviewAnchorSec,
  clampPreviewStart,
  replaceLiveWaveformRaw: (data) => commitAudioEditSourceRaw(data),
  resetPlaybackRenderState: () => resetWaveformRenderState({ preserveDisplay: true }),
  scheduleDraw
})

const maybeContinueWaveformSource = (anchorSec?: number) =>
  maybeContinueCompactVisualWaveformStrip(anchorSec)

const {
  clearPlaybackStableFrameRenderTimer,
  schedulePlaybackStableFrameRender,
  prepareStableFrameForAnchor,
  applyIncomingPreviewTimeScale,
  commitLinkedGridVisualTransaction: commitLinkedGridVisualPresentationTransaction
} = createHorizontalBrowseDetailPresentationActions({
  deck: resolveDetailDeck,
  currentSeconds: () => props.currentSeconds,
  compactVisualWaveformActive,
  previewStartSec,
  clearLocalGridShiftPhaseOffset: gridShiftPhase.clear,
  waveformPlaybackActive: () => waveformPlaybackActive.value,
  linkedGridVisualPending: () => presentationLinkedGridVisualPending.value,
  normalizePreviewTimelineSeconds,
  resolveVisibleDurationSec,
  resolvePreviewDurationSec,
  resolveWaveformCurrentSeconds,
  allowNegativeTimeline: () => Boolean(props.allowNegativeTimeline),
  clampPreviewStart,
  stopStableCanvasPlayback,
  drawWaveformNow,
  measureStableCanvasPresentation,
  getLastAppliedPreviewTimeScale: presentationState.getLastAppliedPreviewTimeScale,
  setLastAppliedPreviewTimeScale: presentationState.setLastAppliedPreviewTimeScale,
  resolveIncomingPreviewTimeScale,
  resolveWaveformPlaybackRate,
  resolveGridTimeBasis: () => ({
    bpm: previewRenderBpm.value,
    firstBeatMs: previewFirstBeatMs.value,
    downbeatBeatOffset: previewDownbeatBeatOffset.value,
    timeBasisOffsetMs: previewTimeBasisOffsetMs.value
  }),
  invalidateWaveformTiles,
  resetGridRenderer,
  maybeContinueWaveformSource,
  scheduleDraw,
  syncGridStateFromSong,
  syncVisualGridStateFromPreview,
  applyPreviewPlaybackPosition,
  publishLinkedGridVisualPhaseSample,
  markLinkedGridVisualTransactionCommitted: () => {
    linkedGridVisualTransactionCommitted = true
  }
})

const commitLinkedGridVisualTransaction = (
  deckState?: HorizontalBrowseLinkedGridVisualTransactionDeckState,
  options?: HorizontalBrowseLinkedGridVisualTransactionCommitOptions
) =>
  props.song?.filePath ? commitLinkedGridVisualPresentationTransaction(deckState, options) : null

const { handleSharedZoomState, handlePresentationState } =
  createHorizontalBrowseDetailPresentationConsumer({
    deck: resolveDetailDeck,
    direction: () => props.direction,
    presentationState: () => props.presentationState,
    previewZoom,
    previewMaxZoom,
    previewStartSec,
    waveformPlaybackActive: () => waveformPlaybackActive.value,
    loopRange: () => props.loopRange,
    resolveWaveformCurrentSeconds,
    resolveWaveformPlaybackRate,
    resolveVisibleDurationSec,
    clampPreviewStart,
    resetGridRenderer,
    maybeContinueWaveformSource,
    setLastAppliedPreviewTimeScale: presentationState.setLastAppliedPreviewTimeScale,
    applyGridTimeBasis: (gridTimeBasis) => {
      visualGridBpm.value = gridTimeBasis.bpm
      visualGridFirstBeatMs.value = gridTimeBasis.firstBeatMs
      visualGridDownbeatBeatOffset.value = gridTimeBasis.downbeatBeatOffset
      visualGridTimeBasisOffsetMs.value = gridTimeBasis.timeBasisOffsetMs
    },
    drawWaveformNow,
    schedulePlaybackStableFrameRender,
    clearPlaybackStableFrameRenderTimer,
    reanchorStableCanvasPlayback,
    scheduleDraw,
    applyPresentationSeekTarget
  })

const resolveLiveTempoPreviewScalers = (bufferIndex: 0 | 1) =>
  bufferIndex === 1
    ? [waveformTempoScalerBackRef.value, overlayTempoScalerBackRef.value]
    : [waveformTempoScalerRef.value, overlayTempoScalerRef.value]

const liveTempoPreviewController = createHorizontalBrowseLiveTempoPreviewController({
  livePlaybackRate: liveTempoPreviewPlaybackRate,
  initialTimeScale: presentationState.getLastAppliedPreviewTimeScale(),
  activeBufferIndex: resolveActiveCanvasBufferIndex,
  scalers: resolveLiveTempoPreviewScalers,
  getLastAppliedTimeScale: presentationState.getLastAppliedPreviewTimeScale,
  resolveIncomingTimeScale: resolveIncomingPreviewTimeScale,
  linkedGridVisualPending: () => presentationLinkedGridVisualPending.value,
  stablePlaybackActive: () => compactVisualWaveformActive.value && waveformPlaybackActive.value,
  currentSeconds: resolveWaveformCurrentSeconds,
  reanchorPlayback: reanchorStableCanvasPlayback,
  applyIncomingTimeScale: applyIncomingPreviewTimeScale
})

watch(
  () => props.liveTempoPreviewRate,
  (liveRate) => liveTempoPreviewController.setPlaybackRate(liveRate),
  { flush: 'sync' }
)

const {
  stopDragging,
  reanchorActiveDrag: reanchorPointerDrag,
  handlePointerDown,
  handleWheel
} = createHorizontalBrowseWaveformPointerInteraction({
  wrapRef,
  dragging,
  previewStartSec,
  previewZoom,
  previewMaxZoom,
  direction: () => props.direction,
  hasSong: () => Boolean(props.song?.filePath) && props.interactionDisabled !== true,
  resolvePreviewDurationSec,
  resolveVisibleDurationSec,
  resolvePreviewAnchorSec,
  resolveWaveformCurrentSeconds,
  clampPreviewStart,
  beginDragCanvasPresentation,
  updateDragCanvasPresentation,
  endDragCanvasPresentation,
  clearDragReleaseHandoff: dragReleaseHandoff.clear,
  beginDragReleaseHandoff: dragReleaseHandoff.begin,
  scrubPreview,
  handlePreviewMouseDownForGridTargetSelect,
  emitToolbarState,
  schedulePersistGridDefinition,
  emitDragSessionStart: () => emit('drag-session-start'),
  emitDragSessionEnd: (payload) => emit('drag-session-end', payload),
  emitZoomChange: (payload) => emit('zoom-change', payload),
  linkedDragActive: () => presentationLinkedDragActive.value,
  linkedDragAnchorSec: () => presentationLinkedDragAnchorSec.value,
  linkedReleaseActive: () =>
    props.presentationState
      ? props.presentationState.owner === 'seek' || props.presentationState.linked === true
      : true,
  resolvePlaybackActive: () => waveformPlaybackActive.value,
  resolveDragResumeOnRelease: () => Boolean(props.playing || waveformPlaybackActive.value),
  resolveDragPlayback: () => dragPlayback?.(resolveDetailDeck()),
  maybeContinueWaveformSource,
  drawWaveformNow,
  scheduleDraw,
  zoomStepFactor: HORIZONTAL_BROWSE_DETAIL_ZOOM_STEP_FACTOR,
  minZoom: HORIZONTAL_BROWSE_DETAIL_MIN_ZOOM,
  clampNumber
})

const { loadWaveform, invalidateLoad } = useHorizontalBrowseRawWaveformSourceLoader({
  song: () => props.song,
  previewLoading,
  compactVisualWaveformActive,
  previewStartSec,
  clearPendingLocalGridSignature,
  clearLocalGridShiftPhaseOffset: gridShiftPhase.clear,
  clearDragReleaseHandoff: dragReleaseHandoff.clear,
  clearPersistTimer,
  clearPlaybackStableFrameRenderTimer,
  resetCompactVisualWaveformStrip,
  invalidateWaveformTiles,
  commitAudioEditSourceRaw,
  resetLiveWaveformData,
  resetGridRenderer,
  clearCanvas,
  syncGridStateFromSongForDisplay,
  resolvePreviewDurationSec,
  scheduleDraw,
  resolvePlaybackAlignedStart,
  resolveWaveformCurrentSeconds,
  requestCompactVisualWaveformStrip
})

useHorizontalBrowseRawWaveformDetailLifecycle({
  props,
  state: {
    presentationLinkedGridVisualPending,
    presentationLinkedGridActive,
    visualGridRenderBpm,
    visualGridFirstBeatMs,
    visualGridDownbeatBeatOffset,
    waveformPlaybackActive,
    compactVisualWaveformActive,
    canAdjustGrid,
    canAdjustBpmInput,
    previewBpm,
    previewRenderBpm,
    previewFirstBeatMs,
    previewDownbeatBeatOffset,
    previewTimeBasisOffsetMs,
    metronomeEnabled,
    metronomeVolumeLevel,
    canToggleMetronome
  },
  resolveWaveformLayout,
  resolveWaveformRenderStyle,
  resolveDetailDeck,
  loadWaveform,
  buildSongGridSignature,
  shouldDeferSongGridSync: (signature) =>
    usbGridEditing.hasPending() || (!props.audioEditGrid && shouldDeferSongGridSync(signature)),
  syncGridStateFromSongForDisplay,
  emitToolbarState,
  scheduleGridOverlayDraw,
  scheduleMarkerOverlayDraw,
  scheduleDraw,
  invalidateWaveformTiles,
  resetGridRenderer,
  publishLinkedGridVisualPhaseSample,
  resolveIncomingPreviewTimeScale,
  liveTempoPreviewActive,
  applyIncomingPreviewTimeScale,
  handleSharedZoomState,
  handlePresentationState,
  applyPresentationSeekTarget,
  syncVisualGridStateFromPreview,
  playbackToggleWatch: {
    playbackActive: () => waveformPlaybackActive.value,
    previewPlaying,
    linkedGridVisualPending: () => presentationLinkedGridVisualPending.value,
    dragging,
    compactVisualWaveformActive,
    resolveStableWaveformSource: resolveCanvasStableWaveformSource,
    dragPresentationReleaseActive,
    resolveCurrentSeconds: resolveWaveformCurrentSeconds,
    resolvePlaybackRate: resolveWaveformPlaybackRate,
    stopLiveWaveformPlayback,
    stopStableCanvasPlayback,
    suppressStablePlaybackReanchor: stablePlaybackReanchorGate.suppress,
    holdStablePlaybackToggleRender,
    measureStableCanvasPresentation,
    shouldRenderStableCanvasForPlaybackToggle,
    applyPreviewPlaybackPosition,
    freezeStableCanvasPlaybackTogglePosition,
    startStableCanvasPlayback,
    maybeContinueWaveformSource
  },
  playbackPositionWatch: {
    direction: () => props.direction,
    currentSeconds: () => props.currentSeconds,
    playbackActive: () => waveformPlaybackActive.value,
    songKey: () => props.song?.filePath ?? '',
    playbackSyncRevision: () => playbackSyncRevision.value,
    seekRevision: () => props.seekRevision,
    seekTargetSeconds: () => props.seekTargetSeconds,
    playbackRate: () => props.playbackRate,
    linkedGridActive: () => presentationLinkedGridActive.value,
    linkedGridVisualPending: () => presentationLinkedGridVisualPending.value,
    linkedGridVisualTransactionCommitted: () => linkedGridVisualTransactionCommitted,
    setLinkedGridVisualTransactionCommitted: (value) => {
      linkedGridVisualTransactionCommitted = value
    },
    dragging,
    compactVisualWaveformActive,
    dragPresentationReleaseActive,
    syncDragPresentationReleaseViewportStart,
    consumeDragPresentationReleaseRequiresFreshFrame,
    normalizePreviewTimelineSeconds,
    resolveEffectiveTimelineEndSec,
    playbackDiscontinuityDetector,
    applyPreviewPlaybackPosition,
    dragReleaseHandoff,
    applyStablePresentationSeekTarget,
    startStableSeekSyncHandoff,
    isStableSeekSyncHandoffActive,
    forceRenderStableSeekTarget,
    isStablePlaybackToggleRenderHeld,
    stopStableCanvasPlayback,
    consumeDragReleaseStablePresentationOffsetLimit,
    measureStableCanvasPresentation,
    adoptStableCanvasRenderRevision,
    hideStableCanvasPresentation,
    applyStableCanvasPresentation,
    reanchorStableCanvasPlayback,
    resolveWaveformPlaybackRate,
    maybeContinueWaveformSource,
    stablePlaybackReanchorCanReanchor: stablePlaybackReanchorGate.canReanchor
  },
  mount: {
    mountWaveformCanvasWorker,
    resolveWrapElement: () => wrapRef.value,
    invalidateWaveformTiles,
    resetGridRenderer,
    emitToolbarState,
    scheduleDraw
  },
  unmount: {
    invalidateLoad,
    resetCompactVisualWaveformStrip,
    clearPersistTimer,
    clearBpmTapResetTimer,
    clearPlaybackStableFrameRenderTimer,
    clearStableSeekRenderRaf,
    stopDragging,
    disposeWaveformCanvas,
    disposeCompactVisualWaveformStrip
  }
})

const { overlayViewport, audioEditSelectionStyle, audioEditInsertedStyles, audioEditBoundStyles } =
  useHorizontalBrowseRawWaveformAudioEditOverlay({
    hasSong: () => Boolean(props.song),
    selection: () => props.audioEditSelection,
    pendingStartSec: () => props.audioEditPendingStartSec,
    pendingEndSec: () => props.audioEditPendingEndSec,
    insertedRanges: () => props.audioEditInsertedRanges,
    // 双轨段落条跟随已显示的波形，只有编辑选区在拖动时直接跟随指针。
    dragging: computed(() => resolveWaveformLayout() === 'full' && dragging.value),
    displayViewportStartSec,
    displayViewportDurationSec,
    previewStartSec,
    resolveVisibleDurationSec
  })

const { hasDetailPhrases, detailPhraseSegments, detailPhraseBoundaries } =
  useHorizontalBrowseDetailPhraseOverlay({
    song: () => props.song,
    previewGrid: () => (props.deferGridPersist ? null : previewBeatGridMap.value),
    durationSeconds: resolvePreviewDurationSec,
    audioEditClips: () => props.audioEditClips,
    viewport: overlayViewport
  })

const reanchorActiveDrag = (anchorSec: number) => {
  if (!dragging.value) return false
  syncGridStateFromSongForDisplay()
  applyIncomingPreviewTimeScale(false)
  resetGridRenderer()
  const safeSeconds = normalizePreviewTimelineSeconds(anchorSec)
  const reanchored = reanchorPointerDrag(safeSeconds)
  if (reanchored) maybeContinueWaveformSource(safeSeconds)
  return reanchored
}

defineExpose(
  createHorizontalBrowseRawWaveformDetailExpose({
    confirmGridShift: gridShiftPhase.confirm,
    setLiveTempoPreviewRate: liveTempoPreviewController.setPlaybackRate,
    setDownbeatLineAtPlayhead,
    shiftGrid,
    updateBpmInput: handlePreviewBpmInputUpdate,
    blurBpmInput: handlePreviewBpmInputBlur,
    tapBpm: handlePreviewBpmTap,
    splitAfterPlayhead,
    selectWholeAdjustment,
    deleteBoundary,
    freezeDynamicGridSelectionForBpmInput: dynamicBeatGridEdit.freezeSelectionForBpmInput,
    releaseDynamicGridSelectionForBpmInput: dynamicBeatGridEdit.releaseSelectionForBpmInput,
    cycleMetronomeState,
    prepareStableFrameForAnchor,
    reanchorActiveDrag,
    resolveActiveDragAnchorSec: () => (dragging.value ? resolvePreviewAnchorSec() : null),
    commitLinkedGridVisualTransaction,
    resolveVisibleDurationSec,
    resolveWrapWidth: () => Number(wrapRef.value?.getBoundingClientRect().width || 0),
    persistGridDefinition: (filePath) =>
      usbGridEditing.flushFile(filePath) ?? persistGridDefinition(filePath),
    syncGridStateFromSongForDisplay: () => {
      clearPendingLocalGridSignature()
      dynamicBeatGridEdit.clearHistory()
      syncGridStateFromSongForDisplay()
      forceDynamicGridFrameRefresh()
    },
    clearGridHistory: dynamicBeatGridEdit.clearHistory,
    resolveDisplayBeatGridMap: resolveDetailBeatGridMap,
    resolveDisplayRekordboxGridEntries: resolveDetailRekordboxGridEntries
  })
)
</script>

<template src="./HorizontalBrowseRawWaveformDetail.template.html"></template>
<style scoped lang="scss" src="./HorizontalBrowseRawWaveformDetail.scss"></style>
