import type { InjectionKey } from 'vue'
import type {
  HorizontalBrowseDeckKey,
  HorizontalBrowseTransportDeckSnapshot
} from '@shared/horizontalBrowseTransport'

export const isHorizontalBrowsePlayheadReady = (snapshot: HorizontalBrowseTransportDeckSnapshot) =>
  snapshot.playingAudible ||
  snapshot.playheadLoaded ||
  // A negative playhead is silent. Only the audio at zero needs to be buffered.
  (snapshot.currentSec < 0 &&
    snapshot.loaded &&
    snapshot.loadedSegmentStartSec <= 0 &&
    snapshot.loadedSegmentEndSec > 0)

export const dragPlaybackKey: InjectionKey<(deck: HorizontalBrowseDeckKey) => boolean | null> =
  Symbol('horizontalBrowseDragPlayback')

export type DeckWaveformDragEndPayload = {
  anchorSec: number
  committed: boolean
}

export type DeckWaveformScrubPreviewPayload = {
  anchorSec: number
  playbackRate: number
}

export type DeckWaveformDragState = {
  active: boolean
  sourceDeck: HorizontalBrowseDeckKey | null
  resumeOnRelease: boolean
  token: number
  pausePromise: Promise<void> | null
  startAnchorSec: number
  anchorSec: number
  visualPlaybackRate: number
  cueCommittedDuringDrag: boolean
}

export type DeckSeekRequest = {
  token: number
  seconds: number
  source: string
  alignToLeader: boolean
}

export type DeckScrubPreviewRequest = {
  token: number
  active: boolean
  anchorSec: number
  playbackRate: number
}

export const createDefaultDeckWaveformDragState = (): DeckWaveformDragState => ({
  active: false,
  sourceDeck: null,
  resumeOnRelease: false,
  token: 0,
  pausePromise: null,
  startAnchorSec: 0,
  anchorSec: 0,
  visualPlaybackRate: 1,
  cueCommittedDuringDrag: false
})
