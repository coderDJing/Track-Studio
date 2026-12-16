<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import HorizontalBrowseDeckControlRow from '@renderer/components/HorizontalBrowseDeckControlRow.vue'
import HorizontalBrowseEditDeckControls from '@renderer/components/HorizontalBrowseEditDeckControls.vue'
import { provideHorizontalBrowsePitch } from '@renderer/composables/horizontalBrowse/useHorizontalBrowsePitch'
import HorizontalBrowseAudioEditChrome from '@renderer/components/HorizontalBrowseAudioEditChrome.vue'
import HorizontalBrowseDeckMoveDialog from '@renderer/components/HorizontalBrowseDeckMoveDialog.vue'
import HorizontalBrowseFaderPanel from '@renderer/components/HorizontalBrowseFaderPanel.vue'
import HorizontalBrowseModeShellWaveformStack from '@renderer/components/HorizontalBrowseModeShellWaveformStack.vue'
import type {
  HorizontalBrowseModeShellWaveformStackExpose,
  HorizontalBrowseModeShellWaveformStackModel
} from '@renderer/components/horizontalBrowseModeShellWaveformStackTypes'
import { HORIZONTAL_BROWSE_DETAIL_MIN_ZOOM } from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveform.constants'
import {
  resolveHorizontalBrowseDeckDurationSeconds,
  resolveHorizontalBrowseDeckGridBpm,
  resolveHorizontalBrowseDeckSyncUiEnabled
} from '@renderer/composables/horizontalBrowse/horizontalBrowseShellState'
import type { HorizontalBrowseDeckKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import {
  resolveHorizontalBrowseCuePointSec,
  resolveHorizontalBrowseDefaultCuePointSec
} from '@renderer/composables/horizontalBrowse/horizontalBrowseDetailMath'
import { createHorizontalBrowseDeckEjectHandler } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckEject'
import { useHorizontalBrowseDeckMove } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckMove'
import { useHorizontalBrowseDeckSongs } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckSongs'
import { useHorizontalBrowseDeckTempoControls } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckTempoControls'
import { useHorizontalBrowseDeckTempoNudge } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckTempoNudge'
import { useHorizontalBrowseDeckToolbarInteractions } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckToolbarInteractions'
import { useHorizontalBrowseDeckTransportInteractions } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckTransportInteractions'
import { useHorizontalBrowseEditDeckNavigation } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseEditDeckNavigation'
import { useHorizontalBrowseDeckHotCues } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckHotCues'
import { useHorizontalBrowseDeckMemoryCues } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckMemoryCues'
import { useHorizontalBrowseDeckQuantize } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckQuantize'
import { useHorizontalBrowseDeckSongSync } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckSongSync'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { isHarmonicMixCompatible } from '@shared/keyDisplay'
import emitter from '@renderer/utils/mitt'
import { useHorizontalBrowseDeckAssignment } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckAssignment'
import { createHorizontalBrowseDeckAssigner } from '@renderer/composables/horizontalBrowse/horizontalBrowseDeckAssignment'
import { useHorizontalBrowseTransportController } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseTransportController'
import { useHorizontalBrowseWaveformPreviewSuspension } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseWaveformPreviewSuspension'
import { useHorizontalBrowseTransportMutations } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseTransportMutations'
import { useHorizontalBrowseDeckPreselection } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckPreselection'
import { resolveHorizontalBrowseDeckToolbarPresentation } from '@renderer/composables/horizontalBrowse/horizontalBrowseDeckToolbarPresentation'
import { useHorizontalBrowseFaderControls } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseFaderControls'
import { useHorizontalBrowseVisualizer } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseVisualizer'
import { useHorizontalBrowseDeckSourceState } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckSourceState'
import { useHorizontalBrowseDeckDrop } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckDrop'
import { useHorizontalBrowseDeckInteractionState } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckInteractionState'
import { useHorizontalBrowseSongsRemoved } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseSongsRemoved'
import {
  createDefaultDeckToolbarState,
  createDefaultSharedDetailZoomState,
  type HorizontalBrowseViewMode,
  type SharedDetailZoomState
} from '@renderer/composables/horizontalBrowse/horizontalBrowseModeShellTypes'
import { useHorizontalBrowseModePlaybackHandoff } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseModePlaybackHandoff'
import { useHorizontalBrowseAudioEditShell } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseAudioEditShell'
import { useHorizontalBrowseModeShellHotkeys } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseModeShellHotkeys'
import { useHorizontalBrowseVolumeSync } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseVolumeSync'
import { MAIN_WINDOW_PLAYBACK_SNAPSHOT_REQUEST_EVENT } from '@renderer/utils/mainWindowPlaybackHandoff'
import { useHorizontalBrowseWaveformPresentationCoordinator } from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveformPresentationCoordinator'
import { createHorizontalBrowseWaveformPresentationShellBridge } from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveformPresentationShellBridge'
import { createHorizontalBrowseModeShellDetailTransactions } from '@renderer/composables/horizontalBrowse/horizontalBrowseModeShellDetailTransactions'
import {
  resolveHorizontalBrowseDeckToolbarBpmInputValue,
  resolveHorizontalBrowseDeckWaveformPlaybackActive
} from '@renderer/composables/horizontalBrowse/horizontalBrowseModeShellPresentationResolvers'

type DeckKey = HorizontalBrowseDeckKey
const props = withDefaults(defineProps<{ viewMode?: HorizontalBrowseViewMode }>(), {
  viewMode: 'dual'
})
const runtime = useRuntimeStore()
const {
  topDeckSong,
  bottomDeckSong,
  setDeckSong: setDeckSongState,
  resolveDeckSong
} = useHorizontalBrowseDeckSongs()
const topDeckCuePointSeconds = ref(0)
const bottomDeckCuePointSeconds = ref(0)
const waveformPresentation = useHorizontalBrowseWaveformPresentationCoordinator()
const waveformStackRef = ref<HorizontalBrowseModeShellWaveformStackExpose | null>(null)
const resolveDetailRef = (deck: DeckKey) => waveformStackRef.value?.resolveDetailRef(deck) ?? null
const {
  prepareDeckStableFrameForAnchor,
  reanchorDeckActiveDrag,
  beginLinkedGridVisualTransaction,
  cancelLinkedGridVisualTransaction,
  commitLinkedGridVisualTransaction
} = createHorizontalBrowseModeShellDetailTransactions({
  presentation: waveformPresentation,
  resolveDetailRef
})
const faderPanelRef = ref<InstanceType<typeof HorizontalBrowseFaderPanel> | null>(null)
const topDeckToolbarState = ref(createDefaultDeckToolbarState())
const bottomDeckToolbarState = ref(createDefaultDeckToolbarState())
const sharedDetailZoomState = ref<SharedDetailZoomState>(
  createDefaultSharedDetailZoomState(HORIZONTAL_BROWSE_DETAIL_MIN_ZOOM)
)
const editDetailZoomState = ref<SharedDetailZoomState>(
  createDefaultSharedDetailZoomState(HORIZONTAL_BROWSE_DETAIL_MIN_ZOOM)
)
const horizontalBrowseViewMode = computed<HorizontalBrowseViewMode>(() => props.viewMode)
const isEditMode = computed(() => horizontalBrowseViewMode.value === 'edit')
watch(
  isEditMode,
  (editMode) => {
    waveformPresentation.setSurfaceMode('top', editMode ? 'edit-detail' : 'dual-detail')
    waveformPresentation.setSurfaceMode('bottom', 'dual-detail')
  },
  { immediate: true }
)
const {
  resolveSongsAreaStateBySongListUUID,
  resolveSongListSnapshot,
  resolveDeckSongSourceOptions,
  setDeckSongListSource,
  clearDeckSongListSource,
  clearAllDeckSongListSources
} = useHorizontalBrowseDeckSourceState()
const setDeckSong = (deck: DeckKey, song: ISongInfo | null) => {
  deckTempoInputDirty[deck] = false
  if (!song) {
    cancelDeckAssignment(deck)
    if (deck === 'top') {
      topDeckCuePointSeconds.value = 0
    } else {
      bottomDeckCuePointSeconds.value = 0
    }
  }
  setDeckSongState(deck, song)
  if (!song) {
    clearDeckSongListSource(deck)
  }
}
const deckTempoInputDirty = reactive<Record<DeckKey, boolean>>({
  top: false,
  bottom: false
})
const deckTempoCommitToken = reactive<Record<DeckKey, number>>({
  top: 0,
  bottom: 0
})
const { touchDeckInteraction, clearDeckRecentInteractionTimer } =
  useHorizontalBrowseDeckInteractionState()
const {
  nativeTransport,
  deckSyncState,
  deckSeekIntent,
  topDeckPlaybackRate,
  bottomDeckPlaybackRate,
  auditionPresentationSuspended,
  topDeckRenderCurrentSeconds,
  bottomDeckRenderCurrentSeconds,
  topDeckPlaybackSyncRevision,
  bottomDeckPlaybackSyncRevision,
  resolveTransportDeckSnapshot,
  resolveDeckCurrentSeconds,
  resolveDeckPlaying,
  resolveDeckLoaded,
  resolveDeckDecoding,
  resolveDeckRenderCurrentSeconds,
  syncDeckRenderState,
  setAuditionPresentationSuspended,
  startSnapshotSync,
  stopSnapshotSync,
  startRenderSyncLoop,
  stopRenderSyncLoop,
  holdDeckRenderCurrentSeconds,
  startDeckRenderPlaybackClock,
  primeDeckRenderCurrentSeconds,
  notifyDeckSeekIntent
} = useHorizontalBrowseTransportController({
  linkedGridVisualPending: () =>
    waveformPresentation.state.top.visualPending === true ||
    waveformPresentation.state.bottom.visualPending === true
})
const { handlePlayerInteraction } = useHorizontalBrowseWaveformPreviewSuspension({
  nativeTransport,
  syncDeckRenderState,
  setAuditionPresentationSuspended,
  playerInteractionEnabled: () => !isEditMode.value
})
const notifyDeckSeekPresentationIntent = (deck: DeckKey, seconds: number) => {
  waveformPresentation.markSeek(deck, seconds)
  notifyDeckSeekIntent(deck, seconds)
}
useHorizontalBrowseVisualizer({ nativeTransport })
const { mainWindowVolume, syncCurrentVolume } = useHorizontalBrowseVolumeSync({ nativeTransport })
const topDeckDurationSeconds = computed(() => resolveDeckDurationSeconds('top'))
const bottomDeckDurationSeconds = computed(() => resolveDeckDurationSeconds('bottom'))
const resolveDeckCuePointRef = (deck: DeckKey) =>
  deck === 'top' ? topDeckCuePointSeconds : bottomDeckCuePointSeconds
const resolveDeckDurationSeconds = (deck: DeckKey) =>
  resolveHorizontalBrowseDeckDurationSeconds(
    resolveTransportDeckSnapshot(deck).durationSec,
    resolveDeckSong(deck)?.duration
  )
const topDeckUiPlaying = computed(() => resolveDeckPlaying('top'))
const bottomDeckUiPlaying = computed(() => resolveDeckPlaying('bottom'))
const resolveDeckWaveformPlaybackActive = (deck: DeckKey) =>
  resolveHorizontalBrowseDeckWaveformPlaybackActive({
    deck,
    snapshot: resolveTransportDeckSnapshot(deck),
    auditionSuspended:
      auditionPresentationSuspended.value || nativeTransport.state.auditionSuspended,
    outputInterrupted: nativeTransport.state.outputInterrupted,
    topRenderCurrentSeconds: topDeckRenderCurrentSeconds,
    bottomRenderCurrentSeconds: bottomDeckRenderCurrentSeconds,
    negativePlaybackEpsilonSec: 0.0001
  })
const topDeckWaveformPlaybackActive = computed(() => resolveDeckWaveformPlaybackActive('top'))
const bottomDeckWaveformPlaybackActive = computed(() => resolveDeckWaveformPlaybackActive('bottom'))
const topDeckCueActive = computed(
  () => resolveDeckCuePreviewRuntimeState('top').active || deckPendingCuePreviewOnLoad.top
)
const bottomDeckCueActive = computed(
  () => resolveDeckCuePreviewRuntimeState('bottom').active || deckPendingCuePreviewOnLoad.bottom
)
const topDeckPlayButtonActive = computed(() => topDeckUiPlaying.value && !topDeckCueActive.value)
const bottomDeckPlayButtonActive = computed(
  () => bottomDeckUiPlaying.value && !bottomDeckCueActive.value
)
const topDeckUiDecoding = computed(() => resolveDeckDecoding('top'))
const bottomDeckUiDecoding = computed(() => resolveDeckDecoding('bottom'))
const resolveDeckGridBpm = (deck: DeckKey) =>
  resolveHorizontalBrowseDeckGridBpm(
    resolveTransportDeckSnapshot(deck).effectiveBpm,
    resolveTransportDeckSnapshot(deck).playbackRate,
    resolveDeckSong(deck)?.bpm
  )
const topDeckGridBpm = computed(() => resolveDeckGridBpm('top'))
const bottomDeckGridBpm = computed(() => resolveDeckGridBpm('bottom'))
const deckKeysHarmonicMatched = computed(() =>
  isHarmonicMixCompatible(
    String(topDeckSong.value?.key || ''),
    String(bottomDeckSong.value?.key || '')
  )
)
const syncDeckDefaultCue = (deck: DeckKey, song: ISongInfo | null, force = false) => {
  const target = resolveDeckCuePointRef(deck)
  if (!force && target.value > 0.000001) return
  target.value = resolveHorizontalBrowseDefaultCuePointSec(song, resolveDeckDurationSeconds(deck))
}
const {
  deckQuantizeEnabled,
  toggleDeckQuantize,
  resolveDeckCuePlacementSec,
  resolveDeckMarkerPlacementSec
} = useHorizontalBrowseDeckQuantize({
  resolveDeckPlaying,
  resolveDeckCurrentSeconds,
  resolveDeckRenderCurrentSeconds,
  resolveDeckActiveDragAnchorSec: (deck) => resolveDetailRef(deck)?.resolveActiveDragAnchorSec?.(),
  resolveDeckDurationSeconds: (deck) =>
    resolveTransportDeckSnapshot(deck).effectiveDurationSec || resolveDeckDurationSeconds(deck),
  resolveDeckGridBpm,
  resolveDeckSong,
  resolveDeckDisplayBeatGridMap: (deck) => resolveDetailRef(deck)?.resolveDisplayBeatGridMap?.(),
  resolveDeckDisplayRekordboxGridEntries: (deck) =>
    resolveDetailRef(deck)?.resolveDisplayRekordboxGridEntries?.(),
  resolveCuePointSec: resolveHorizontalBrowseCuePointSec
})
const editQuantizeEnabled = computed(() => deckQuantizeEnabled.top)
const resolveDeckMarkerPlacementSeconds = (deck: DeckKey) =>
  Math.max(0, Number(resolveDeckMarkerPlacementSec(deck)) || 0)
const resolveDeckToolbarBpmInputValue = (deck: DeckKey) =>
  resolveHorizontalBrowseDeckToolbarBpmInputValue({
    deck,
    toolbarState: deck === 'top' ? topDeckToolbarState.value : bottomDeckToolbarState.value,
    deckTempoInputDirty,
    editMode: isEditMode.value,
    resolveDeckSong,
    resolveDeckGridBpm,
    resolveTransportDeckSnapshot
  })
let resolveDeckMasterTempoEnabledForTransport: (deck: DeckKey) => boolean = () => true
const {
  resolveDeckPlaybackRateForTransport,
  resolveDeckTempoNudgeDirection,
  startDeckTempoNudge,
  stopDeckTempoNudge,
  stopAllDeckTempoNudge,
  resetAllDeckTempoNudgePlaybackRates
} = useHorizontalBrowseDeckTempoNudge({
  touchDeckInteraction,
  nativeTransport,
  syncDeckRenderState,
  resolveDeckSong,
  resolveTransportDeckSnapshot
})

const {
  commitDeckStateToNative,
  commitDeckStatesToNative,
  toggleDeckMaster: activateDeckMaster,
  triggerDeckBeatSync: activateDeckBeatSync
} = useHorizontalBrowseTransportMutations({
  touchDeckInteraction,
  nativeTransport,
  syncDeckRenderState,
  commitLinkedGridVisualTransaction,
  beginLinkedGridVisualTransaction,
  cancelLinkedGridVisualTransaction,
  clearLinkedPresentation: waveformPresentation.clearLinkedPresentation,
  resolveDeckSong,
  resolveDeckCurrentSeconds,
  resolveDeckDurationSeconds,
  resolveDeckPlaying,
  resolveDeckPlaybackRate: resolveDeckPlaybackRateForTransport,
  resolveDeckMasterTempoEnabled: (deck) => resolveDeckMasterTempoEnabledForTransport(deck),
  resolveTransportDeckSnapshot
})
const {
  pendingMasterDeck,
  failedMasterDeck,
  pendingBeatSync,
  toggleDeckMaster,
  triggerDeckBeatSync
} = useHorizontalBrowseDeckPreselection({
  editMode: () => isEditMode.value,
  resolveDeckSong,
  resolveDeckSnapshot: resolveTransportDeckSnapshot,
  resolveLeaderDeck: () => deckSyncState.leaderDeck,
  touchDeckInteraction,
  activateMaster: activateDeckMaster,
  activateBeatSync: activateDeckBeatSync
})
const {
  selectSongListDialogVisible,
  selectSongListDialogTargetLibraryName,
  selectSongListDialogActionMode,
  isDeckSongReadOnly,
  openDeckMoveDialog,
  handleDeckMoveSong,
  handleDeckMoveDialogCancel
} = useHorizontalBrowseDeckMove({
  getDeckSong: resolveDeckSong,
  setDeckSong
})
const {
  isDeckMasterTempoEnabled,
  toggleDeckMasterTempo,
  scheduleDeckLiveTargetBpm,
  commitDeckTargetBpm,
  cancelDeckLiveTargetBpm,
  resetDeckTempo
} = useHorizontalBrowseDeckTempoControls({
  resolveDeckSong,
  resolveDeckGridBpm,
  resolveTransportDeckSnapshot,
  nativeTransport,
  onLiveVisualPlaybackRate: (deck, playbackRate) => {
    resolveDetailRef(deck)?.setLiveTempoPreviewRate?.(playbackRate)
  }
})
resolveDeckMasterTempoEnabledForTransport = isDeckMasterTempoEnabled
const handleDeckMasterTempoToggle = (deck: DeckKey) => {
  touchDeckInteraction(deck)
  toggleDeckMasterTempo(deck)
  void nativeTransport.setMasterTempoEnabled(deck, isDeckMasterTempoEnabled(deck))
}

const {
  deckBandState,
  deckCueMonitorState,
  faderControlsExpanded,
  dualTransportSyncEnabled,
  dualTransportSyncActivating,
  dualTransportSyncDeactivating,
  canUseDualTransportSync,
  bindWaveformDragBridge,
  activateDualTransportSync,
  deactivateDualTransportSync,
  handleDualTransportSyncToggle,
  handleDeckBandToggle,
  handleDeckCueMonitorToggle,
  clearAllDeckCueMonitor
} = useHorizontalBrowseFaderControls({
  topDeckSong,
  bottomDeckSong,
  setting: runtime.setting,
  deckSyncState,
  nativeTransport,
  commitDeckStatesToNative,
  syncDeckRenderState,
  commitLinkedGridVisualTransaction,
  beginLinkedGridVisualTransaction,
  cancelLinkedGridVisualTransaction,
  clearLinkedPresentation: waveformPresentation.clearLinkedPresentation,
  resolveDeckSong,
  resolveDeckPlaying,
  resolveDeckCurrentSeconds,
  resolveDeckRenderCurrentSeconds,
  resolveDeckDurationSeconds,
  resolveTransportDeckSnapshot
})
const { assignSongToDeck: assignSongToDeckBase } = createHorizontalBrowseDeckAssigner({
  touchDeckInteraction,
  setDeckSong,
  resolveDeckSong,
  resolveDeckPlaying,
  resolveDeckCurrentSeconds,
  shouldDeferDeckSongPriorityAnalysis: (deck) => {
    const otherDeck = deck === 'top' ? 'bottom' : 'top'
    return resolveDeckPlaying(otherDeck) && !resolveDeckPlaying(deck)
  },
  syncDeckDefaultCue,
  primeDeckRenderCurrentSeconds,
  setDeckBeatGridToNative: nativeTransport.setBeatGrid,
  commitDeckStateToNative
})

const { assignSongToDeck, requestSongForDeck, cancelDeckAssignment } =
  useHorizontalBrowseDeckAssignment({
    confirmSongReplacement: () => audioEdit.confirmSongReplacement(),
    assignSongToDeckBase,
    isEditMode,
    resolveDeckSong,
    resolveDeckPlaying,
    pauseDeck: (deck) => nativeTransport.setPlaying(deck, false),
    suppressEditPause: () => suppressNextEditWaveformLoadingPause(),
    updateSource: (deck, source) =>
      setDeckSongListSource(deck, resolveDeckSongSourceOptions(source))
  })

const {
  deckPendingPlayVisible,
  deckPendingCuePreviewOnLoad,
  suppressDeckCueClick,
  isDeckWaveformDragging,
  resolveDeckWaveformDragAnchorSec,
  resolveActiveWaveformDragSession,
  cancelPendingWaveformDragReleases,
  promoteActiveWaveformDragToLinked,
  demoteLinkedWaveformDragToSingle,
  resolveDeckCuePreviewRuntimeState,
  resolveDeckLoopRange,
  resolveDeckLoopBeatLabel,
  resolveDeckLoopDisabled,
  isDeckLoopActive,
  handleDeckLoopToggle,
  handleDeckLoopStepDown,
  handleDeckLoopStepUp,
  handleDeckLoopPlaybackTick,
  handleDeckRawWaveformDragStart: startDeckRawWaveformDrag,
  handleDeckRawWaveformScrubPreview: previewDeckRawWaveformScrub,
  handleDeckRawWaveformDragEnd: endDeckRawWaveformDrag,
  handleDeckPlayheadSeek: nativeHandleDeckPlayheadSeek,
  handleDeckSectionSeekPlay: nativeHandleDeckSectionSeekPlay,
  handleDeckBarJump,
  handleDeckPhraseJump,
  handleDeckBeatJump: nativeHandleDeckBeatJump,
  buildDeckStoredCueDefinition,
  handleDeckMemoryCueRecall,
  handleDeckHotCueRecall,
  stopAllDeckCuePreview,
  handleWindowDeckCuePointerUp,
  handleDeckCuePointerDown,
  handleDeckCueClick,
  handleDeckCueHotkeyDown,
  handleDeckCueHotkeyUp,
  handleDeckPlayPauseToggle: nativeHandleDeckPlayPauseToggle
} = useHorizontalBrowseDeckTransportInteractions({
  touchDeckInteraction,
  notifyDeckSeekIntent: notifyDeckSeekPresentationIntent,
  holdDeckRenderCurrentSeconds,
  startDeckRenderPlaybackClock,
  prepareDeckStableFrameForAnchor,
  nativeTransport,
  syncDeckRenderState,
  commitLinkedGridVisualTransaction,
  beginLinkedGridVisualTransaction,
  cancelLinkedGridVisualTransaction,
  commitDeckStatesToNative,
  resolveDeckSong,
  resolveDeckGridBpm,
  resolveDeckDurationSeconds,
  resolveDeckCurrentSeconds,
  resolveDeckRenderCurrentSeconds,
  resolveDeckPlaying,
  resolveDeckLoaded,
  resolveTransportDeckSnapshot,
  resolveDeckCuePointRef,
  resolveDeckCuePlacementSec,
  resolveBrowseViewMode: () => horizontalBrowseViewMode.value,
  resolveDeckQuantizeEnabled: (deck) => deckQuantizeEnabled[deck],
  resolveDualTransportSyncEnabled: () =>
    dualTransportSyncEnabled.value && canUseDualTransportSync.value,
  ensureDualTransportSync: activateDualTransportSync,
  deactivateDualTransportSync
})
const {
  handleDeckRawWaveformDragStart: startNativeRawWaveformDrag,
  handleDeckRawWaveformScrubPreview: previewNativeRawWaveformDrag,
  handleDeckRawWaveformDragEnd: endNativeRawWaveformDrag,
  handleDetailZoomChange
} = createHorizontalBrowseWaveformPresentationShellBridge({
  presentation: waveformPresentation,
  resolveLinkedDragActive: () =>
    !isEditMode.value && dualTransportSyncEnabled.value && canUseDualTransportSync.value,
  resolveZoomLinked: () => horizontalBrowseViewMode.value !== 'edit',
  resolveDeckRenderCurrentSeconds,
  resolveDeckWaveformDragAnchorSec,
  startDeckRawWaveformDrag,
  previewDeckRawWaveformScrub,
  endDeckRawWaveformDrag,
  resolveDeckSyncEnabled: (deck) => resolveDeckSyncUiEnabled(deck) || pendingBeatSync[deck],
  resolveTransportDeckSnapshot,
  reanchorDeckActiveDrag,
  resolveActiveWaveformDragSession,
  cancelPendingWaveformDragReleases,
  promoteActiveWaveformDragToLinked,
  demoteLinkedWaveformDragToSingle,
  bindFaderWaveformDragBridge: bindWaveformDragBridge,
  sharedDetailZoomState,
  editDetailZoomState
})
const audioOutputDeviceId = computed(() => String(runtime.setting.audioOutputDeviceId || ''))
let editPlaybackBridge: {
  active: () => boolean
  playing: () => boolean
  currentSeconds: () => number
  durationSeconds: () => number
  togglePlayPause: (deck: DeckKey) => void
} | null = null
const resolveEffectiveDeckPlaying = (deck: DeckKey) =>
  deck === 'top' && editPlaybackBridge?.active()
    ? editPlaybackBridge.playing()
    : resolveDeckPlaying(deck)
const resolveEffectiveDeckCurrentSeconds = (deck: DeckKey) =>
  deck === 'top' && editPlaybackBridge?.active()
    ? editPlaybackBridge.currentSeconds()
    : resolveDeckCurrentSeconds(deck)
const resolveEffectiveDeckRenderCurrentSeconds = (deck: DeckKey) =>
  deck === 'top' && editPlaybackBridge?.active()
    ? editPlaybackBridge.currentSeconds()
    : resolveDeckRenderCurrentSeconds(deck)
const resolveEffectiveDeckDurationSeconds = (deck: DeckKey) =>
  deck === 'top' && editPlaybackBridge?.active()
    ? editPlaybackBridge.durationSeconds()
    : resolveDeckDurationSeconds(deck)
const {
  editBeatStep,
  canPreviousEditSong,
  canNextEditSong,
  loadEditAdjacentSong: nativeLoadEditAdjacentSong,
  jumpEditDeckByBeats: nativeJumpEditDeckByBeats
} = useHorizontalBrowseEditDeckNavigation({
  topDeckSong,
  assignSongToDeck,
  handleDeckBeatJump: nativeHandleDeckBeatJump,
  resolveDeckPlaying: resolveEffectiveDeckPlaying,
  handleDeckPlayPauseToggle: (deck) =>
    editPlaybackBridge
      ? editPlaybackBridge.togglePlayPause(deck)
      : nativeHandleDeckPlayPauseToggle(deck)
})
const {
  audioEdit,
  gridEditMode,
  topDeckVisibleCurrentSeconds,
  topDeckVisibleDurationSeconds,
  topDeckVisiblePlaying,
  handleDeckPlayPauseToggle,
  handleDeckPlayheadSeek,
  handleDeckSectionSeekPlay,
  handleDeckRawWaveformDragStart,
  handleDeckRawWaveformScrubPreview,
  handleDeckRawWaveformDragEnd,
  loadEditAdjacentSong,
  jumpEditDeckByBeats
} = useHorizontalBrowseAudioEditShell({
  isEditMode,
  topDeckSong,
  sourceDurationSec: topDeckDurationSeconds,
  quantizeEnabled: editQuantizeEnabled,
  nativePlaying: topDeckUiPlaying,
  nativeSeconds: topDeckRenderCurrentSeconds,
  nativePlayToggle: nativeHandleDeckPlayPauseToggle,
  nativeSeek: nativeHandleDeckPlayheadSeek,
  nativeSectionSeekPlay: nativeHandleDeckSectionSeekPlay,
  nativeLoadEditAdjacentSong,
  nativeJumpEditDeckByBeats,
  resolveDisplayGrid: () => resolveDetailRef('top')?.resolveDisplayBeatGridMap?.(),
  editBeatStep,
  resolveDeckPlaying,
  assignSongToDeck,
  nativeTransport,
  notifySeekIntent: (seconds) => notifyDeckSeekPresentationIntent('top', seconds),
  nativeRawWaveformDragStart: startNativeRawWaveformDrag,
  nativeRawWaveformScrubPreview: previewNativeRawWaveformDrag,
  nativeRawWaveformDragEnd: endNativeRawWaveformDrag,
  resolveCuePointSec: () => topDeckCuePointSeconds.value,
  resolveLoopRange: () => resolveDeckLoopRange('top'),
  volume: mainWindowVolume,
  outputDeviceId: audioOutputDeviceId
})
editPlaybackBridge = {
  active: () => isEditMode.value && audioEdit.enabled.value && audioEdit.playback.ready.value,
  playing: () => topDeckVisiblePlaying.value,
  currentSeconds: () => topDeckVisibleCurrentSeconds.value,
  durationSeconds: () => topDeckVisibleDurationSeconds.value,
  togglePlayPause: handleDeckPlayPauseToggle
}
provideHorizontalBrowsePitch({
  edit: audioEdit,
  editMode: isEditMode,
  song: resolveDeckSong,
  rate: resolveDeckPlaybackRateForTransport,
  locked: isDeckMasterTempoEnabled,
  send: nativeTransport.setPitch
})
// 暂存箱等壳外组件要靠这个判断「这一轨此刻是否真的在播」。
watch(
  () => [topDeckVisiblePlaying.value, bottomDeckUiPlaying.value] as const,
  ([top, bottom]) => {
    runtime.horizontalBrowseDecks.topPlaying = top
    runtime.horizontalBrowseDecks.bottomPlaying = bottom
  },
  { immediate: true }
)
const handleTopDeckEjectSong = () => {
  if (isEditMode.value) {
    audioEdit.handleContextChange(() => handleDeckEjectSong('top'))
    return
  }
  void handleDeckEjectSong('top')
}
const { handleDeckHotCuePress, handleDeckHotCueDelete, handleSongHotCuesUpdated } =
  useHorizontalBrowseDeckHotCues({
    resolveDeckSong,
    setDeckSong,
    resolveDeckMarkerPlacementSec: resolveDeckMarkerPlacementSeconds,
    resolveDeckPlaying,
    resolveDeckDurationSeconds,
    resolveTransportDeckSnapshot,
    buildDeckStoredCueDefinition,
    handleDeckHotCueRecall,
    nativeTransport,
    commitDeckStatesToNative,
    syncDeckRenderState,
    isDeckLoopActive
  })
const {
  handleDeckMemoryCueCreate,
  handleDeckMemoryCueDelete,
  handleDeckMemoryCueRecallPress,
  handleSongMemoryCuesUpdated
} = useHorizontalBrowseDeckMemoryCues({
  resolveDeckSong,
  setDeckSong,
  buildDeckStoredCueDefinition,
  handleDeckMemoryCueRecall
})
const handleDeckEjectSong = createHorizontalBrowseDeckEjectHandler({
  resolveDeckCuePreviewRuntimeState,
  resolveTransportDeckSnapshot,
  nativeTransport,
  setDeckSong,
  commitDeckStateToNative,
  suppressDeckCueClick
})
const handleDeckQuantizeToggle = (deck: DeckKey) => {
  touchDeckInteraction(deck)
  toggleDeckQuantize(deck)
}
const shouldPreserveGridShiftPhase = (deck: DeckKey) => {
  const snapshot = resolveTransportDeckSnapshot(deck)
  return snapshot.syncEnabled && snapshot.syncLock === 'full'
}
const {
  handleToolbarStateChange,
  handleDeckSetDownbeatLineAtPlayhead,
  handleDeckGridShiftLargeLeft,
  handleDeckGridShiftSmallLeft,
  handleDeckGridShiftSmallRight,
  handleDeckGridShiftLargeRight,
  handleDeckMetronomeStateCycle,
  handleDeckBpmTap,
  handleDeckBpmInputUpdate,
  handleDeckBpmInputLive,
  handleDeckBpmInputBlur,
  handleDeckSelectWholeAdjustment,
  handleDeckSplitAfterPlayhead,
  handleDeckDeleteBoundary
} = useHorizontalBrowseDeckToolbarInteractions({
  topDeckToolbarState,
  bottomDeckToolbarState,
  deckTempoInputDirty,
  deckTempoCommitToken,
  touchDeckInteraction,
  resolveDetailRef,
  resolveDeckToolbarBpmInputValue,
  shouldPreserveGridShiftPhase,
  shouldCommitBpmInputAsGridEdit: (deck) => isEditMode.value && deck === 'top',
  scheduleDeckLiveTargetBpm,
  commitDeckTargetBpm,
  cancelDeckLiveTargetBpm
})

const resolveDeckSyncUiEnabled = (deck: DeckKey) =>
  resolveHorizontalBrowseDeckSyncUiEnabled(
    Boolean(resolveDeckSong(deck)),
    resolveTransportDeckSnapshot(deck).syncEnabled,
    resolveDeckCuePreviewRuntimeState(deck).syncEnabledBefore
  )

const resolveDeckToolbarState = (deck: DeckKey) =>
  resolveHorizontalBrowseDeckToolbarPresentation({
    toolbarState: deck === 'top' ? topDeckToolbarState.value : bottomDeckToolbarState.value,
    bpmInputValue: resolveDeckToolbarBpmInputValue(deck),
    loopBeatLabel: resolveDeckLoopBeatLabel(deck),
    loopActive: isDeckLoopActive(deck),
    loopDisabled: resolveDeckLoopDisabled(deck),
    editMode: isEditMode.value,
    editSaving: isEditMode.value && deck === 'top' && audioEdit.saving.value,
    editSubMode: audioEdit.subMode.value,
    song: resolveDeckSong(deck)
  })
useHorizontalBrowseModeShellHotkeys({
  runtime,
  onPlayerInteraction: handlePlayerInteraction,
  touchDeckInteraction,
  resolveDeckSong,
  ejectDeckSong: (deck) => handleDeckEjectSong(deck, 'removed'),
  openDeckMoveDialog,
  onTogglePlayPause: handleDeckPlayPauseToggle,
  onToggleTransportSync: handleDualTransportSyncToggle,
  onCueKeyDown: (deck) => (isEditMode.value ? false : handleDeckCueHotkeyDown(deck)),
  onCueKeyUp: (deck) => {
    if (!isEditMode.value) handleDeckCueHotkeyUp(deck)
  },
  onDeckHotCuePress: handleDeckHotCuePress,
  isEditMode,
  audioEdit,
  onJumpBar: handleDeckBarJump,
  onJumpPhrase: handleDeckPhraseJump,
  onJumpEditBeats: jumpEditDeckByBeats,
  faderPanel: faderPanelRef,
  onNavigateEditSong: loadEditAdjacentSong,
  guardSongContextChange: (action) => {
    if (isEditMode.value) return audioEdit.handleContextChange(action)
    void action()
    return true
  }
})

const {
  isDeckHovered,
  handleRegionDragEnter,
  handleRegionDragOver,
  handleRegionDragLeave,
  handleRegionDrop,
  handleGlobalDragFinish
} = useHorizontalBrowseDeckDrop({
  resolveSongsAreaStateBySongListUUID,
  resolveSongListSnapshot,
  assignSongToDeck: requestSongForDeck
})

const {
  disposeSongSync,
  handleExternalDeckSongLoad,
  handleSongGridBatchUpdated,
  handleSongGridUpdated,
  handleSongKeyUpdated,
  handleSongStructureUpdated
} = useHorizontalBrowseDeckSongSync({
  topDeckSong,
  bottomDeckSong,
  resolveDeckSong,
  setDeckSong,
  syncDeckDefaultCue,
  setDeckBeatGridToNative: (deck, payload) => nativeTransport.setBeatGrid(deck, payload),
  assignSongToDeck: requestSongForDeck
})

const handleSharedGridBatchUpdated = (
  payloads: Array<{
    filePath?: string
    timeBasisOffsetMs?: number
    beatGridMap?: ISongInfo['beatGridMap'] | null
  }>
) => {
  handleSongGridBatchUpdated(undefined, payloads)
}

watch(
  () => deckSyncState.leaderDeck,
  (leaderDeck) => {
    runtime.horizontalBrowseDecks.leaderDeck =
      leaderDeck === 'top' || leaderDeck === 'bottom' ? leaderDeck : null
  },
  { immediate: true }
)

const {
  suppressNextEditWaveformLoadingPause,
  handleEditWaveformLoadingChange,
  handleMainWindowPlaybackSnapshotRequest,
  markPlaybackHandoffReady,
  clearPlaybackHandoffRuntimeState,
  syncDeckDataToPlayingData
} = useHorizontalBrowseModePlaybackHandoff({
  runtime,
  horizontalBrowseViewMode,
  deckSyncState,
  faderPanelRef,
  clearAllDeckCueMonitor,
  stopAllDeckCuePreview,
  resetAllDeckTempoNudgePlaybackRates,
  deactivateDualTransportSync,
  nativeTransport,
  resolveDeckSong,
  resolveDeckPlaying: resolveEffectiveDeckPlaying,
  resolveDeckCurrentSeconds: resolveEffectiveDeckCurrentSeconds,
  resolveDeckRenderCurrentSeconds: resolveEffectiveDeckRenderCurrentSeconds,
  resolveDeckDurationSeconds: resolveEffectiveDeckDurationSeconds,
  resolveTransportDeckSnapshot,
  setDeckSong,
  assignSongToDeck,
  notifyDeckSeekIntent: notifyDeckSeekPresentationIntent,
  commitDeckStateToNative,
  syncDeckRenderState,
  handleDeckPlayPauseToggle
})

const { handleSongsRemoved } = useHorizontalBrowseSongsRemoved({
  resolveDeckSong,
  handleDeckEjectSong: (deck) => handleDeckEjectSong(deck, 'removed')
})

const waveformStackModel: HorizontalBrowseModeShellWaveformStackModel = {
  isEditMode,
  topDeckSong,
  bottomDeckSong,
  deckSyncState,
  deckKeysHarmonicMatched,
  topDeckVisibleCurrentSeconds,
  topDeckVisibleDurationSeconds,
  topDeckVisiblePlaying,
  bottomDeckRenderCurrentSeconds,
  bottomDeckDurationSeconds,
  bottomDeckUiPlaying,
  audioEdit,
  deckQuantizeEnabled,
  topDeckWaveformPlaybackActive,
  bottomDeckWaveformPlaybackActive,
  topDeckPlaybackRate,
  bottomDeckPlaybackRate,
  topDeckPlaybackSyncRevision,
  bottomDeckPlaybackSyncRevision,
  topDeckGridBpm,
  bottomDeckGridBpm,
  topDeckCuePointSeconds,
  bottomDeckCuePointSeconds,
  deckSeekIntent,
  sharedDetailZoomState,
  editDetailZoomState,
  gridEditMode,
  waveformPresentation,
  isDeckHovered,
  resolveDeckSyncUiEnabled,
  pendingMasterDeck,
  failedMasterDeck,
  pendingBeatSync,
  resolveDeckToolbarState,
  resolveDeckLoopRange,
  isDeckSongReadOnly,
  isDeckMasterTempoEnabled,
  resolveDeckTempoNudgeDirection,
  handleRegionDragEnter,
  handleRegionDragOver,
  handleRegionDragLeave,
  handleRegionDrop,
  triggerDeckBeatSync,
  toggleDeckMaster,
  handleTopDeckEjectSong,
  handleDeckEjectSong,
  handleDeckPlayheadSeek,
  handleDeckSectionSeekPlay,
  handleDeckSetDownbeatLineAtPlayhead,
  handleDeckGridShiftLargeLeft,
  handleDeckGridShiftSmallLeft,
  handleDeckGridShiftSmallRight,
  handleDeckGridShiftLargeRight,
  handleDeckBpmInputUpdate,
  handleDeckBpmInputLive,
  handleDeckBpmInputBlur,
  handleDeckBpmTap,
  handleDeckMemoryCueCreate,
  handleDeckSelectWholeAdjustment,
  handleDeckSplitAfterPlayhead,
  handleDeckDeleteBoundary,
  handleDeckMetronomeStateCycle,
  handleDeckLoopStepDown,
  handleDeckLoopStepUp,
  handleDeckLoopToggle,
  handleDeckMasterTempoToggle,
  resetDeckTempo,
  handleDeckQuantizeToggle,
  startDeckTempoNudge,
  stopDeckTempoNudge,
  openDeckMoveDialog,
  resolveDeckPlaybackRateForTransport,
  isDeckWaveformDragging,
  resolveDeckWaveformDragAnchorSec,
  shouldPreserveGridShiftPhase,
  handleToolbarStateChange,
  handleDetailZoomChange,
  handleDeckRawWaveformDragStart,
  handleDeckRawWaveformScrubPreview,
  handleDeckRawWaveformDragEnd,
  handleEditWaveformLoadingChange,
  handleDeckHotCuePress,
  handleDeckHotCueDelete,
  handleDeckMemoryCueRecallPress,
  handleDeckMemoryCueDelete
}

onMounted(() => {
  startSnapshotSync()
  void nativeTransport.reset().finally(() => {
    faderPanelRef.value?.syncCrossfaderValue(0)
    syncCurrentVolume()
    markPlaybackHandoffReady()
  })
  startRenderSyncLoop(handleDeckLoopPlaybackTick)
  window.addEventListener('drop', handleGlobalDragFinish, true)
  window.addEventListener('dragend', handleGlobalDragFinish, true)
  window.addEventListener('pointerup', handleWindowDeckCuePointerUp)
  window.addEventListener('pointercancel', handleWindowDeckCuePointerUp)
  window.addEventListener('blur', stopAllDeckCuePreview)
  emitter.on(MAIN_WINDOW_PLAYBACK_SNAPSHOT_REQUEST_EVENT, handleMainWindowPlaybackSnapshotRequest)
  emitter.on('horizontalBrowse/load-song', handleExternalDeckSongLoad)
  emitter.on('songsRemoved', handleSongsRemoved)
  emitter.on('horizontalBrowse/shared-grid-batch-updated', handleSharedGridBatchUpdated)
  window.electron.ipcRenderer.on('song-grid-batch-updated', handleSongGridBatchUpdated)
  window.electron.ipcRenderer.on('song-grid-updated', handleSongGridUpdated)
  window.electron.ipcRenderer.on('song-key-updated', handleSongKeyUpdated)
  window.electron.ipcRenderer.on('song-structure-updated', handleSongStructureUpdated)
  window.electron.ipcRenderer.on('song-hot-cues-updated', handleSongHotCuesUpdated)
  window.electron.ipcRenderer.on('song-memory-cues-updated', handleSongMemoryCuesUpdated)
})

onUnmounted(() => {
  stopAllDeckCuePreview()
  stopAllDeckTempoNudge()
  clearPlaybackHandoffRuntimeState()
  stopSnapshotSync()
  void nativeTransport.reset().catch((error) => {
    console.error('[horizontal-browse] reset transport failed on exit', error)
  })
  stopRenderSyncLoop()
  clearDeckRecentInteractionTimer('top')
  clearDeckRecentInteractionTimer('bottom')
  window.removeEventListener('drop', handleGlobalDragFinish, true)
  window.removeEventListener('dragend', handleGlobalDragFinish, true)
  window.removeEventListener('pointerup', handleWindowDeckCuePointerUp)
  window.removeEventListener('pointercancel', handleWindowDeckCuePointerUp)
  window.removeEventListener('blur', stopAllDeckCuePreview)
  disposeSongSync()
  emitter.off(MAIN_WINDOW_PLAYBACK_SNAPSHOT_REQUEST_EVENT, handleMainWindowPlaybackSnapshotRequest)
  emitter.off('horizontalBrowse/load-song', handleExternalDeckSongLoad)
  emitter.off('songsRemoved', handleSongsRemoved)
  emitter.off('horizontalBrowse/shared-grid-batch-updated', handleSharedGridBatchUpdated)
  window.electron.ipcRenderer.removeListener('song-grid-batch-updated', handleSongGridBatchUpdated)
  window.electron.ipcRenderer.removeListener('song-grid-updated', handleSongGridUpdated)
  window.electron.ipcRenderer.removeListener('song-key-updated', handleSongKeyUpdated)
  window.electron.ipcRenderer.removeListener('song-structure-updated', handleSongStructureUpdated)
  window.electron.ipcRenderer.removeListener('song-hot-cues-updated', handleSongHotCuesUpdated)
  window.electron.ipcRenderer.removeListener(
    'song-memory-cues-updated',
    handleSongMemoryCuesUpdated
  )
  syncDeckDataToPlayingData()
  runtime.horizontalBrowseDecks.topSong = null
  runtime.horizontalBrowseDecks.bottomSong = null
  runtime.horizontalBrowseDecks.leaderDeck = null
  runtime.horizontalBrowseDecks.topPlaying = false
  runtime.horizontalBrowseDecks.bottomPlaying = false
  clearAllDeckSongListSources()
})
</script>

<template>
  <div
    class="horizontal-shell"
    :class="{
      'is-edit-mode': isEditMode,
      'is-fader-controls-expanded': faderControlsExpanded && !isEditMode
    }"
    @pointerdown.capture="handlePlayerInteraction"
    @wheel.capture="handlePlayerInteraction"
    @keydown.capture="handlePlayerInteraction"
    @drop.capture="handlePlayerInteraction"
  >
    <div class="controls" :class="{ 'controls--edit': isEditMode }">
      <HorizontalBrowseEditDeckControls
        v-if="isEditMode"
        v-model:beat-step="editBeatStep"
        :song-present="!!topDeckSong"
        :can-previous-song="canPreviousEditSong"
        :can-next-song="canNextEditSong"
        :disabled="audioEdit.saving.value"
        @previous-song="loadEditAdjacentSong(-1)"
        @next-song="loadEditAdjacentSong(1)"
        @jump-beats="jumpEditDeckByBeats"
      />

      <HorizontalBrowseDeckControlRow
        deck="top"
        :playing="isEditMode ? topDeckVisiblePlaying && !topDeckCueActive : topDeckPlayButtonActive"
        :decoding="topDeckUiDecoding || (isEditMode && audioEdit.playback.preparing.value)"
        :pending-play="deckPendingPlayVisible.top"
        :pending-cue="deckPendingCuePreviewOnLoad.top"
        :cue-active="topDeckCueActive"
        :bands-visible="faderControlsExpanded && !isEditMode"
        :bands="deckBandState.top"
        :song-present="!!topDeckSong"
        :disabled="isEditMode && audioEdit.saving.value"
        :show-cue="!isEditMode"
        :cue-monitor-enabled="deckCueMonitorState.top"
        @cue-pointer-down="handleDeckCuePointerDown('top', $event)"
        @cue-click="handleDeckCueClick('top')"
        @cue-hotkey="
          (active) => (active ? handleDeckCueHotkeyDown('top') : handleDeckCueHotkeyUp('top'))
        "
        @play-toggle="handleDeckPlayPauseToggle('top')"
        @toggle-band="handleDeckBandToggle"
        @toggle-cue-monitor="handleDeckCueMonitorToggle"
      />

      <HorizontalBrowseFaderPanel
        v-if="!isEditMode"
        ref="faderPanelRef"
        v-model:expanded="faderControlsExpanded"
        :native-transport="nativeTransport"
        :main-window-volume="mainWindowVolume"
        :transport-sync-enabled="dualTransportSyncEnabled || dualTransportSyncActivating"
        :transport-sync-disabled="
          !canUseDualTransportSync || dualTransportSyncActivating || dualTransportSyncDeactivating
        "
        @toggle-transport-sync="handleDualTransportSyncToggle"
      />

      <HorizontalBrowseDeckControlRow
        v-if="!isEditMode"
        deck="bottom"
        :playing="bottomDeckPlayButtonActive"
        :decoding="bottomDeckUiDecoding"
        :pending-play="deckPendingPlayVisible.bottom"
        :pending-cue="deckPendingCuePreviewOnLoad.bottom"
        :cue-active="bottomDeckCueActive"
        :bands-visible="faderControlsExpanded"
        :bands="deckBandState.bottom"
        :song-present="!!bottomDeckSong"
        :show-cue="true"
        :cue-monitor-enabled="deckCueMonitorState.bottom"
        @cue-pointer-down="handleDeckCuePointerDown('bottom', $event)"
        @cue-click="handleDeckCueClick('bottom')"
        @cue-hotkey="
          (active) => (active ? handleDeckCueHotkeyDown('bottom') : handleDeckCueHotkeyUp('bottom'))
        "
        @play-toggle="handleDeckPlayPauseToggle('bottom')"
        @toggle-band="handleDeckBandToggle"
        @toggle-cue-monitor="handleDeckCueMonitorToggle"
      />
    </div>

    <HorizontalBrowseModeShellWaveformStack ref="waveformStackRef" :model="waveformStackModel" />

    <HorizontalBrowseAudioEditChrome
      v-if="isEditMode"
      :save-open="audioEdit.saveOpen.value"
      :pitch-summary="audioEdit.pitchSaveSummary.value"
      :leave-open="audioEdit.leaveOpen.value"
      :original-title="String(topDeckSong?.title || topDeckSong?.fileName || '')"
      :original-format="audioEdit.originalFormat.value"
      :version-preview-name="audioEdit.versionPreviewName.value"
      :lossless-source="audioEdit.losslessSource.value"
      @confirm-save="void audioEdit.commitSave($event)"
      @cancel-save="audioEdit.cancelSave()"
      @leave-save="audioEdit.finishLeave('save')"
      @leave-discard="audioEdit.finishLeave('discard')"
      @leave-cancel="audioEdit.finishLeave('cancel')"
    />
    <HorizontalBrowseDeckMoveDialog
      :visible="selectSongListDialogVisible"
      :library-name="selectSongListDialogTargetLibraryName"
      :action-mode="selectSongListDialogActionMode"
      @confirm="handleDeckMoveSong"
      @cancel="handleDeckMoveDialogCancel"
    />
  </div>
</template>

<style scoped lang="scss" src="./HorizontalBrowseModeShell.scss"></style>
