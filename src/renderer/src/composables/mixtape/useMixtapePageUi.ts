import { useMixtapeTrackPitch } from './useMixtapeTrackPitch'
import { planStemRangeEdit, type StemRangeAction } from '@shared/mixtapeVocalOnly'
import { useTransitionReviews } from './useTransitionReviews'
import { useHarmonicTimelineOrder } from './useHarmonicTimelineOrder'
import { useMixtapeTransitionDirectory } from './useMixtapeTransitionDirectory'
import { fitNewMashupOnOpen } from './timelineRangeZoom'
import { createTrackMashupEntry } from './trackMashupEntry'
import { createTimelineEditCommands } from './timelineEditCommands'
import { useLibraryBackings } from './useLibraryBackings'
import { useVocalPlacements } from './useVocalPlacements'
import { useTransitionRhythm } from './useTransitionRhythm'
import { useTransitionResize } from './useTransitionResize'
import { useTransitionMove } from './useTransitionMove'
import { useDropAlignment } from './useDropAlignment'
import { useTransitionAudition } from './useTransitionAudition'
import { useTransitionFadeMenu } from './useTransitionFadeMenu'
import { applyAuditionTempoGlide } from './transitionTempoGlide'
import type {
  TransitionPreset,
  TransitionPair,
  HandoffLane,
  HandoffStyle
} from './transitionPresets'
import { TIMELINE_SIDE_PADDING_PX } from './constants'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { resolveSampleLanePlacements } from './mixtapeSamplePlacement'
import { sampleClipLength, sampleSourceDuration } from './timelineSampleClips'
import { sampleSourceStarts } from './mixtapeSampleLinks'
import { snapToMixtapeMasterBeat, transitionBeatClock } from './timelineBeatNavigation'
import { computed, nextTick, ref, watch, type CSSProperties, type Ref } from 'vue'
import ascendingOrderAsset from '@renderer/assets/ascending-order.svg?asset'
import descendingOrderAsset from '@renderer/assets/descending-order.svg?asset'
import { useWaveformPreviewPlayer } from '@renderer/pages/modules/songsArea/composables/useWaveformPreviewPlayer'
import { useMixtape } from '@renderer/composables/useMixtape'
import { createMixtapeGainEnvelopeEditor } from '@renderer/composables/mixtape/useGainEnvelopeEditor'
import { useMixtapeAutoGainDialog } from '@renderer/composables/mixtape/useMixtapeAutoGainDialog'
import { useMixtapeEnvelopePreview } from '@renderer/composables/mixtape/useMixtapeEnvelopePreview'
import { useMixtapeMixParamUi } from '@renderer/composables/mixtape/useMixtapeMixParamUi'
import { useMixtapeMasterTempoLane } from '@renderer/composables/mixtape/useMixtapeMasterTempoLane'
import { useMixtapeOutputAvailability } from '@renderer/composables/mixtape/useMixtapeOutputAvailability'
import { useMixtapeShellUi } from '@renderer/composables/mixtape/useMixtapeShellUi'
import { useMixtapeStemPlaceholderState } from '@renderer/composables/mixtape/useMixtapeStemPlaceholderState'
import { useMixtapeTrackLoopEditor } from '@renderer/composables/mixtape/useMixtapeTrackLoopEditor'
import { useMixtapeTrackDragUndo } from '@renderer/composables/mixtape/useMixtapeTrackDragUndo'
import { useMixtapeCueOverlap } from '@renderer/composables/mixtape/useMixtapeCueOverlap'
import { useTransitionLevelCheck } from './useTransitionLevelCheck'
import { useMixtapeTrackMenuLocation } from './useMixtapeTrackMenuLocation'
import { resolveStemSwapTarget } from './stemSwapPreset'
import { MIXTAPE_STEM_SEGMENT_PARAMS } from './gainEnvelope'
import { positionLockMarkers, type PositionLockMarker } from './positionLockMarkers'
import { HANDOFF_LABEL_KEYS, isBlendParam, findCurveHandoffs } from './curveHandoff'
import { findStemHandoffs } from './stemHandoff'
import { useMixtapeProjectGain } from '@renderer/composables/mixtape/useMixtapeProjectGain'
import confirmDialog from '@renderer/components/confirmDialog'
import type {
  MixtapeEnvelopeParamId,
  MixtapeTrack,
  MixtapeWaveformStemId,
  TimelineTrackLayout
} from '@renderer/composables/mixtape/types'
import {
  MIXTAPE_WINDOW_VOLUME_STORAGE_KEY,
  readWindowVolume,
  writeWindowVolume
} from '@renderer/utils/windowVolume'
import { formatWindowTitle } from '@renderer/utils/windowTitle'

type UseMixtapePageUiOptions = {
  mixtape: ReturnType<typeof useMixtape>
  masterTempoLaneExpanded: Ref<boolean>
  showToast: (message: string) => void
}

export const useMixtapePageUi = ({
  mixtape,
  masterTempoLaneExpanded,
  showToast
}: UseMixtapePageUiOptions) => {
  fitNewMashupOnOpen(mixtape)
  const projectGainBusy = ref(false)
  const mixtapeWindowVolume = ref(readWindowVolume(MIXTAPE_WINDOW_VOLUME_STORAGE_KEY))
  mixtape.setTransportMasterVolume(mixtapeWindowVolume.value)
  const mixtapeWindowTitle = computed(() => formatWindowTitle(mixtape.titleLabel.value))

  watch(
    mixtapeWindowTitle,
    (title) => {
      document.title = title
    },
    { immediate: true }
  )

  const handleMixtapeWindowVolumeChange = (value: number) => {
    const nextVolume = writeWindowVolume(MIXTAPE_WINDOW_VOLUME_STORAGE_KEY, value)
    mixtapeWindowVolume.value = nextVolume
    mixtape.setTransportMasterVolume(nextVolume)
  }

  const { canOutput: canOutputFromTitle } = useMixtapeOutputAvailability({
    hasSamples: () => !!mixtape.sampleClips.clips.value.length,
    tracks: mixtape.tracks,
    mixtapeItemsLoading: mixtape.mixtapeItemsLoading,
    bpmAnalysisActive: mixtape.bpmAnalysisActive,
    transportDecoding: mixtape.transportDecoding,
    transportPreloading: mixtape.transportPreloading,
    outputRunning: mixtape.outputRunning,
    resolveTrackSourceDurationSeconds: mixtape.resolveTrackSourceDurationSeconds
  })

  const titleMenus = computed(() => [
    {
      name: 'mixtape.menuOutput',
      subMenu: [],
      directAction: 'mixtape.menuOutput',
      disabled: !canOutputFromTitle.value || projectGainBusy.value
    },
    {
      name: 'playlist.setAutoOrder',
      subMenu: [],
      directAction: 'playlist.setAutoOrder',
      disabled: !harmonicOrder.canOpen.value
    },
    {
      name: 'mixtape.directory.title',
      subMenu: [],
      directAction: 'mixtape.directory.title'
    },
    {
      name: 'mixtape.menuChapters',
      subMenu: [],
      directAction: 'mixtape.menuChapters'
    },
    {
      name: 'mixtape.cueOverlapTitle',
      subMenu: [],
      directAction: 'mixtape.cueOverlapTitle',
      disabled: !cueOverlap.canOpen.value
    }
  ])

  const handleTitleMenuOpen = (key: string) => {
    if (key === 'playlist.setAutoOrder' || key === 'mixtape.harmonicOrder.edit')
      return directory.openOrder(key === 'mixtape.harmonicOrder.edit')
    if (key === 'mixtape.directory.title') return directory.showDirectory()
    if (key === 'mixtape.menuChapters') {
      mixtape.handleTitleOpenDialog(key)
      return
    }
    if (projectGainBusy.value) return
    if (key === 'mixtape.cueOverlapTitle') {
      directory.closePanels()
      void cueOverlap.open()
      return
    }
    if (key === 'mixtape.menuOutput' && !canOutputFromTitle.value) return
    mixtape.handleTitleOpenDialog(key)
  }

  const stemPlaceholderStateByTrackId = useMixtapeStemPlaceholderState({
    mixtapeMixMode: mixtape.mixtapeMixMode,
    tracks: mixtape.tracks,
    stemRetryingTrackIdMap: mixtape.stemRetryingTrackIdMap,
    stemRuntimeProgressByTrackId: mixtape.stemRuntimeProgressByTrackId,
    t: mixtape.t
  })

  const {
    envelopeHintKey,
    envelopePreviewLineKeys,
    isEnvelopeParamMode,
    isGainParamMode,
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
    showTrackEnvelopeEditor
  } = useMixtapeMixParamUi({
    mixtapeMixMode: mixtape.mixtapeMixMode,
    t: mixtape.t
  })

  const {
    resolveTrackLoopOverlay,
    resolveOverviewTrackLoopBlocks,
    resolveTrackLoopTrackUiState,
    handleTrackLoopGridLineClick,
    handleTrackLoopSelectLoop,
    handleTrackLoopTrackMouseDown,
    handleTrackLoopRepeatStep,
    handleRemoveTrackLoop
  } = useMixtapeTrackLoopEditor({
    t: mixtape.t,
    tracks: mixtape.tracks,
    mixtapePlaylistId: mixtape.mixtapePlaylistId,
    renderZoomLevel: mixtape.renderZoomLevel,
    isLoopParamMode,
    resolveTrackDurationSeconds: mixtape.resolveTrackDurationSeconds,
    resolveTrackSourceDurationSeconds: mixtape.resolveTrackSourceDurationSeconds,
    clearTimelineLayoutCache: mixtape.clearTimelineLayoutCache,
    updateTimelineWidth: mixtape.updateTimelineWidth,
    scheduleTimelineDraw: mixtape.scheduleTimelineDraw,
    scheduleFullPreRender: mixtape.scheduleFullPreRender,
    scheduleWorkerPreRender: mixtape.scheduleWorkerPreRender
  })

  const {
    trackEnvelopePreviewLegend,
    timelineTrackAreaHeight,
    timelineAdaptiveStyle,
    resolveTrackEnvelopePreviewLines,
    resolveTrackStemPreviewRows,
    trackEnvelopePreviewViewportStyle
  } = useMixtapeEnvelopePreview({
    laneIndices: mixtape.laneIndices,
    laneHeight: mixtape.laneHeight,
    showStemPreviewRows: isStemMixMode,
    previewParams: envelopePreviewLineKeys,
    timelineVisualScale: mixtape.timelineVisualScale,
    timelineContentWidth: mixtape.timelineContentWidth,
    timelineScrollLeft: mixtape.timelineScrollLeft,
    tracks: mixtape.tracks,
    resolveTrackDurationSeconds: mixtape.resolveTrackDurationSeconds
  })

  const sampleDisplayLaneById = computed(() =>
    resolveSampleLanePlacements(
      mixtape.sampleClips.clips.value,
      mixtape.laneTracks.value,
      mixtape.resolveTrackDurationSeconds
    )
  )
  const overviewSamplesByLane = computed(() => {
    const groups = mixtape.laneIndices.value.map(
      () =>
        [] as {
          id: string
          style: ReturnType<typeof mixtape.resolveOverviewTrackStyle>
        }[]
    )
    if (!sampleDisplayLaneById.value.size) return groups
    const tracks = new Map(mixtape.tracks.value.map((track) => [track.id, track]))
    const scale = mixtape.resolveSampleTimelineScale()
    for (const clip of mixtape.sampleClips.clips.value) {
      const lane = sampleDisplayLaneById.value.get(clip.id)
      const track = tracks.get(clip.trackId)
      if (lane === undefined || (!track && !clip.externalSource)) continue
      groups[lane].push({
        id: clip.id,
        style: mixtape.resolveOverviewTrackStyle({
          startX: TIMELINE_SIDE_PADDING_PX + Math.round(clip.startSec * scale),
          width: Math.round(
            sampleClipLength(
              clip,
              track ? sampleSourceDuration(track, mixtape.resolveTrackDurationSeconds) : 0
            ) * scale
          )
        })
      })
    }
    return groups
  })
  const sampleSourceId = ref('')
  const sampleClipsBusy = computed(
    () =>
      mixtape.sampleClips.busy.value ||
      mixtape.sampleClips.failed.value ||
      mixtape.outputRunning.value
  )
  const readSample = (id: string) => {
    const clip = mixtape.sampleClips.clips.value.find((clip) => clip.id === id)
    return clip ? { ...clip } : null
  }
  const saveSampleClip = async (
    clip: MixtapeSampleClip | null,
    id = clip?.id ?? '',
    record = true
  ): Promise<boolean> => {
    if (sampleClipsBusy.value) return false
    const before = readSample(id),
      project = mixtape.mixtapePlaylistId.value
    if (JSON.stringify(before) === JSON.stringify(clip)) return true
    if (!(await mixtape.sampleClips.save(clip, id))) {
      showToast(mixtape.t('mixtape.sampleSaveFailed'))
      return false
    }
    if (mixtape.transportPlaying.value || mixtape.transportDecoding.value)
      void mixtape.startTransportFrom(mixtape.playheadSec.value)
    if (record) envelopeEditor.recordSampleChange({ type: 'sample', id, project, clip: before })
    return true
  }

  const {
    handleToggleMasterTempoLane,
    masterTempoEdited,
    masterTempoLaneHeight,
    timelineTrackAreaStyle
  } = useMixtapeMasterTempoLane({
    masterTempoLaneExpanded,
    tracks: mixtape.tracks,
    timelineVisualScale: mixtape.timelineVisualScale,
    timelineTrackAreaHeight,
    mixtapePlaylistId: mixtape.mixtapePlaylistId,
    resolveTrackDurationSeconds: mixtape.resolveTrackDurationSeconds
  })

  useWaveformPreviewPlayer()

  const ascendingOrder = ascendingOrderAsset
  const descendingOrder = descendingOrderAsset
  const autoGainHeaderTranslate = (key: string) => mixtape.t(key)
  const {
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
    handleAutoGainSelectQuietestReferenceClick
  } = useMixtapeAutoGainDialog({
    mixtapeRawItems: mixtape.mixtapeRawItems,
    tracks: mixtape.tracks,
    autoGainReferenceTrackId: mixtape.autoGainReferenceTrackId,
    openAutoGainDialog: mixtape.openAutoGainDialog,
    handleAutoGainDialogCancel: mixtape.handleAutoGainDialogCancel,
    handleAutoGainDialogConfirm: mixtape.handleAutoGainDialogConfirm,
    handleAutoGainSelectLoudestReference: mixtape.handleAutoGainSelectLoudestReference,
    handleAutoGainSelectQuietestReference: mixtape.handleAutoGainSelectQuietestReference
  })

  const resolveStemMuteOverlayRows = (item: TimelineTrackLayout) => {
    if (!isStemParamMode.value) return []
    const rows = resolveTrackStemPreviewRows(item)
    const rowCount = rows.length
    if (!rowCount) return []
    const safeLaneHeight = Math.max(1, Math.round(Number(mixtape.laneHeight.value) || 0))
    return rows.map((row, rowIndex) => {
      const start = Math.floor((safeLaneHeight * rowIndex) / rowCount)
      const end = Math.floor((safeLaneHeight * (rowIndex + 1)) / rowCount)
      const rowHeight = Math.max(1, end - start)
      return {
        key: row.key,
        segments: row.muteSegments,
        isActive: row.key === selectedMixParam.value,
        style: {
          top: `${(start / safeLaneHeight) * 100}%`,
          height: `${(rowHeight / safeLaneHeight) * 100}%`
        } satisfies CSSProperties
      }
    })
  }

  const envelopeEditor = createMixtapeGainEnvelopeEditor({
    tracks: mixtape.tracks,
    renderZoomLevel: mixtape.renderZoomLevel,
    resolveTrackDurationSeconds: mixtape.resolveTrackDurationSeconds,
    resolveTrackSourceDurationSeconds: mixtape.resolveTrackSourceDurationSeconds,
    resolveTrackFirstBeatSeconds: mixtape.resolveTrackFirstBeatSeconds,
    resolveActiveParam: () =>
      isEnvelopeParamMode.value ? (selectedMixParam.value as MixtapeEnvelopeParamId) : null,
    isSegmentSelectionMode: () => isSegmentSelectionActive.value,
    isEditable: () => isEnvelopeParamMode.value && !projectGainBusy.value,
    readSample,
    restoreSample: async (id, project, clip) =>
      project === mixtape.mixtapePlaylistId.value && (await saveSampleClip(clip, id, false)),
    onTrackEffectsChanged: () => {
      if (mixtape.transportPlaying.value || mixtape.transportDecoding.value)
        void mixtape.startTransportFrom(mixtape.playheadSec.value)
    },
    onVocalOnlySaveError: () => showToast(mixtape.t('mixtape.vocalOnlySaveError')),
    onStemHandoffSaveError: (stem) =>
      showToast(
        mixtape.t('mixtape.stemHandoffSaveError', {
          stem: mixtape.t(HANDOFF_LABEL_KEYS[stem])
        })
      ),
    onGestureActiveChange: (active) => {
      const root = mixtape.timelineRootRef.value
      if (root) root.dataset.envelopeEditing = active ? 'true' : 'false'
    }
  })
  const durationOf = (item: TimelineTrackLayout) => mixtape.resolveTrackDurationSeconds(item.track)
  const positionLocks = computed(() =>
    isTrackPositionMode.value ? positionLockMarkers(mixtape.laneTracks.value.flat()) : []
  )
  const savingPositionLock = ref(false)
  const togglePositionLock = async (marker: PositionLockMarker) => {
    if (savingPositionLock.value) return
    const playlistId = mixtape.mixtapePlaylistId.value
    savingPositionLock.value = true
    try {
      const members: { id: string; positionLockIds: string[] }[] =
        await window.electron.ipcRenderer.invoke('mixtape:set-position-lock', {
          playlistId,
          firstId: marker.first.track.id,
          secondId: marker.second.track.id,
          locked: !marker.locked
        })
      if (mixtape.mixtapePlaylistId.value !== playlistId) return
      for (const member of members) {
        const track = mixtape.tracks.value.find((item) => item.id === member.id)
        if (track) track.positionLockIds = member.positionLockIds
      }
    } catch (error) {
      console.error('[mixtape] save position lock failed', error)
      showToast(mixtape.t('mixtape.positionLockError'))
    } finally {
      savingPositionLock.value = false
    }
  }
  const activeStem = computed(() =>
    MIXTAPE_STEM_SEGMENT_PARAMS.find((stem) => stem === selectedMixParam.value)
  )
  const canSelectSample = (item: TimelineTrackLayout) =>
    selectedMixParam.value === 'sample' && durationOf(item) > 0
  const libraryFinder = useLibraryBackings(mixtape, envelopeEditor.pushExternalUndoStep, showToast)
  const sampleSelectionProps = (item: TimelineTrackLayout) => ({
    item,
    duration: durationOf(item),
    enabled: sampleSourceId.value === item.track.id,
    busy: sampleClipsBusy.value || envelopeEditor.savingStemEdit.value,
    resolveBeats: envelopeEditor.trackBeatTimes,
    onSelect: () => {
      sampleSourceId.value = item.track.id
    },
    onLibrary: (start: number, end: number, role: 'vocal' | 'instrumental') => {
      audition.close()
      vocalFinder.close()
      void libraryFinder.open(item, start, end, role)
    },
    onStemRange: (action: StemRangeAction, startSec: number, endSec: number) => {
      void envelopeEditor.setStemRanges(
        mixtape.mixtapePlaylistId.value,
        item.track.id,
        planStemRangeEdit(item.track, { startSec, endSec }, action)
      )
    },
    onExport: (clip: MixtapeSampleClip) =>
      mixtape.openSampleOutputDialog(
        clip.id,
        `${mixtape.resolveTrackTitle(item.track)} · ${clip.sourceStartSec}–${clip.sourceEndSec}s`,
        clip
      ),
    onCreate: (clip: MixtapeSampleClip) => {
      const lanes = resolveSampleLanePlacements(
        [...mixtape.sampleClips.clips.value, clip],
        mixtape.laneTracks.value,
        mixtape.resolveTrackDurationSeconds
      )
      const laneIndex = lanes.get(clip.id)
      if (laneIndex !== undefined) void saveSampleClip({ ...clip, laneIndex })
    }
  })
  const sourceStarts = computed(() => sampleSourceStarts(mixtape.laneTracks.value.flat()))
  const sampleClipProps = computed(() => ({
    sourceStarts: sourceStarts.value,
    clips: mixtape.sampleClips.clips.value,
    laneHeight: mixtape.laneHeight.value,
    laneCount: mixtape.laneIndices.value.length,
    displayLanes: sampleDisplayLaneById.value,
    tracks: mixtape.tracks.value,
    pxPerSec: mixtape.resolveSampleTimelineScale(),
    busy: sampleClipsBusy.value,
    durationOf: mixtape.resolveTrackDurationSeconds,
    snapSec: snapToMixtapeMasterBeat,
    loadWaveform: mixtape.loadSampleWaveform,
    onUpdate: (clip: MixtapeSampleClip) => void saveSampleClip(clip),
    onExport: (clip: MixtapeSampleClip, name: string) =>
      mixtape.openSampleOutputDialog(clip.id, name, clip, false),
    onRemove: (id: string) => void saveSampleClip(null, id)
  }))

  const timelineHandoffs = computed(() => {
    if (projectGainBusy.value) return []
    if (isBlendParam(selectedMixParam.value) && !isSegmentSelectionActive.value)
      return findCurveHandoffs(selectedMixParam.value, mixtape.laneTracks.value.flat(), durationOf)
    return activeStem.value
      ? findStemHandoffs(activeStem.value, mixtape.laneTracks.value.flat(), durationOf)
      : []
  })
  const { menuLocation, menuOverlap, overlapPreview, setMenuLocation } =
    useMixtapeTrackMenuLocation(mixtape, durationOf)
  const levelCheck = useTransitionLevelCheck(mixtape)
  const trackPitch = useMixtapeTrackPitch(
    mixtape,
    () => menuLocation.value?.trackId,
    envelopeEditor,
    showToast
  )
  const harmonicOrder = useHarmonicTimelineOrder(
    mixtape,
    envelopeEditor,
    projectGainBusy,
    showToast
  )
  const audition = useTransitionAudition(mixtape, showToast, envelopeEditor.trackBeatTimes)
  const reviews = useTransitionReviews(mixtape, envelopeEditor.pushExternalUndoStep, showToast)
  const directory = useMixtapeTransitionDirectory(mixtape, audition, harmonicOrder, reviews)
  const dropAlignment = useDropAlignment(
    mixtape,
    audition,
    envelopeEditor.pushExternalUndoStep,
    showToast
  )
  const rhythm = useTransitionRhythm(mixtape, audition, envelopeEditor, projectGainBusy, showToast)
  const transitionResize = useTransitionResize(
    mixtape,
    audition,
    envelopeEditor,
    projectGainBusy,
    showToast
  )
  const transitionMove = useTransitionMove(
    mixtape,
    audition,
    envelopeEditor,
    projectGainBusy,
    showToast
  )
  const vocalFinder = useVocalPlacements(mixtape, envelopeEditor.trackBeatTimes, saveSampleClip)
  const vocalMenuAction = computed(() =>
    isStemMixMode.value && menuOverlap.value?.items.length === 2 ? tryVocals : undefined
  )
  function tryVocals() {
    const pair = menuOverlap.value
    const location = menuLocation.value
    mixtape.closeTrackContextMenu()
    if (!pair || !location || pair.items.length !== 2 || !isStemMixMode.value) return
    audition.close()
    libraryFinder.close()
    void vocalFinder.open(pair, location.time)
  }
  watch(
    audition.session,
    (value) => {
      if (value && vocalFinder.names.value) vocalFinder.close()
    },
    { flush: 'sync' }
  )
  const mashupEntry = createTrackMashupEntry(
    mixtape,
    libraryFinder,
    audition,
    vocalFinder.close,
    envelopeEditor.trackBeatTimes,
    showToast
  )
  const timelineCommands = createTimelineEditCommands(
    mixtape,
    audition,
    saveSampleClip,
    () => sampleClipsBusy.value,
    () => mashupEntry.openTrack()
  )
  function auditionTransition() {
    const overlap = menuOverlap.value
    const location = menuLocation.value
    mixtape.closeTrackContextMenu()
    libraryFinder.close()
    if (overlap && location) audition.open(overlap, location.time)
  }
  const { menuFades, menuFadesDisabled, runMenuFade } = useTransitionFadeMenu({
    mix: mixtape,
    editor: envelopeEditor,
    location: { menuLocation, menuOverlap },
    resolveTarget: audition.resolveTarget,
    stem: isStemMixMode,
    busy: projectGainBusy,
    selectParam: (param) => (selectedMixParam.value = param),
    applyFade: (fade, pair) => {
      if (fade === 'crossfade' || isBlendParam(fade)) applyTrackPreset(fade, pair)
      else applyLaneStyle(fade, 'crossfade', pair)
    }
  })
  function applyAuditionLane(lane: HandoffLane, style: HandoffStyle) {
    const pair = audition.session.value?.pair
    if (pair && audition.ready.value && !projectGainBusy.value) applyLaneStyle(lane, style, pair)
  }
  function applyLaneStyle(lane: HandoffLane, style: HandoffStyle, pair: TransitionPair) {
    selectedMixParam.value = lane
    const layout = mixtape.laneTracks.value.flat()
    const outgoing = layout.find((item) => item.track.id === pair.outgoing)
    if (!outgoing) return
    const clock = transitionBeatClock(
      outgoing,
      pair.pivot,
      mixtape.resolveTrackSourceDurationSeconds
    )
    const fadeStart = Math.max(pair.start, clock(-4))
    const fadeEnd = Math.min(pair.end, clock(4))
    void envelopeEditor.applyLaneStyle(lane, style, { ...pair, fadeStart, fadeEnd }, layout)
  }
  async function glideAudition() {
    const pair = audition.session.value?.pair
    if (!pair || !audition.ready.value || projectGainBusy.value) return
    projectGainBusy.value = true
    try {
      await applyAuditionTempoGlide(mixtape, pair, envelopeEditor.pushExternalUndoStep)
    } catch {
      showToast(mixtape.t('mixtape.tempoGlideFailed'))
    } finally {
      projectGainBusy.value = false
    }
  }
  function applyAuditionPreset(preset: TransitionPreset) {
    void nextTick(() => mixtape.timelineRootRef.value?.focus({ preventScroll: true }))
    const pair = audition.session.value?.pair
    if (!pair || !audition.ready.value || projectGainBusy.value) return
    const layout = mixtape.laneTracks.value.flat()
    if (preset === 'vocal' || preset === 'bass' || preset === 'drums' || preset === 'inst') {
      const outgoing = layout.find((item) => item.track.id === pair.outgoing)
      const incoming = layout.find((item) => item.track.id === pair.incoming)
      if (!isStemMixMode.value || !outgoing || !incoming) return
      selectedMixParam.value = preset
      void envelopeEditor.createStemHandoff(
        preset,
        {
          ...pair,
          outgoing,
          incoming,
          beat: pair.pivot
        },
        true
      )
    } else {
      applyTrackPreset(preset, pair)
    }
  }
  function applyTrackPreset(
    preset: Parameters<typeof envelopeEditor.applyTransitionPreset>[0],
    pair: TransitionPair
  ) {
    if (isBlendParam(preset) && isStemMixMode.value) return
    selectedMixParam.value = isBlendParam(preset) ? preset : 'volume'
    void envelopeEditor.applyTransitionPreset(preset, pair, mixtape.laneTracks.value.flat())
  }
  const vocalOnlyAction = computed(() => {
    if (!overlapPreview.value || !isStemMixMode.value || projectGainBusy.value) return null
    const { item, range } = overlapPreview.value
    const { startSec, endSec } = range
    if (endSec <= startSec) return null
    const ranges = item.track.vocalOnlyRanges ?? []
    const active = ranges.some((r) => r.startSec <= startSec && r.endSec >= endSec)
    return {
      label: mixtape.t(active ? 'mixtape.restoreStemsHere' : 'mixtape.keepVocalsHere'),
      run: () =>
        envelopeEditor.setStemRanges(
          mixtape.mixtapePlaylistId.value,
          item.track.id,
          planStemRangeEdit(item.track, range, 'vocalOnlyRanges')
        )
    }
  })
  const toggleVocalOnly = () => {
    const action = vocalOnlyAction.value
    mixtape.closeTrackContextMenu()
    if (action) void action.run()
  }
  const checkTransition = () => {
    const overlap = menuOverlap.value
    mixtape.closeTrackContextMenu()
    if (overlap) void levelCheck.check(overlap)
  }
  const stemSwapTarget = computed(() => {
    const location = menuLocation.value
    if (!location || !isStemMixMode.value || projectGainBusy.value) return null
    return resolveStemSwapTarget(
      mixtape.laneTracks.value.flat(),
      location.trackId,
      location.time,
      durationOf,
      envelopeEditor.trackBeatTimes
    )
  })
  const swapStems = computed(() =>
    stemSwapTarget.value
      ? activeStem.value
        ? [activeStem.value]
        : MIXTAPE_STEM_SEGMENT_PARAMS
      : []
  )
  const openTrackMenu = (item: TimelineTrackLayout, event: MouseEvent) => {
    setMenuLocation(item, event)
    mixtape.handleTrackContextMenu(
      item,
      event,
      swapStems.value.length +
        4 +
        Number(!!vocalMenuAction.value) +
        3 * Number(!!menuOverlap.value) +
        Number(!!vocalOnlyAction.value) +
        menuFades.value.length
    )
  }
  const jumpFromTrackMenu = (direction: 'previous' | 'next') => {
    mixtape.closeTrackContextMenu()
    mixtape.transitionNavigation.jump(direction)
  }
  const applyStemSwap = (stem: MixtapeWaveformStemId) => {
    const target = stemSwapTarget.value
    mixtape.closeTrackContextMenu()
    if (!target) return
    selectedMixParam.value = stem
    void envelopeEditor.createStemHandoff(stem, target)
  }
  const {
    resolveVolumeSegmentMasks,
    canUndoMixParam,
    canRedoMixParam,
    pushExternalUndoStep,
    flushPendingMixEnvelopePersist,
    undoLastMixParamChange,
    redoLastMixParamChange,
    cleanupGainEnvelopeEditor,
    handleEnvelopeKeydown
  } = envelopeEditor
  const envelopeLaneExpanded = mixtape.envelopeLaneExpanded

  const cueOverlap = useMixtapeCueOverlap({
    tracks: mixtape.tracks,
    playlistId: mixtape.mixtapePlaylistId,
    isBlocked: () =>
      projectGainBusy.value ||
      mixtape.mixtapeItemsLoading.value ||
      mixtape.bpmAnalysisActive.value ||
      mixtape.transportPlaying.value ||
      mixtape.transportDecoding.value ||
      mixtape.transportPreloading.value ||
      mixtape.outputRunning.value ||
      mixtape.autoGainBusy.value,
    resolveSourceDuration: mixtape.resolveTrackSourceDurationSeconds,
    pushUndo: pushExternalUndoStep,
    refresh: () => {
      mixtape.clearTimelineLayoutCache()
      mixtape.updateTimelineWidth(false)
      mixtape.scheduleTimelineDraw()
      mixtape.scheduleFullPreRender()
      mixtape.scheduleWorkerPreRender()
    }
  })

  const projectGain = useMixtapeProjectGain({
    busy: projectGainBusy,
    tracks: mixtape.tracks,
    playlistId: mixtape.mixtapePlaylistId,
    resolveDuration: mixtape.resolveTrackDurationSeconds,
    isBlocked: () =>
      !mixtape.mixtapePlaylistId.value ||
      mixtape.mixtapeItemsLoading.value ||
      mixtape.bpmAnalysisActive.value ||
      mixtape.outputRunning.value ||
      mixtape.autoGainBusy.value ||
      mixtape.mixtapeDropBusy.value ||
      mixtape.beatAlignDialogVisible.value ||
      cueOverlap.busy.value,
    flushPending: flushPendingMixEnvelopePersist,
    pushUndo: pushExternalUndoStep,
    refresh: mixtape.scheduleTimelineDraw,
    onAdjusted: (deltaDb, count) => {
      showToast(
        mixtape.t(deltaDb < 0 ? 'mixtape.projectGainDecreased' : 'mixtape.projectGainIncreased', {
          count
        })
      )
    },
    onUndone: (count) => showToast(mixtape.t('mixtape.projectGainUndone', { count })),
    showError: async () => {
      await confirmDialog({
        title: mixtape.t('common.error'),
        content: [mixtape.t('mixtape.projectGainFailed')],
        confirmShow: false
      })
    }
  })

  const trackDragUndoMouseDown = useMixtapeTrackDragUndo({
    tracks: mixtape.tracks,
    handleTrackDragStart: mixtape.handleTrackDragStart,
    pushExternalUndoStep
  })

  const handleLaneTrackMouseDown = (item: TimelineTrackLayout, event: MouseEvent) => {
    if (projectGainBusy.value) return
    if (isLoopParamMode.value) {
      handleTrackLoopTrackMouseDown(item, event)
      return
    }
    if (!isTrackPositionMode.value) return
    trackDragUndoMouseDown(item, event)
  }

  const handleLaneTrackMouseDownCapture = (item: TimelineTrackLayout, event: MouseEvent) => {
    if (projectGainBusy.value) return
    if (!isLoopParamMode.value) return
    handleTrackLoopTrackMouseDown(item, event)
  }

  const handleUndoMixParam = () => {
    if (!cueOverlap.busy.value && !projectGainBusy.value) undoLastMixParamChange()
  }
  const handleRedoMixParam = () => {
    if (!cueOverlap.busy.value && !projectGainBusy.value) redoLastMixParamChange()
  }
  const { handleZoomIn, handleZoomOut, isLightTheme } = useMixtapeShellUi({
    renderZoomLevel: mixtape.renderZoomLevel,
    setZoomValue: mixtape.setZoomValue,
    applyRenderZoomImmediate: mixtape.applyRenderZoomImmediate,
    canUndoMixParam,
    handleUndoMixParam,
    canRedoMixParam,
    handleRedoMixParam,
    handleEnvelopeKeydown,
    beatAlignDialogVisible: mixtape.beatAlignDialogVisible,
    outputDialogVisible: mixtape.outputDialogVisible,
    chapterDialogVisible: mixtape.chapterDialogVisible,
    autoGainDialogVisible: mixtape.autoGainDialogVisible,
    cleanupGainEnvelopeEditor
  })

  const resolveEnvelopePointBoundaryClass = (point: unknown) => {
    const candidate = point as { x?: number }
    const x = Number(candidate.x)
    if (!Number.isFinite(x)) return ''
    if (x <= 0.001) return 'is-boundary-start'
    if (x >= 99.999) return 'is-boundary-end'
    return ''
  }

  const handleGlobalBpmTrackTargetsSync = (nextTracks: MixtapeTrack[]) => {
    mixtape.tracks.value = nextTracks
  }

  const shouldTraceOverviewPreview = false
  let overviewPreviewTraceToken = 0
  let lastOverviewPreviewTraceSignature = ''

  const stringifyOverviewTraceStyle = (style: CSSProperties) => ({
    left: String(style.left || ''),
    width: String(style.width || '')
  })

  const overviewPreviewTraceSignature = computed(() => {
    const laneSignatures = mixtape.laneIndices.value
      .map((laneIndex) => {
        const items = mixtape.laneTracks.value[laneIndex] || []
        return `${laneIndex}:${items
          .map((item) => {
            const overviewStyle = stringifyOverviewTraceStyle(
              mixtape.resolveOverviewTrackStyle(item)
            )
            return [
              item.track.id,
              Number(item.startSec).toFixed(3),
              Math.round(item.startX),
              Math.round(item.width),
              overviewStyle.left,
              overviewStyle.width
            ].join('@')
          })
          .join(',')}`
      })
      .join('|')
    return [
      mixtape.tracks.value.length,
      Math.round(Number(mixtape.timelineContentWidth.value) || 0),
      Math.round(Number(mixtape.timelineViewportWidth.value) || 0),
      laneSignatures
    ].join('||')
  })

  const emitOverviewPreviewTrace = async (reason: string) => {
    if (!shouldTraceOverviewPreview) return
    const signature = `${reason}::${overviewPreviewTraceSignature.value}`
    if (!signature || signature === lastOverviewPreviewTraceSignature) return
    lastOverviewPreviewTraceSignature = signature
    const token = ++overviewPreviewTraceToken
    await nextTick()
    requestAnimationFrame(() => {
      if (token !== overviewPreviewTraceToken) return
      const laneItems = mixtape.laneIndices.value.map((laneIndex) => {
        const items = mixtape.laneTracks.value[laneIndex] || []
        return {
          laneIndex,
          count: items.length,
          items: items.map((item) => {
            const overviewStyle = stringifyOverviewTraceStyle(
              mixtape.resolveOverviewTrackStyle(item)
            )
            const previewStyle = stringifyOverviewTraceStyle(mixtape.resolveTrackBlockStyle(item))
            const previewLines = resolveTrackEnvelopePreviewLines(item)
            const overviewLoopBlocks = resolveOverviewTrackLoopBlocks(item)
            return {
              trackId: item.track.id,
              title: mixtape.resolveTrackTitle(item.track),
              startSec: Number(item.startSec.toFixed(4)),
              startX: Math.round(item.startX),
              widthPx: Math.round(item.width),
              previewLineCount: previewLines.length,
              previewLineKeys: previewLines.map((line) => line.key),
              overviewLoopBlockCount: overviewLoopBlocks.length,
              overviewStyle,
              previewStyle
            }
          })
        }
      })
      const overviewLaneEls = Array.from(
        mixtape.overviewRef.value?.querySelectorAll('.overview-lane') || []
      ) as HTMLElement[]
      const previewLaneEls = Array.from(
        mixtape.envelopePreviewRef.value?.querySelectorAll('.timeline-envelope-preview__lane') || []
      ) as HTMLElement[]
      const overviewTrackEls = Array.from(
        mixtape.overviewRef.value?.querySelectorAll('.overview-track') || []
      ) as HTMLElement[]
      const previewTrackEls = Array.from(
        mixtape.envelopePreviewRef.value?.querySelectorAll('.timeline-envelope-preview__track') ||
          []
      ) as HTMLElement[]
      void reason
      void laneItems
      void overviewLaneEls
      void previewLaneEls
      void overviewTrackEls
      void previewTrackEls
    })
  }

  watch(
    overviewPreviewTraceSignature,
    () => {
      void emitOverviewPreviewTrace('layout-change')
    },
    { immediate: true }
  )

  return {
    trackPitch,
    reviews,
    harmonicOrder,
    positionLocks,
    savingPositionLock,
    togglePositionLock,
    timelineHandoffs,
    vocalOnlyAction,
    toggleVocalOnly,
    ...directory,
    timelineCommands,
    audition,
    auditionTools: computed(() => ({
      mix: mixtape,
      reviews,
      returnToOrder: () => directory.openOrder(true),
      nextReview: directory.nextReview,
      playNextReview: directory.playNextReview,
      editor: envelopeEditor,
      dropAlignment,
      transitionResize,
      rhythm,
      libraryFinder,
      vocalFinder,
      audition,
      stem: isStemMixMode.value,
      disabled: projectGainBusy.value,
      findTransitionBacking: mashupEntry.findTransitionBacking,
      findTrackMashup: () => mashupEntry.openTrack(menuLocation.value),
      applyAuditionLane,
      glideAudition,
      applyAuditionPreset
    })),
    vocalMenuAction,
    transitionMove,
    auditionTransition,
    menuFades,
    menuFadesDisabled,
    runMenuFade,
    overlapPreview,
    levelCheck,
    checkTransition,
    swapStems,
    openTrackMenu,
    jumpFromTrackMenu,
    applyStemSwap,
    envelopeEditor,
    envelopeLaneExpanded,
    overviewSamplesByLane,
    canSelectSample,
    sampleSelectionProps,
    sampleClipProps,
    projectGainBusy,
    canDecreaseProjectGain: projectGain.canDecrease,
    canIncreaseProjectGain: projectGain.canIncrease,
    projectGainUnavailableReason: projectGain.unavailableReason,
    adjustProjectGain: projectGain.adjust,
    mixtapeWindowVolume,
    mixtapeWindowTitle,
    handleMixtapeWindowVolumeChange,
    titleMenus,
    canAlignCues: cueOverlap.canOpen,
    handleTitleMenuOpen,
    stemPlaceholderStateByTrackId,
    envelopeHintKey,
    isEnvelopeParamMode,
    isGainParamMode,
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
    handleUndoMixParam,
    pushExternalUndoStep,
    handleLaneTrackMouseDown,
    handleLaneTrackMouseDownCapture,
    handleZoomIn,
    handleZoomOut,
    isLightTheme,
    resolveEnvelopePointBoundaryClass,
    handleGlobalBpmTrackTargetsSync
  }
}
