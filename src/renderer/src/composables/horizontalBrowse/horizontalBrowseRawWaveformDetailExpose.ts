import type { HorizontalBrowseGridShiftOptions } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseGridToolbar'
import type { HorizontalBrowseRawWaveformDetailExpose } from '@renderer/composables/horizontalBrowse/horizontalBrowseRawWaveformDetailTypes'
import type { RekordboxBeatGridEntry, SongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import type {
  HorizontalBrowseLinkedGridVisualTransactionCommitOptions,
  HorizontalBrowseLinkedGridVisualTransactionDeckState,
  HorizontalBrowseLinkedGridVisualTransactionResult
} from '@renderer/composables/horizontalBrowse/horizontalBrowseLinkedGridVisualTransaction'

export const HORIZONTAL_BROWSE_GRID_SHIFT_SMALL_TARGET_CSS_PX = 1
export const HORIZONTAL_BROWSE_GRID_SHIFT_LARGE_TARGET_CSS_PX = 2.5

type CreateHorizontalBrowseRawWaveformDetailExposeParams = {
  confirmGridShift: HorizontalBrowseRawWaveformDetailExpose['confirmGridShift']
  setDownbeatLineAtPlayhead: () => void
  shiftGrid: (deltaMs: number, options?: HorizontalBrowseGridShiftOptions) => void
  updateBpmInput: (value: string) => void
  blurBpmInput: () => void
  tapBpm: () => void
  selectWholeAdjustment: () => void
  splitAfterPlayhead: () => void
  deleteBoundary: () => void
  freezeDynamicGridSelectionForBpmInput: () => void
  releaseDynamicGridSelectionForBpmInput: () => void
  cycleMetronomeState: () => void
  setLiveTempoPreviewRate: (rate: number | null) => void
  prepareStableFrameForAnchor: (
    seconds: number,
    options?: { timeoutMs?: number }
  ) => Promise<boolean>
  reanchorActiveDrag?: (seconds: number) => boolean
  resolveActiveDragAnchorSec?: () => number | null
  commitLinkedGridVisualTransaction: (
    deckState?: HorizontalBrowseLinkedGridVisualTransactionDeckState,
    options?: HorizontalBrowseLinkedGridVisualTransactionCommitOptions
  ) => HorizontalBrowseLinkedGridVisualTransactionResult | null
  resolveVisibleDurationSec: () => number
  resolveWrapWidth: () => number
  persistGridDefinition: (filePath?: string) => Promise<void>
  syncGridStateFromSongForDisplay: () => void
  clearGridHistory: () => void
  resolveDisplayBeatGridMap?: () => SongBeatGridMapV2 | null
  resolveDisplayRekordboxGridEntries?: () => RekordboxBeatGridEntry[] | undefined
}

export type HorizontalBrowseGridShiftMsParams = {
  resolveVisibleDurationSec: () => number
  resolveWrapWidth: () => number
}

export const resolveHorizontalBrowseGridShiftMs = (
  params: HorizontalBrowseGridShiftMsParams,
  targetCssPx: number
) => {
  const visibleDurationMs = Math.max(1, params.resolveVisibleDurationSec() * 1000)
  const wrapWidth = Math.max(1, Number(params.resolveWrapWidth()) || 0)
  const msPerPixel = visibleDurationMs / wrapWidth
  return msPerPixel * targetCssPx
}

export const createHorizontalBrowseRawWaveformDetailExpose = (
  params: CreateHorizontalBrowseRawWaveformDetailExposeParams
): HorizontalBrowseRawWaveformDetailExpose => {
  const shiftBy =
    (targetCssPx: number, direction: 1 | -1) => (options?: HorizontalBrowseGridShiftOptions) => {
      const deltaMs = resolveHorizontalBrowseGridShiftMs(params, targetCssPx) * direction
      params.shiftGrid(deltaMs, options)
    }

  return {
    confirmGridShift: params.confirmGridShift,
    setDownbeatLineAtPlayhead: params.setDownbeatLineAtPlayhead,
    shiftGridSmallLeft: shiftBy(HORIZONTAL_BROWSE_GRID_SHIFT_SMALL_TARGET_CSS_PX, -1),
    shiftGridLargeLeft: shiftBy(HORIZONTAL_BROWSE_GRID_SHIFT_LARGE_TARGET_CSS_PX, -1),
    shiftGridSmallRight: shiftBy(HORIZONTAL_BROWSE_GRID_SHIFT_SMALL_TARGET_CSS_PX, 1),
    shiftGridLargeRight: shiftBy(HORIZONTAL_BROWSE_GRID_SHIFT_LARGE_TARGET_CSS_PX, 1),
    updateBpmInput: params.updateBpmInput,
    blurBpmInput: params.blurBpmInput,
    tapBpm: params.tapBpm,
    selectWholeAdjustment: params.selectWholeAdjustment,
    splitAfterPlayhead: params.splitAfterPlayhead,
    deleteBoundary: params.deleteBoundary,
    freezeDynamicGridSelectionForBpmInput: params.freezeDynamicGridSelectionForBpmInput,
    releaseDynamicGridSelectionForBpmInput: params.releaseDynamicGridSelectionForBpmInput,
    cycleMetronomeState: params.cycleMetronomeState,
    setLiveTempoPreviewRate: params.setLiveTempoPreviewRate,
    prepareStableFrameForAnchor: params.prepareStableFrameForAnchor,
    reanchorActiveDrag: params.reanchorActiveDrag,
    resolveActiveDragAnchorSec: params.resolveActiveDragAnchorSec,
    commitLinkedGridVisualTransaction: params.commitLinkedGridVisualTransaction,
    flushGridPersist: (filePath?: string) => params.persistGridDefinition(filePath),
    restoreGridFromSong: params.syncGridStateFromSongForDisplay,
    clearGridHistory: params.clearGridHistory,
    resolveDisplayBeatGridMap: params.resolveDisplayBeatGridMap,
    resolveDisplayRekordboxGridEntries: params.resolveDisplayRekordboxGridEntries
  }
}
