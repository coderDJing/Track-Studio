import type {
  HorizontalBrowseDeckKey,
  HorizontalBrowseTransportDeckSnapshot
} from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import type { DeckWaveformDragState } from './horizontalBrowseDeckPlaybackState'
import { normalizeLinkedDragVisualPlaybackRate } from './horizontalBrowseLinkedDragTargets'
import { resolveOtherHorizontalBrowseLinkedDeck } from './horizontalBrowseLinkedDeckOrder'
import type { HorizontalBrowseRenderSyncOptions } from './useHorizontalBrowseRenderSync'

type DeckKey = HorizontalBrowseDeckKey

export type HorizontalBrowseActiveWaveformDragSession = {
  sourceDeck: DeckKey
  anchorSec: number
  resumeOnRelease: boolean
  pausePromise: Promise<void> | null
}

export type HorizontalBrowsePromoteWaveformDragToLinkedPayload = {
  sourceDeck: DeckKey
  alignedAnchors: Record<DeckKey, number>
  shouldResume: boolean
}

export type HorizontalBrowseDemotedLinkedWaveformDragResult = {
  sourceDeck: DeckKey
  passiveDeck: DeckKey
  sourceAnchorSec: number
  passiveAnchorSec: number
  passiveShouldResume: boolean
}

type CreateHorizontalBrowseWaveformDragLinkTransitionParams = {
  dragStates: Record<DeckKey, DeckWaveformDragState>
  resolveTransportDeckSnapshot: (deck: DeckKey) => HorizontalBrowseTransportDeckSnapshot
  holdDeckRenderCurrentSeconds: (deck: DeckKey, seconds: number) => void
  finishDeckWaveformDragState: (
    deck: DeckKey,
    targetSec: number
  ) => {
    wasActive: boolean
    shouldResume: boolean
    pausePromise: Promise<void> | null
    token: number
  }
  seekDeckNative: (deck: DeckKey, currentSec: number) => Promise<unknown>
  resumeDeckPlaybackAfterSeek: (deck: DeckKey) => Promise<void>
  syncDeckRenderState: (input?: number | HorizontalBrowseRenderSyncOptions) => void
}

export const createHorizontalBrowseWaveformDragLinkTransition = (
  params: CreateHorizontalBrowseWaveformDragLinkTransitionParams
) => {
  const resolveActiveWaveformDragSession = (): HorizontalBrowseActiveWaveformDragSession | null => {
    const topState = params.dragStates.top
    const bottomState = params.dragStates.bottom
    if (!topState.active && !bottomState.active) return null
    const candidateSource: DeckKey = topState.active
      ? (topState.sourceDeck ?? 'top')
      : (bottomState.sourceDeck ?? 'bottom')
    const sourceDeck: DeckKey = params.dragStates[candidateSource].active
      ? candidateSource
      : topState.active
        ? 'top'
        : 'bottom'
    const sourceState = params.dragStates[sourceDeck]
    const otherDeck = resolveOtherHorizontalBrowseLinkedDeck(sourceDeck)
    const otherState = params.dragStates[otherDeck]
    return {
      sourceDeck,
      anchorSec: sourceState.anchorSec,
      resumeOnRelease:
        sourceState.resumeOnRelease || (otherState.active && otherState.resumeOnRelease),
      pausePromise: sourceState.pausePromise ?? (otherState.active ? otherState.pausePromise : null)
    }
  }

  const cancelPendingWaveformDragReleases = () => {
    for (const deck of ['top', 'bottom'] as const) {
      const state = params.dragStates[deck]
      if (!state.active) {
        state.token += 1
      }
    }
  }

  const promoteActiveWaveformDragToLinked = ({
    sourceDeck,
    alignedAnchors,
    shouldResume
  }: HorizontalBrowsePromoteWaveformDragToLinkedPayload): boolean => {
    const sourceState = params.dragStates[sourceDeck]
    if (!sourceState.active) {
      cancelPendingWaveformDragReleases()
      return false
    }
    const otherDeck = resolveOtherHorizontalBrowseLinkedDeck(sourceDeck)
    const otherState = params.dragStates[otherDeck]
    for (const deck of [sourceDeck, otherDeck] as const) {
      const state = deck === sourceDeck ? sourceState : otherState
      const targetAnchorSec = Number(alignedAnchors[deck]) || 0
      const snapshot = params.resolveTransportDeckSnapshot(deck)
      state.active = true
      state.sourceDeck = sourceDeck
      state.resumeOnRelease = shouldResume
      state.pausePromise = null
      state.startAnchorSec = targetAnchorSec
      state.anchorSec = targetAnchorSec
      state.visualPlaybackRate = normalizeLinkedDragVisualPlaybackRate(snapshot.playbackRate)
      if (deck === otherDeck) {
        state.cueCommittedDuringDrag = false
      }
      state.token += 1
      params.holdDeckRenderCurrentSeconds(deck, targetAnchorSec)
    }
    return true
  }

  const demoteLinkedWaveformDragToSingle =
    async (): Promise<HorizontalBrowseDemotedLinkedWaveformDragResult | null> => {
      const topState = params.dragStates.top
      const bottomState = params.dragStates.bottom
      if (!topState.active || !bottomState.active) return null
      const sourceDeck: DeckKey =
        topState.sourceDeck === 'bottom' || bottomState.sourceDeck === 'bottom' ? 'bottom' : 'top'
      const passiveDeck = resolveOtherHorizontalBrowseLinkedDeck(sourceDeck)
      const sourceState = params.dragStates[sourceDeck]
      const passiveState = params.dragStates[passiveDeck]
      const sourceAnchorSec = sourceState.anchorSec
      const passiveAnchorSec = passiveState.anchorSec
      const passivePausePromise = passiveState.pausePromise
      const passiveFinish = params.finishDeckWaveformDragState(passiveDeck, passiveAnchorSec)
      sourceState.sourceDeck = sourceDeck
      const passiveToken = passiveFinish.token
      if (passivePausePromise) {
        await passivePausePromise.catch(() => {})
        if (params.dragStates[passiveDeck].token !== passiveToken) {
          return {
            sourceDeck,
            passiveDeck,
            sourceAnchorSec,
            passiveAnchorSec,
            passiveShouldResume: passiveFinish.shouldResume
          }
        }
      }
      await params.seekDeckNative(passiveDeck, passiveAnchorSec).catch(() => {})
      if (
        passiveFinish.shouldResume &&
        params.dragStates[passiveDeck].token === passiveToken &&
        !params.dragStates[passiveDeck].active
      ) {
        await params.resumeDeckPlaybackAfterSeek(passiveDeck).catch(() => {})
      }
      if (params.dragStates[passiveDeck].token === passiveToken) {
        params.syncDeckRenderState({ force: passiveDeck })
      }
      return {
        sourceDeck,
        passiveDeck,
        sourceAnchorSec,
        passiveAnchorSec,
        passiveShouldResume: passiveFinish.shouldResume
      }
    }

  return {
    resolveActiveWaveformDragSession,
    cancelPendingWaveformDragReleases,
    promoteActiveWaveformDragToLinked,
    demoteLinkedWaveformDragToSingle
  }
}
