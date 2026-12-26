import type { CompactVisualWaveformData } from './compactVisualWaveform'
import type { MiniPlayerTaskProgress } from './miniPlayerTaskProgress'
import type { PlaybackRangeHandleVisual } from './playbackRange'
import type { ISongInfo } from 'src/types/globals'

export type MiniPlayerTransferActionMode = 'move' | 'copy'
export type MiniPlayerTransferTarget =
  'FilterLibrary' | 'CuratedLibrary' | 'SetLibrary' | 'MixtapeLibrary'

export const MINI_PLAYER_WINDOW_HEIGHT = 62
export const MINI_PLAYER_WINDOW_MIN_WIDTH = 720
export const MINI_PLAYER_WINDOW_DEFAULT_WIDTH = 960
export const MINI_PLAYER_CONTROLS_WIDTH = 280
export const MINI_PLAYER_COMPACT_CONTROLS_WIDTH = 42
export const miniPlayerControlsWidth = (hidden: boolean) =>
  hidden ? MINI_PLAYER_COMPACT_CONTROLS_WIDTH : MINI_PLAYER_CONTROLS_WIDTH
export const MINI_PLAYER_COVER_POPUP_WIDTH = 300
export const MINI_PLAYER_COVER_POPUP_HEIGHT = 370
export const MINI_PLAYER_COVER_POPUP_GAP = 2
// 主窗口 .songInfo 是 content-box：300×370 内容 + padding-top 10 + 1px 边框
export const MINI_PLAYER_COVER_POPUP_CONTENT_WIDTH = 302
export const MINI_PLAYER_COVER_POPUP_CONTENT_HEIGHT = 382

export const MINI_PLAYER_IPC_PREFIX = 'mini-player:'

export type MiniPlayerWaveformMode = 'half' | 'full'

export type MiniPlayerPioneerPreviewColumn =
  import('../types/globals').IPioneerPreviewWaveformColumn
export type MiniPlayerPioneerPreviewWaveform =
  import('../types/globals').IPioneerPreviewWaveformData

export type MiniPlayerHostState = MiniPlayerPlayhead & {
  song: ISongInfo | null
  playingSongListUUID: string
  waveformMode: MiniPlayerWaveformMode
  compactVisualWaveform: CompactVisualWaveformData | null
  pioneerPreviewWaveform: MiniPlayerPioneerPreviewWaveform | null
  playbackRange: PlaybackRangeHandleVisual
  canDeleteAllAbove: boolean
  deleteAllAboveCount: number
  aboveRevision: string
  hasPrev?: boolean
  hasNext?: boolean
  taskProgress: MiniPlayerTaskProgress
}

export type MiniPlayerPlayhead = {
  barJumpUnavailable?: boolean
  streamId: string
  playbackTarget: string
  currentSeconds: number
  durationSeconds: number
  isPlaying: boolean
  volume: number
  sequence: number
  publishedAtMs?: number
  volumeCommandId?: number
}

export type MiniPlayerPlayheadGapDiagnostic = {
  delayedMs: number
  currentSeconds: number
  durationSeconds: number
  detectedAtMs?: number
  lastUpdateSource?: 'playhead' | 'host-state'
  lastUpdateSequence?: number | null
  lastUpdatePublishedAtMs?: number | null
  lastUpdateReceivedAtMs?: number | null
  visibilityState?: string
  documentHidden?: boolean
  documentHasFocus?: boolean
  watchLateMs?: number
  reportTrigger?: 'watchdog' | 'update'
  incomingSequence?: number | null
  incomingPublishedAtMs?: number | null
}

export type MiniPlayerHostPlayheadStallDiagnostic = {
  stalledMs: number
  intervalLateMs: number
  visibilityState: string
  documentHidden: boolean
  documentHasFocus: boolean
  currentSeconds: number
  detectedAtMs: number
  lastPublishAtMs: number
}

export type MiniPlayerSession = {
  open: boolean
  alwaysOnTop: boolean
}

export type MiniPlayerCoverPopupAnchor = {
  x: number
  y: number
  width: number
  height: number
}

export type MiniPlayerCoverPopupPayload = {
  filePath: string
  title: string
  artist: string
  album: string
  label: string
  songListUUID: string
  rootDir: string
  anchor: MiniPlayerCoverPopupAnchor
}

export type MiniPlayerOverlayKind = 'menu' | 'song-list' | 'confirm' | 'export'

export type MiniPlayerOverlayMenuAction =
  | 'export'
  | 'moveToFilter'
  | 'moveToCurated'
  | 'copyToFilter'
  | 'copyToCurated'
  | 'addToSet'
  | 'addToMixtape'
  | 'delete'
  | 'deleteAllAbove'
  | 'showInExplorer'

export type MiniPlayerOverlayMenuPayload = {
  isAudition?: boolean
  isReadOnly: boolean
  canDeleteLocalDownload?: boolean
  filePath: string
  canDeleteAllAbove: boolean
}

export type MiniPlayerOverlaySongListPayload = {
  libraryName: MiniPlayerTransferTarget
  actionMode: MiniPlayerTransferActionMode
}

export type MiniPlayerOverlayConfirmPayload = {
  title: string
  content: string[]
  confirmShow?: boolean
  confirmText?: string
  cancelText?: string
  destructive?: boolean
  confirmOnEnter?: boolean
  innerHeight?: number
  innerWidth?: number
}

export type MiniPlayerOverlayExportPayload = {
  title: string
  forceCopyOnly: boolean
}

export type MiniPlayerOverlayState = {
  requestId: string
  kind: MiniPlayerOverlayKind
  payload:
    | MiniPlayerOverlayMenuPayload
    | MiniPlayerOverlaySongListPayload
    | MiniPlayerOverlayConfirmPayload
    | MiniPlayerOverlayExportPayload
  songListHeightPx?: number
}

export type MiniPlayerOverlayResult =
  | { type: 'dismiss' }
  | { type: 'menu'; action: MiniPlayerOverlayMenuAction }
  | { type: 'song-list'; uuid: string }
  | { type: 'confirm'; ok: boolean }
  | { type: 'export'; folderPath: string; deleteAfter: boolean }

export type TooltipShortcut = {
  title: string
  shortcut: string
}

export type MiniPlayerTooltipPayload = {
  id: number
  title: string
  shortcut: string
  secondaryShortcut?: TooltipShortcut
  maxWidth: number
  anchor: MiniPlayerCoverPopupAnchor
}

export const MINI_PLAYER_OVERLAY_MENU_WIDTH = 280
export const MINI_PLAYER_OVERLAY_MENU_HEIGHT = 372
export const MINI_PLAYER_OVERLAY_DIALOG_WIDTH = 302
export const MINI_PLAYER_OVERLAY_CONFIRM_WIDTH = 402
export const MINI_PLAYER_OVERLAY_CONFIRM_HEIGHT = 222
export const MINI_PLAYER_OVERLAY_EXPORT_WIDTH = 452
export const MINI_PLAYER_OVERLAY_EXPORT_HEIGHT = 302
export const MINI_PLAYER_OVERLAY_GAP = 2

export const miniPlayerPlaybackTarget = (listUuid?: string, song?: ISongInfo | null) =>
  song?.filePath
    ? JSON.stringify([listUuid || '', song.filePath, song.setItemId, song.mixtapeItemId])
    : ''

export const miniPlayerTrackTarget = (listUuid?: string, song?: ISongInfo | null) =>
  listUuid ? miniPlayerPlaybackTarget(listUuid, song) : ''

export type MiniPlayerCommand =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'togglePlayPause' }
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'fastForward' }
  | { type: 'fastBackward' }
  | { type: 'jumpSection'; direction: -1 | 1; target: string }
  | { type: 'playAtSeconds'; seconds: number; target: string }
  // percent 为 0-1 比例；大于 1 时按 0-100 百分比兼容
  | { type: 'seekPercent'; percent: number; target: string }
  | { type: 'savePlaybackRange'; edge: 'start' | 'end'; value: number; target: string }
  | { type: 'togglePlaybackRange' }
  | { type: 'setVolume'; value: number; commandId: number }
  | { type: 'deleteQqDownloads'; above: boolean; mid: string; anchor: MiniPlayerCoverPopupAnchor }
  | { type: 'delete'; target: string; confirmed?: boolean }
  | { type: 'deleteAllAbove'; target: string; aboveRevision: string; confirmed?: boolean }
  | {
      type: 'export'
      target: string
      folderPath: string
      deleteAfter: boolean
    }
  | {
      type: 'applyTransfer'
      target: string
      libraryName: MiniPlayerTransferTarget
      actionMode: MiniPlayerTransferActionMode
      targetUuid: string
    }

export const normalizeMiniPlayerSeekRatio = (percent: unknown) => {
  const value = Number(percent)
  if (!Number.isFinite(value)) return 0
  if (value > 1) return Math.min(Math.max(value, 0), 100) / 100
  return Math.min(Math.max(value, 0), 1)
}

export const MINI_PLAYER_CHANNELS = {
  open: 'mini-player:open',
  close: 'mini-player:close',
  toggle: 'mini-player:toggle',
  isOpen: 'mini-player:is-open',
  setAlwaysOnTop: 'mini-player:set-always-on-top',
  setControlsHidden: 'mini-player:set-controls-hidden',
  setPopupHeight: 'mini-player:set-popup-height',
  hostState: 'mini-player:host-state',
  playhead: 'mini-player:playhead',
  playheadGap: 'mini-player:playhead-gap',
  hostPlayheadStall: 'mini-player:host-playhead-stall',
  taskProgress: 'mini-player:task-progress',
  command: 'mini-player:command',
  rendererReady: 'mini-player:renderer-ready',
  session: 'mini-player:session',
  windowFocus: 'mini-player:window-focus',
  showCoverPopup: 'mini-player:show-cover-popup',
  hideCoverPopup: 'mini-player:hide-cover-popup',
  coverPopupState: 'mini-player:cover-popup-state',
  coverPopupPointer: 'mini-player:cover-popup-pointer',
  coverPopupReady: 'mini-player:cover-popup-ready',
  coverPopupContentSize: 'mini-player:cover-popup-content-size',
  focusCoverPopup: 'mini-player:focus-cover-popup',
  showOverlay: 'mini-player:show-overlay',
  hideOverlay: 'mini-player:hide-overlay',
  overlayState: 'mini-player:overlay-state',
  overlayReady: 'mini-player:overlay-ready',
  overlayComplete: 'mini-player:overlay-complete',
  overlayContentSize: 'mini-player:overlay-content-size',
  showTooltip: 'mini-player:show-tooltip',
  hideTooltip: 'mini-player:hide-tooltip',
  tooltipState: 'mini-player:tooltip-state',
  tooltipReady: 'mini-player:tooltip-ready',
  tooltipContentSize: 'mini-player:tooltip-content-size',
  requestKeyboardFocus: 'mini-player:request-keyboard-focus'
} as const
