import { computed, ref } from 'vue'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import type { useMixtapeStudioUi } from './useMixtapeStudioUi'
import type { useStudioLoopRegion } from './useStudioLoopRegion'
import {
  buildMixtapeExportFlightCheck,
  type MixtapeExportPreflight,
  type MixtapeFlightCheckIssue
} from './mixtapeExportFlightCheck'
import { mixtapeGlobalTempoEnvelope, mixtapeGlobalTempoPlaylistId } from './mixtapeGlobalTempoState'
import { computeTimelineSampleSpans } from './coverCarouselMetrics'
import { zoomToTimelineRange } from './timelineRangeZoom'
import { transitionAtTime } from './transitionDirectory'

export type { MixtapeExportPreflight, MixtapeFlightCheckIssue }

export type MixtapeVideoPreviewMeta = {
  trackTitle?: string
  trackArtist?: string
  nextTrack?: string
  trackCount: number
}

export function evaluateLiveMixtapeFlightCheck(
  mixtape: ReturnType<typeof useMixtape>,
  pageUi: ReturnType<typeof useMixtapePageUi>,
  studio: ReturnType<typeof useMixtapeStudioUi>
): MixtapeExportPreflight {
  const sampleSpans = computeTimelineSampleSpans(
    mixtape.tracks.value,
    mixtape.sampleClips.clips.value,
    mixtape.resolveTrackDurationSeconds
  )
  const activeEnvelope =
    mixtapeGlobalTempoPlaylistId.value === mixtape.mixtapePlaylistId.value
      ? mixtapeGlobalTempoEnvelope.value
      : undefined
  return buildMixtapeExportFlightCheck({
    tracks: mixtape.tracks.value,
    layoutItems: mixtape.laneTracks.value.flat(),
    studioRows: studio.studioRows.value,
    sampleSpans,
    globalBpmEnvelope: activeEnvelope,
    isStemMixMode: mixtape.mixtapeMixMode.value === 'stem',
    resolveTrackDurationSeconds: mixtape.resolveTrackDurationSeconds,
    resolveTrackSourceDurationSeconds: mixtape.resolveTrackSourceDurationSeconds,
    resolveTrackTitle: mixtape.resolveTrackTitle,
    hasReviewFlag: (ids) => pageUi.reviews.ready.value && pageUi.reviews.has(ids)
  })
}

export function locateMixtapeFlightCheckIssue(
  mixtape: ReturnType<typeof useMixtape>,
  studio: ReturnType<typeof useMixtapeStudioUi>,
  issue: MixtapeFlightCheckIssue,
  play = false
) {
  if (issue.kind === 'clash' || issue.kind === 'reviewFlag') {
    const row =
      studio.studioRows.value.find(
        (item) =>
          Math.abs(item.start - issue.startSec) < 0.05 && Math.abs(item.end - issue.endSec) < 0.05
      ) ?? transitionAtTime(studio.studioRows.value, (issue.startSec + issue.endSec) / 2)
    if (row) studio.selectStudioTransition(row)
  } else if (issue.kind === 'gap') {
    mixtape.suspendFollowPlayhead()
    void zoomToTimelineRange(
      mixtape,
      Math.max(0, issue.startSec - 4),
      Math.max(issue.startSec + 4, issue.endSec + 4),
      0.65
    )
    mixtape.transitionAudio.seek(Math.max(0, issue.startSec))
  } else if (issue.trackId) {
    mixtape.locateTrackOnTimeline(issue.trackId)
    mixtape.arrangementSelection.value = new Set([issue.trackId])
    studio.selectStudioPanel(issue.kind === 'missing' ? 'tracks' : 'track')
  }
  if (play && issue.kind !== 'missing') {
    void mixtape.startTransportFrom(Math.max(0, issue.startSec - 2))
  }
}

export function useMixtapeDialogsLayerBindings(
  mixtape: ReturnType<typeof useMixtape>,
  pageUi: ReturnType<typeof useMixtapePageUi>,
  studio: ReturnType<typeof useMixtapeStudioUi>,
  loopRegion: ReturnType<typeof useStudioLoopRegion>
) {
  const preparingPreflightStems = ref(false)
  const exportPreflight = computed<MixtapeExportPreflight | null>(() => {
    if (!mixtape.outputDialogVisible.value || mixtape.sampleOutput.value) return null
    return evaluateLiveMixtapeFlightCheck(mixtape, pageUi, studio)
  })

  const exportVideoPreview = computed<MixtapeVideoPreviewMeta | null>(() => {
    if (!mixtape.outputDialogVisible.value || mixtape.sampleOutput.value) return null
    const ordered = mixtape.laneTracks.value
      .flat()
      .slice()
      .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)
    if (!ordered.length) return { trackCount: 0 }
    const first = ordered[0]
    const second = ordered[1]
    const secondTitle = second ? mixtape.resolveTrackTitle(second.track) : ''
    const nextTrack = second
      ? second.track.artist
        ? `${second.track.artist} - ${secondTitle}`
        : secondTitle
      : undefined
    return {
      trackTitle: mixtape.resolveTrackTitle(first.track),
      trackArtist: first.track.artist || undefined,
      nextTrack,
      trackCount: ordered.length
    }
  })

  function handleExportMasterChange() {
    if (pageUi.audition.session.value) {
      pageUi.audition.refreshMaster()
    } else if (mixtape.transportPlaying.value || mixtape.transportDecoding.value) {
      void mixtape.startTransportFrom(mixtape.playheadSec.value)
    }
  }

  async function handleExportPrepareStems() {
    if (preparingPreflightStems.value) return
    const filePaths = exportPreflight.value?.unreadyStemFilePaths ?? []
    if (!filePaths.length || !mixtape.mixtapePlaylistId.value) return
    preparingPreflightStems.value = true
    try {
      const result = await window.electron.ipcRenderer.invoke('mixtape:stem:enqueue', {
        playlistId: mixtape.mixtapePlaylistId.value,
        filePaths,
        profile: mixtape.mixtapeStemProfile.value
      })
      if (
        !result?.total ||
        result.skipped ||
        result.queued + result.merged + result.readyFromCache === 0
      ) {
        pageUi.showToast(mixtape.t('mixtape.studio.stemsStartFailed'))
      }
    } catch (error) {
      console.error('[mixtape] preflight stem enqueue failed', error)
      pageUi.showToast(mixtape.t('mixtape.studio.stemsStartFailed'))
    } finally {
      preparingPreflightStems.value = false
    }
  }

  function handleExportLocateIssue(issue: MixtapeFlightCheckIssue, play = false) {
    mixtape.handleOutputDialogCancel()
    locateMixtapeFlightCheckIssue(mixtape, studio, issue, play)
  }

  return computed(() => ({
    t: mixtape.t,
    transportPreloading: mixtape.transportPreloading.value,
    transportPreloadDone: mixtape.transportPreloadDone.value,
    transportPreloadTotal: mixtape.transportPreloadTotal.value,
    transportPreloadPercent: mixtape.transportPreloadPercent.value,
    stemSeparationProgressVisible: mixtape.stemSeparationProgressVisible.value,
    stemSeparationProgressPercent: mixtape.stemSeparationProgressPercent.value,
    stemSeparationProgressText: mixtape.stemSeparationProgressText.value,
    stemSeparationRunningProgressLines: mixtape.stemSeparationRunningProgressLines.value,
    bpmAnalysisActive: mixtape.bpmAnalysisActive.value,
    bpmAnalysisFailed: mixtape.bpmAnalysisFailed.value,
    bpmAnalysisFailedCount: mixtape.bpmAnalysisFailedCount.value,
    bpmAnalysisFailedReason: mixtape.bpmAnalysisFailedReason.value,
    retryBpmAnalysis: mixtape.retryBpmAnalysis,
    dismissBpmAnalysisFailure: mixtape.dismissBpmAnalysisFailure,
    autoGainBusy: mixtape.autoGainBusy.value,
    autoGainDialogVisible: mixtape.autoGainDialogVisible.value,
    autoGainProgressText: mixtape.autoGainProgressText.value,
    outputRunning: mixtape.outputRunning.value,
    outputProgressText: mixtape.outputProgressText.value,
    outputProgressPercent: mixtape.outputProgressPercent.value,
    autoGainReferenceFeedback: mixtape.autoGainReferenceFeedback.value,
    autoGainDialogColumns: pageUi.autoGainDialogColumns.value,
    autoGainSongColumns: pageUi.autoGainSongColumns.value,
    autoGainSongTotalWidth: pageUi.autoGainSongTotalWidth.value,
    autoGainDialogSongs: pageUi.autoGainDialogSongs.value,
    autoGainSelectedRowKeys: pageUi.autoGainSelectedRowKeys.value,
    autoGainColumnMenuVisible: pageUi.autoGainColumnMenuVisible.value,
    autoGainColumnMenuEvent: pageUi.autoGainColumnMenuEvent.value,
    autoGainHeaderTranslate: pageUi.autoGainHeaderTranslate,
    ascendingOrder: pageUi.ascendingOrder,
    descendingOrder: pageUi.descendingOrder,
    mixtapePlaylistId: mixtape.mixtapePlaylistId.value,
    handleAutoGainColumnsUpdate: pageUi.handleAutoGainColumnsUpdate,
    handleAutoGainColumnClick: pageUi.handleAutoGainColumnClick,
    handleAutoGainHeaderContextMenu: pageUi.handleAutoGainHeaderContextMenu,
    handleAutoGainToggleColumnVisibility: pageUi.handleAutoGainToggleColumnVisibility,
    handleAutoGainSongClick: pageUi.handleAutoGainSongClick,
    handleAutoGainSongDragStart: pageUi.handleAutoGainSongDragStart,
    handleAutoGainSelectLoudestReferenceClick: pageUi.handleAutoGainSelectLoudestReferenceClick,
    handleAutoGainSelectQuietestReferenceClick: pageUi.handleAutoGainSelectQuietestReferenceClick,
    handleAutoGainDialogCancelClick: pageUi.handleAutoGainDialogCancelClick,
    handleAutoGainDialogConfirmClick: pageUi.handleAutoGainDialogConfirmClick,
    autoGainReferenceTrackId: mixtape.autoGainReferenceTrackId.value,
    selectionOutput: mixtape.sampleOutput.value?.selection,
    sampleSourceKind: mixtape.sampleOutput.value?.clip?.kind,
    sampleOutputName: mixtape.sampleOutput.value?.filename,
    outputDialogVisible: mixtape.outputDialogVisible.value,
    exportLoop: loopRegion.range.value,
    exportTransition: studio.studioTransition.value,
    exportPreflight: exportPreflight.value,
    exportVideoPreview: exportVideoPreview.value,
    exportPreflightBusy:
      studio.presetBusy.value || mixtape.outputRunning.value || preparingPreflightStems.value,
    handleExportResolveClashes: studio.resolveAllStudioTransitionClashes,
    handleExportCloseGaps: studio.closeArrangementGaps,
    handleExportPrepareStems,
    handleExportLocateIssue,
    handleExportMasterChange,
    chapterDialogVisible: mixtape.chapterDialogVisible.value,
    chapterText: mixtape.chapterText.value,
    handleChapterDialogClose: mixtape.closeChapterDialog,
    handleChapterTextUpdate: mixtape.updateChapterText,
    outputPath: mixtape.outputPath.value,
    outputFormat: mixtape.outputFormat.value,
    outputFilename: mixtape.outputFilename.value,
    handleOutputDialogConfirm: mixtape.handleOutputDialogConfirm,
    handleOutputDialogCancel: mixtape.handleOutputDialogCancel,
    handleOutputCancelRunning: mixtape.handleOutputCancelRunning,
    vocalOnlyLabel: pageUi.vocalOnlyAction.value?.label,
    canCheckTransition: !!pageUi.overlapPreview.value,
    reviewMarked:
      !!pageUi.overlapPreview.value && pageUi.reviews.has(pageUi.overlapPreview.value.reviewIds),
    reviewAvailable: pageUi.reviews.ready.value && !pageUi.reviews.busy.value,
    swapStems: pageUi.swapStems.value,
    applyStemSwap: pageUi.applyStemSwap,
    trackContextMenuVisible: mixtape.trackContextMenuVisible.value,
    sourceMenu: pageUi.sourceMenu,
    trackContextMenuStyle: mixtape.trackContextMenuStyle.value,
    handleTrackMenuAdjustGrid: mixtape.handleTrackMenuAdjustGrid,
    handleTrackMenuToggleMasterTempo: pageUi.trackPitch.toggleMasterTempo,
    handleTrackMenuRemoveFromMixtape: mixtape.handleTrackMenuRemoveFromMixtape,
    trackMenuMasterTempoChecked: mixtape.trackMenuMasterTempoChecked.value,
    beatAlignDialogVisible: mixtape.beatAlignDialogVisible.value,
    beatAlignTrack: mixtape.beatAlignTrack.value,
    beatAlignWindowVolume: pageUi.mixtapeWindowVolume.value,
    resolveTrackTitle: mixtape.resolveTrackTitle,
    handleBeatAlignGridDefinitionSave: pageUi.sourceGrids.save,
    handleBeatAlignDialogCancel: mixtape.handleBeatAlignDialogCancel
  }))
}
