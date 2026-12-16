import { computed } from 'vue'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import type { useMixtapeStudioUi } from './useMixtapeStudioUi'
import type { useStudioLoopRegion } from './useStudioLoopRegion'
import { detectTransitionBassClash, detectTransitionClash } from './studioTransitionClash'

export type MixtapeExportPreflight = {
  clashCount: number
  gapCount: number
  missingCount: number
}

export function useMixtapeDialogsLayerBindings(
  mixtape: ReturnType<typeof useMixtape>,
  pageUi: ReturnType<typeof useMixtapePageUi>,
  studio: ReturnType<typeof useMixtapeStudioUi>,
  loopRegion: ReturnType<typeof useStudioLoopRegion>
) {
  const exportPreflight = computed<MixtapeExportPreflight | null>(() => {
    if (!mixtape.outputDialogVisible.value || mixtape.sampleOutput.value) return null
    let clashCount = 0
    for (const row of studio.studioRows.value) {
      if (row.items.length !== 2) continue
      const vocal = detectTransitionClash(
        row,
        mixtape.resolveTrackSourceDurationSeconds,
        mixtape.resolveTrackDurationSeconds
      )
      const bass = detectTransitionBassClash(row, mixtape.resolveTrackDurationSeconds)
      if ((vocal && !vocal.resolved) || (bass && !bass.resolved)) clashCount++
    }
    const items = mixtape.laneTracks.value
      .flat()
      .map((item) => ({
        start: item.startSec,
        end: item.startSec + mixtape.resolveTrackDurationSeconds(item.track)
      }))
      .sort((a, b) => a.start - b.start)
    let gapCount = 0
    for (let i = 1; i < items.length; i++) {
      if (items[i].start - items[i - 1].end >= 0.2) gapCount++
    }
    const missingCount = mixtape.tracks.value.filter((track) => track.fileMissing).length
    return { clashCount, gapCount, missingCount }
  })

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
    exportPreflightBusy: studio.presetBusy.value || mixtape.outputRunning.value,
    handleExportResolveClashes: studio.resolveAllStudioTransitionClashes,
    handleExportCloseGaps: studio.closeArrangementGaps,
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
