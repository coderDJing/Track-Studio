import type { Ref } from 'vue'
import {
  HORIZONTAL_BROWSE_DETAIL_MAX_ZOOM,
  HORIZONTAL_BROWSE_DETAIL_MIN_ZOOM,
  HORIZONTAL_BROWSE_EDIT_DETAIL_MAX_ZOOM
} from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveform.constants'
import type { SharedDetailZoomState } from '@renderer/composables/horizontalBrowse/horizontalBrowseModeShellTypes'
import type {
  HorizontalBrowseDeckKey,
  HorizontalBrowseTransportDeckSnapshot
} from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import type {
  DeckWaveformDragEndPayload,
  DeckWaveformScrubPreviewPayload
} from '@renderer/composables/horizontalBrowse/horizontalBrowseDeckPlaybackState'
import type {
  HorizontalBrowseActiveWaveformDragSession,
  HorizontalBrowseDemotedLinkedWaveformDragResult,
  HorizontalBrowsePromoteWaveformDragToLinkedPayload
} from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveformDragLinkTransition'
import type { HorizontalBrowseClearLinkedPresentationDeckState } from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveformPresentationCoordinator'
import type { HorizontalBrowseDetailZoomChangePayload } from '@renderer/composables/horizontalBrowse/horizontalBrowseRawWaveformDetailTypes'

type DeckKey = HorizontalBrowseDeckKey

export type HorizontalBrowseFaderWaveformDragBridge = {
  resolveDeckSyncEnabled?: (deck: DeckKey) => boolean
  resolveDeckRenderCurrentSeconds?: (deck: DeckKey, nowMs?: number) => number
  resolveActiveDragSession: () => HorizontalBrowseActiveWaveformDragSession | null
  cancelPendingDragReleases: () => void
  completeLinkedDragActivation: (
    payload: HorizontalBrowsePromoteWaveformDragToLinkedPayload
  ) => boolean
  demoteLinkedDragOnDeactivate: () => Promise<boolean>
}

type WaveformPresentationBridgeState = {
  markDragPreview: (
    deck: DeckKey,
    anchorSec: number,
    linked: boolean,
    linkedAnchors?: Partial<Record<DeckKey, number>>
  ) => void
  clearDrag: (deck: DeckKey, linkedActive?: boolean) => void
  demoteLinkedDrag?: (
    sourceDeck: DeckKey,
    sourceAnchorSec: number,
    passiveAnchorSec: number,
    passiveDeckState?: HorizontalBrowseClearLinkedPresentationDeckState
  ) => void
  markZoom: (
    deck: DeckKey,
    zoom: number,
    anchorRatio: number,
    linked: boolean,
    options?: {
      anchorSec?: number | null
      viewportStartSec?: number | null
      visibleDurationSec?: number | null
      timeScale?: number | null
    }
  ) => void
}

type WaveformPresentationShellBridgeParams = {
  presentation: WaveformPresentationBridgeState
  resolveLinkedDragActive: () => boolean
  resolveZoomLinked: () => boolean
  resolveDeckRenderCurrentSeconds: (deck: DeckKey, nowMs?: number) => number
  resolveDeckWaveformDragAnchorSec: (deck: DeckKey) => number | null
  startDeckRawWaveformDrag: (deck: DeckKey) => void
  previewDeckRawWaveformScrub: (deck: DeckKey, payload: DeckWaveformScrubPreviewPayload) => void
  endDeckRawWaveformDrag: (deck: DeckKey, payload: DeckWaveformDragEndPayload) => void
  resolveDeckSyncEnabled?: (deck: DeckKey) => boolean
  resolveTransportDeckSnapshot?: (deck: DeckKey) => HorizontalBrowseTransportDeckSnapshot
  reanchorDeckActiveDrag?: (deck: DeckKey, seconds: number) => boolean
  resolveActiveWaveformDragSession?: () => HorizontalBrowseActiveWaveformDragSession | null
  cancelPendingWaveformDragReleases?: () => void
  promoteActiveWaveformDragToLinked?: (
    payload: HorizontalBrowsePromoteWaveformDragToLinkedPayload
  ) => boolean
  demoteLinkedWaveformDragToSingle?: () => Promise<HorizontalBrowseDemotedLinkedWaveformDragResult | null>
  bindFaderWaveformDragBridge?: (bridge: HorizontalBrowseFaderWaveformDragBridge) => void
  sharedDetailZoomState?: Ref<SharedDetailZoomState>
  editDetailZoomState?: Ref<SharedDetailZoomState>
}

const resolveOtherDeck = (deck: DeckKey): DeckKey => (deck === 'top' ? 'bottom' : 'top')

export const createHorizontalBrowseWaveformPresentationShellBridge = (
  params: WaveformPresentationShellBridgeParams
) => {
  const resolveDeckPresentationAnchorSec = (deck: DeckKey) => {
    const rawDragAnchorSec = params.resolveDeckWaveformDragAnchorSec(deck)
    return typeof rawDragAnchorSec === 'number' && Number.isFinite(rawDragAnchorSec)
      ? rawDragAnchorSec
      : params.resolveDeckRenderCurrentSeconds(deck)
  }

  const markDeckWaveformDragPresentation = (deck: DeckKey, linked: boolean) => {
    const otherDeck = resolveOtherDeck(deck)
    const anchorSec = resolveDeckPresentationAnchorSec(deck)
    if (!linked) {
      params.presentation.markDragPreview(deck, anchorSec, false)
      return
    }
    params.presentation.markDragPreview(deck, anchorSec, true, {
      [deck]: anchorSec,
      [otherDeck]: resolveDeckPresentationAnchorSec(otherDeck)
    })
  }

  const clearDeckWaveformDragPresentation = (deck: DeckKey) => {
    params.presentation.clearDrag(deck, params.resolveLinkedDragActive())
  }

  const handleDeckRawWaveformDragStart = (deck: DeckKey) => {
    params.startDeckRawWaveformDrag(deck)
    markDeckWaveformDragPresentation(deck, params.resolveLinkedDragActive())
  }

  const handleDeckRawWaveformScrubPreview = (
    deck: DeckKey,
    payload: DeckWaveformScrubPreviewPayload
  ) => {
    params.previewDeckRawWaveformScrub(deck, payload)
    markDeckWaveformDragPresentation(deck, params.resolveLinkedDragActive())
  }

  const handleDeckRawWaveformDragEnd = (deck: DeckKey, payload: DeckWaveformDragEndPayload) => {
    params.endDeckRawWaveformDrag(deck, payload)
    clearDeckWaveformDragPresentation(deck)
  }

  const markDetailZoomPresentation = (payload: HorizontalBrowseDetailZoomChangePayload) => {
    const numeric = Number(payload?.value)
    if (!Number.isFinite(numeric) || numeric <= 0) return false
    const sourceDeck: DeckKey = payload?.sourceDirection === 'down' ? 'bottom' : 'top'
    const linked = params.resolveZoomLinked()
    params.presentation.markZoom(sourceDeck, numeric, payload.anchorRatio, linked, {
      anchorSec: payload.anchorSec,
      viewportStartSec: payload.viewportStartSec,
      visibleDurationSec: payload.visibleDurationSec,
      timeScale: payload.timeScale
    })
    return true
  }

  const updateZoomState = (
    stateRef: Ref<SharedDetailZoomState> | undefined,
    maxZoom: number,
    payload: HorizontalBrowseDetailZoomChangePayload
  ) => {
    if (!stateRef) return
    const numeric = Number(payload?.value)
    if (!Number.isFinite(numeric) || numeric <= 0) return
    stateRef.value = {
      value: Math.max(HORIZONTAL_BROWSE_DETAIL_MIN_ZOOM, Math.min(maxZoom, numeric)),
      anchorRatio: Math.max(0, Math.min(1, Number(payload?.anchorRatio) || 0)),
      sourceDirection: payload?.sourceDirection || null,
      revision: stateRef.value.revision + 1
    }
  }

  const handleDetailZoomChange = (payload: HorizontalBrowseDetailZoomChangePayload) => {
    if (!markDetailZoomPresentation(payload)) return
    if (!params.resolveZoomLinked()) {
      updateZoomState(params.editDetailZoomState, HORIZONTAL_BROWSE_EDIT_DETAIL_MAX_ZOOM, payload)
      return
    }
    updateZoomState(params.sharedDetailZoomState, HORIZONTAL_BROWSE_DETAIL_MAX_ZOOM, payload)
  }

  const faderWaveformDragBridge: HorizontalBrowseFaderWaveformDragBridge = {
    resolveDeckSyncEnabled: params.resolveDeckSyncEnabled,
    resolveDeckRenderCurrentSeconds: params.resolveDeckRenderCurrentSeconds,
    resolveActiveDragSession: () => params.resolveActiveWaveformDragSession?.() ?? null,
    cancelPendingDragReleases: () => {
      params.cancelPendingWaveformDragReleases?.()
    },
    completeLinkedDragActivation: (payload) => {
      const promoted = params.promoteActiveWaveformDragToLinked?.(payload) ?? false
      if (!promoted) return false
      params.reanchorDeckActiveDrag?.(
        payload.sourceDeck,
        payload.alignedAnchors[payload.sourceDeck]
      )
      params.presentation.markDragPreview(
        payload.sourceDeck,
        payload.alignedAnchors[payload.sourceDeck],
        true,
        payload.alignedAnchors
      )
      return true
    },
    demoteLinkedDragOnDeactivate: async () => {
      const demoted = await params.demoteLinkedWaveformDragToSingle?.()
      if (!demoted) return false
      const passiveSnapshot = params.resolveTransportDeckSnapshot?.(demoted.passiveDeck)
      params.presentation.demoteLinkedDrag?.(
        demoted.sourceDeck,
        demoted.sourceAnchorSec,
        demoted.passiveAnchorSec,
        {
          currentSec: demoted.passiveAnchorSec,
          playbackRate: Math.max(0.25, Number(passiveSnapshot?.playbackRate) || 1),
          playing: demoted.passiveShouldResume || passiveSnapshot?.playing === true,
          startedAtMs: performance.now()
        }
      )
      return true
    }
  }
  params.bindFaderWaveformDragBridge?.(faderWaveformDragBridge)

  return {
    faderWaveformDragBridge,
    markDeckWaveformDragPresentation,
    handleDeckRawWaveformDragStart,
    handleDeckRawWaveformScrubPreview,
    handleDeckRawWaveformDragEnd,
    markDetailZoomPresentation,
    handleDetailZoomChange
  }
}
