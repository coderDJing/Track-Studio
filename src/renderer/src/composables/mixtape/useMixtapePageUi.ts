import type { AbletonExportProjectInput } from '@shared/mixtapeAbletonExport'
import type { RekordboxSetExportInput } from '@shared/mixtapeRekordboxSetExport'
import { readMixtapeGlobalTempoSnapshot } from './mixtapeGlobalTempoState'
import { listTransitionRanges } from './transitionDirectory'
import { useStudioTrackSplits } from './useStudioTrackSplits'
import { useStudioSourceGrids } from './useStudioSourceGrids'
import { selectionGrid } from './studioRangeSelection'
import { useStudioTrackEdits } from './useStudioTrackEdits'
import { useMixtapeTrackPitch } from './useMixtapeTrackPitch'
import { useMixtapeStudioSourceMenu } from './useMixtapeStudioSourceMenu'
import { planStemRangeEdit, type StemRangeAction } from '@shared/mixtapeVocalOnly'
import { useTransitionReviews } from './useTransitionReviews'
import { useMixtapeTransitionDirectory } from './useMixtapeTransitionDirectory'
import { fitArrangementOnOpen } from './timelineRangeZoom'
import { createTimelineEditCommands } from './timelineEditCommands'
import { useTransitionResize } from './useTransitionResize'
import { useTransitionMove } from './useTransitionMove'
import { useTransitionAudition } from './useTransitionAudition'
import type { TransitionPair } from './transitionPresets'
import { TIMELINE_SIDE_PADDING_PX } from './constants'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { resolveSampleLanePlacements } from './mixtapeSamplePlacement'
import { sampleClipLength, sampleSourceDuration } from './timelineSampleClips'
import { sampleSourceStarts, linkIncomingSample } from './mixtapeSampleLinks'
import { snapToMixtapeMasterBeat } from './timelineBeatNavigation'
import { computed, provide, ref, shallowRef, watch, type InjectionKey, type Ref } from 'vue'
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

export const studioExportDurationKey: InjectionKey<Readonly<Ref<number>>> =
  Symbol('studioExportDuration')

export const useMixtapePageUi = ({
  mixtape,
  masterTempoLaneExpanded,
  showToast
}: UseMixtapePageUiOptions) => {
  provide(studioExportDurationKey, mixtape.timelineDurationSec)
  fitArrangementOnOpen(mixtape, true)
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
      name: 'mixtape.studio.exportAbleton',
      subMenu: [],
      directAction: 'mixtape.studio.exportAbleton',
      disabled: !canOutputFromTitle.value || projectGainBusy.value
    },
    {
      name: 'mixtape.studio.exportRekordboxSet',
      subMenu: [],
      directAction: 'mixtape.studio.exportRekordboxSet',
      disabled: !canOutputFromTitle.value || projectGainBusy.value
    },
    {
      name: 'mixtape.menuChapters',
      subMenu: [],
      directAction: 'mixtape.menuChapters'
    },
    {
      name: 'mixtape.studio.autoMixTitle',
      subMenu: [],
      directAction: 'mixtape.studio.autoMixTitle',
      disabled: !cueOverlap.canOpen.value
    },
    {
      name: 'mixtape.cueOverlapTitle',
      subMenu: [],
      directAction: 'mixtape.cueOverlapTitle',
      disabled: !cueOverlap.canOpen.value
    }
  ])

  const exportAbletonProject = async () => {
    if (!canOutputFromTitle.value || projectGainBusy.value) return
    const layout = mixtape.laneTracks.value.flat()
    const transitions = listTransitionRanges(layout, mixtape.resolveTrackDurationSeconds)
    const fadeInByTrack = new Map<string, number>()
    const fadeOutByTrack = new Map<string, number>()
    for (const row of transitions) {
      if (row.items.length !== 2) continue
      const span = Math.max(0, row.end - row.start)
      fadeOutByTrack.set(row.items[0].track.id, span)
      fadeInByTrack.set(row.items[1].track.id, span)
    }
    const tempo = readMixtapeGlobalTempoSnapshot()
    const masterBpm =
      tempo.bpmEnvelope[0]?.bpm ??
      Number(layout[0]?.track.originalBpm ?? layout[0]?.track.bpm ?? 124)
    const payload: AbletonExportProjectInput = {
      projectName: mixtape.displayName.value || 'Mixtape',
      masterBpm: Number.isFinite(masterBpm) && masterBpm > 0 ? masterBpm : 124,
      tracks: layout.map((item) => ({
        id: item.track.id,
        title: mixtape.resolveTrackTitle(item.track),
        filePath: item.track.filePath,
        laneIndex: item.laneIndex,
        startSec: item.startSec,
        durationSec: mixtape.resolveTrackDurationSeconds(item.track),
        sourceStartSec: item.track.studioSourceWindow?.startSec ?? 0,
        sourceDurationSec: mixtape.resolveTrackSourceDurationSeconds(item.track),
        bpm: Number(item.track.originalBpm ?? item.track.bpm) || 124,
        pitchSemitones: item.track.pitchSemitones ?? 0,
        fadeInSec: fadeInByTrack.get(item.track.id) ?? 0,
        fadeOutSec: fadeOutByTrack.get(item.track.id) ?? 0
      })),
      sampleClips: mixtape.sampleClips.clips.value.flatMap((clip) => {
        const sourceTrack = mixtape.tracks.value.find((t) => t.id === clip.trackId)
        const filePath = clip.externalSource?.filePath ?? sourceTrack?.filePath ?? ''
        const durationSec = Math.max(0, clip.sourceEndSec - clip.sourceStartSec)
        if (!filePath || !(durationSec > 0)) return []
        return [
          {
            id: clip.id,
            title: clip.externalSource?.label ?? sourceTrack?.title ?? 'Sample',
            filePath,
            laneIndex: clip.laneIndex ?? 0,
            startSec: clip.startSec,
            durationSec,
            sourceStartSec: clip.sourceStartSec,
            gainDb: clip.gainDb,
            fadeInSec: clip.fadeInSec ?? 0,
            fadeOutSec: clip.fadeOutSec ?? 0
          }
        ]
      })
    }
    await window.electron.ipcRenderer.invoke('mixtape:export-ableton-als', payload)
  }

  const exportRekordboxSetXml = async () => {
    if (!canOutputFromTitle.value || projectGainBusy.value) return
    const layout = mixtape.laneTracks.value
      .flat()
      .slice()
      .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)
    const transitions = listTransitionRanges(layout, mixtape.resolveTrackDurationSeconds)
    const mixInByTrack = new Map<string, number>()
    const mixOutByTrack = new Map<string, { start: number; end: number }>()
    for (const row of transitions) {
      if (row.items.length !== 2) continue
      const [outItem, inItem] = row.items
      const outOffset = outItem.track.studioSourceWindow?.startSec ?? 0
      const inOffset = inItem.track.studioSourceWindow?.startSec ?? 0
      mixOutByTrack.set(outItem.track.id, {
        start: Math.max(0, outOffset + (row.start - outItem.startSec)),
        end: Math.max(0, outOffset + (row.end - outItem.startSec))
      })
      mixInByTrack.set(inItem.track.id, Math.max(0, inOffset + (row.start - inItem.startSec)))
    }
    const payload: RekordboxSetExportInput = {
      playlistName: mixtape.displayName.value || 'Mixtape',
      tracks: layout.map((item) => {
        const outCue = mixOutByTrack.get(item.track.id)
        return {
          id: item.track.id,
          title: mixtape.resolveTrackTitle(item.track),
          artist: item.track.artist,
          filePath: item.track.filePath,
          durationSec: mixtape.resolveTrackSourceDurationSeconds(item.track),
          bpm: Number(item.track.originalBpm ?? item.track.bpm) || 120,
          firstBeatSec:
            Number.isFinite(item.track.firstBeatMs) && Number(item.track.firstBeatMs) > 0
              ? Number(item.track.firstBeatMs) / 1000
              : 0,
          key: mixtape.formatArrangementKey(item.track) || item.track.key || '',
          mixInSec: mixInByTrack.get(item.track.id),
          mixOutSec: outCue?.start,
          mixOutEndSec: outCue?.end
        }
      })
    }
    await window.electron.ipcRenderer.invoke('mixtape:export-rekordbox-set-xml', payload)
  }

  const handleTitleMenuOpen = (key: string) => {
    if (key === 'mixtape.menuChapters') {
      mixtape.handleTitleOpenDialog(key)
      return
    }
    if (projectGainBusy.value) return
    if (key === 'mixtape.studio.exportAbleton') {
      void exportAbletonProject()
      return
    }
    if (key === 'mixtape.studio.exportRekordboxSet') {
      void exportRekordboxSetXml()
      return
    }
    if (key === 'mixtape.cueOverlapTitle' || key === 'mixtape.studio.autoMixTitle') {
      void cueOverlap.open(key === 'mixtape.studio.autoMixTitle')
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
    mixtapeMixMode: mixtape.mixtapeMixMode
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
      mixtape.resolveTrackDurationSeconds,
      true
    )
  )
  const overviewSamplesByLane = computed(() => {
    const groups = Array.from(
      {
        length: Math.max(2, ...Array.from(sampleDisplayLaneById.value.values(), (lane) => lane + 1))
      },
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
              track ? sampleSourceDuration(track, mixtape.resolveTrackDurationSeconds, clip) : 0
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
    record = true,
    streamingInsert = false
  ): Promise<boolean> => {
    if (sampleClipsBusy.value) return false
    const before = readSample(id),
      project = mixtape.mixtapePlaylistId.value
    if (JSON.stringify(before) === JSON.stringify(clip)) return true
    if (!(await mixtape.sampleClips.save(clip, id))) {
      showToast(mixtape.t('mixtape.sampleSaveFailed'))
      return false
    }
    if (!streamingInsert && (mixtape.transportPlaying.value || mixtape.transportDecoding.value))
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
  const trackEdits = useStudioTrackEdits(
    mixtape,
    envelopeEditor,
    savingPositionLock,
    () =>
      projectGainBusy.value ||
      sampleClipsBusy.value ||
      mixtape.outputRunning.value ||
      envelopeEditor.savingStemEdit.value,
    () => {
      audition.close()
      mixtape.handleTransportStop()
    },
    showToast
  )
  const togglePositionLock = (marker: Pick<PositionLockMarker, 'first' | 'second' | 'locked'>) =>
    trackEdits.locks([[marker.first.track.id, marker.second.track.id]], !marker.locked)
  const activeStem = computed(() =>
    MIXTAPE_STEM_SEGMENT_PARAMS.find((stem) => stem === selectedMixParam.value)
  )
  const quickRange = ref(false)
  watch(
    [selectedMixParam, mixtape.mixtapePlaylistId],
    () => {
      quickRange.value = false
    },
    { flush: 'sync' }
  )
  function selectSource(id: string) {
    sampleSourceId.value = id
    mixtape.arrangementSelection.value = new Set([id])
  }
  const trackSplits = useStudioTrackSplits(
    mixtape,
    savingPositionLock,
    () => projectGainBusy.value || sampleClipsBusy.value || envelopeEditor.savingStemEdit.value,
    envelopeEditor.pushExternalUndoStep,
    (id) => {
      if (selectedMixParam.value !== 'sample') {
        const fromPosition = isTrackPositionMode.value
        selectedMixParam.value = 'sample'
        quickRange.value = fromPosition
      }
      selectSource(id)
    },
    showToast
  )
  const canSelectSample = (item: TimelineTrackLayout) =>
    selectedMixParam.value === 'sample' && durationOf(item) > 0
  const sampleSelectionProps = (
    item: TimelineTrackLayout,
    region?: ReturnType<typeof import('./useStudioLoopRegion').useStudioLoopRegion>
  ) => ({
    region,
    playlistId: mixtape.mixtapePlaylistId.value,
    item,
    duration: durationOf(item),
    enabled: sampleSourceId.value === item.track.id,
    busy:
      sampleClipsBusy.value ||
      savingPositionLock.value ||
      projectGainBusy.value ||
      envelopeEditor.savingStemEdit.value,
    resolveBeats: (row: TimelineTrackLayout, duration: number) =>
      selectionGrid(
        row,
        duration,
        mixtape.renderZoomLevel.value,
        mixtape.resolveTrackSourceDurationSeconds(row.track),
        envelopeEditor.trackBeatTimes
      ),
    onSelect: () => selectSource(item.track.id),
    onMuteAudio: (start: number, end: number) =>
      envelopeEditor.toggleVolumeMuteRange(item.track.id, start, end),
    quick: quickRange.value,
    onExit: () => {
      if (!quickRange.value) return
      selectedMixParam.value = 'position'
      mixtape.timelineRootRef.value?.focus({ preventScroll: true })
    },
    splits: trackSplits,
    onDuplicate: (start: number, end: number) => trackEdits.duplicate(item, start, end),
    onSplice: (start: number, end: number) => trackEdits.splice(item, start, end),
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
        mixtape.resolveTrackDurationSeconds,
        true
      )
      const laneIndex = lanes.get(clip.id)
      if (laneIndex !== undefined)
        void saveSampleClip(
          linkIncomingSample(
            { ...clip, laneIndex },
            mixtape.laneTracks.value.flat(),
            mixtape.resolveTrackDurationSeconds
          )
        )
    }
  })
  const sourceStarts = computed(() => sampleSourceStarts(mixtape.laneTracks.value.flat()))
  const sampleClipProps = computed(() => ({
    notify: showToast,
    mix: mixtape,
    closeAudition: () => audition.close(),
    sourceStarts: sourceStarts.value,
    clips: mixtape.sampleClips.clips.value,
    visibleRows: mixtape.display.sampleRows.value,
    formatKey: mixtape.formatArrangementKey,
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
  const {
    menuLocation,
    menuOverlap,
    overlapPreview,
    openTrackMenu: showTrackMenu
  } = useMixtapeTrackMenuLocation(mixtape, durationOf)
  const sourceMenu = useMixtapeStudioSourceMenu(
    mixtape,
    () => menuLocation.value?.trackId,
    showToast,
    envelopeEditor.flushPendingMixEnvelopePersist
  )
  const levelCheck = useTransitionLevelCheck(mixtape)
  const trackPitchTarget = shallowRef<{
    id: string
    anchor: HTMLElement
    source: 'cover' | 'timeline' | 'dock'
  }>()
  const trackPitch = useMixtapeTrackPitch(
    mixtape,
    () => trackPitchTarget.value?.id,
    envelopeEditor,
    showToast
  )
  function closeTrackPitch() {
    trackPitchTarget.value = undefined
  }
  function toggleTrackPitch(
    id: string,
    event: MouseEvent,
    source: 'cover' | 'timeline' | 'dock' = 'dock'
  ) {
    if (!(event.currentTarget instanceof HTMLElement) || mixtape.outputRunning.value) return
    if (trackPitchTarget.value?.anchor === event.currentTarget) {
      closeTrackPitch()
      return
    }
    mixtape.closeTrackContextMenu()
    const anchor = event.currentTarget
    trackPitchTarget.value = { id, anchor, source }
  }
  watch(mixtape.mixtapePlaylistId, closeTrackPitch)
  watch(trackPitch.track, (track) => {
    if (!track) closeTrackPitch()
  })
  const audition = useTransitionAudition(mixtape, showToast, envelopeEditor.trackBeatTimes)
  const sourceGrids = useStudioSourceGrids(
    mixtape,
    projectGainBusy,
    () => audition.close(),
    envelopeEditor.pushExternalUndoStep,
    showToast
  )
  function inlineBeatGridProps(item: TimelineTrackLayout) {
    const raw = mixtape.mixtapeRawItems.value.find((r) => r.id === item.track.id)
    return {
      item,
      sourceDurationSec: mixtape.resolveTrackSourceDurationSeconds(item.track),
      renderZoom: mixtape.renderZoomLevel.value,
      scrollLeft: mixtape.timelineScrollLeft.value,
      viewportWidth: mixtape.timelineViewportWidth.value,
      enabled:
        isTrackPositionMode.value &&
        mixtape.display.showGrid.value &&
        !!raw?.studioGridPinned &&
        !item.track.fileMissing &&
        !isSegmentSelectionActive.value &&
        !stemPlaceholderStateByTrackId.value[item.track.id],
      busy:
        projectGainBusy.value || mixtape.outputRunning.value || mixtape.mixtapeItemsLoading.value,
      originalGrid: raw?.originalSourceGrid,
      onChangeGrid: sourceGrids.change,
      onOpenFullEditor: mixtape.openBeatAlignDialog
    }
  }
  const reviews = useTransitionReviews(mixtape, envelopeEditor.pushExternalUndoStep, showToast)
  const directory = useMixtapeTransitionDirectory(mixtape, audition, reviews)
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
  const timelineCommands = createTimelineEditCommands(
    mixtape,
    audition,
    saveSampleClip,
    () => sampleClipsBusy.value
  )
  function applyTrackPreset(
    preset: Parameters<typeof envelopeEditor.applyTransitionPreset>[0],
    pair: TransitionPair,
    transitionPresetKey?: string
  ) {
    if (isBlendParam(preset) && isStemMixMode.value) return
    selectedMixParam.value = isBlendParam(preset) ? preset : 'volume'
    void envelopeEditor.applyTransitionPreset(
      preset,
      pair,
      mixtape.laneTracks.value.flat(),
      transitionPresetKey
    )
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
    closeTrackPitch()
    showTrackMenu(
      item,
      event,
      () =>
        swapStems.value.length +
        5 +
        Number(sourceMenu.visible.value) +
        4 * Number(!!menuOverlap.value) +
        Number(!!vocalOnlyAction.value)
    )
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
    audio: mixtape.transitionAudio,
    tracks: mixtape.tracks,
    playlistId: mixtape.mixtapePlaylistId,
    isBlocked: () =>
      projectGainBusy.value ||
      envelopeEditor.savingStemEdit.value ||
      envelopeEditor.isEnvelopeGestureActive.value ||
      audition.busy.value ||
      audition.playing.value ||
      mixtape.mixtapeItemsLoading.value ||
      mixtape.bpmAnalysisActive.value ||
      mixtape.transportPlaying.value ||
      mixtape.transportDecoding.value ||
      mixtape.transportPreloading.value ||
      mixtape.outputRunning.value ||
      mixtape.autoGainBusy.value ||
      mixtape.sampleClips.busy.value ||
      mixtape.sampleClips.failed.value ||
      mixtape.mixtapeDropBusy.value ||
      mixtape.beatAlignDialogVisible.value,
    resolveSourceDuration: mixtape.resolveTrackSourceDurationSeconds,
    protectedIds: () =>
      new Set(mixtape.sampleClips.clips.value.map((clip) => clip.trackId).filter(Boolean)),
    flushPending: flushPendingMixEnvelopePersist,
    pushUndo: pushExternalUndoStep,
    refresh: () => {
      audition.close()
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
    if (
      !isLoopParamMode.value ||
      (event.target instanceof Element &&
        event.target.closest('.lane-track__meta-title,.clip-mute-anchor'))
    )
      return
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

  return {
    canOutputFromTitle,
    sourceMenu,
    trackPitch,
    trackPitchTarget,
    toggleTrackPitch,
    closeTrackPitch,
    reviews,
    positionLocks,
    savingPositionLock,
    togglePositionLock,
    timelineHandoffs,
    vocalOnlyAction,
    toggleVocalOnly,
    ...directory,
    showToast,
    timelineCommands,
    audition,
    transitionMove,
    transitionResize,
    applyTrackPreset,
    menuLocation,
    overlapPreview,
    levelCheck,
    checkTransition,
    swapStems,
    openTrackMenu,
    applyStemSwap,
    envelopeEditor,
    envelopeLaneExpanded,
    overviewSamplesByLane,
    canSelectSample,
    sampleSelectionProps,
    trackEdits,
    trackSplits,
    sampleClipProps,
    saveSampleClip,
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
    resolveVolumeSegmentMasks,
    canRedoMixParam,
    handleRedoMixParam,
    canUndoMixParam,
    handleUndoMixParam,
    pushExternalUndoStep,
    sourceGrids,
    inlineBeatGridProps,
    dragStudioHeader: (item: TimelineTrackLayout, event: MouseEvent) => {
      if (!projectGainBusy.value && !mixtape.outputRunning.value)
        trackDragUndoMouseDown(item, event)
    },
    handleLaneTrackMouseDown,
    handleLaneTrackMouseDownCapture,
    handleZoomIn,
    handleZoomOut,
    isLightTheme,
    resolveEnvelopePointBoundaryClass
  }
}
