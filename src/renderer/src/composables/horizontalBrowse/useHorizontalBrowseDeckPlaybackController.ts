import { onScopeDispose, reactive } from 'vue'
import type { ISongHotCue, ISongMemoryCue } from 'src/types/globals'
import type { HorizontalBrowseDeckKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import { sendHorizontalBrowseInteractionTrace } from '@renderer/composables/horizontalBrowse/horizontalBrowseInteractionTrace'
import { resolveSongCueTimelineDefinition } from '@shared/songCueTimeBasis'
import { createHorizontalBrowsePlaybackStallRecovery } from '@renderer/composables/horizontalBrowse/horizontalBrowsePlaybackStallRecovery'
import { handleHorizontalBrowseLinkedRawWaveformDragEnd } from '@renderer/composables/horizontalBrowse/horizontalBrowseLinkedRawWaveformDragEnd'
import {
  createDefaultDeckWaveformDragState,
  type DeckScrubPreviewRequest,
  type DeckSeekRequest,
  type DeckWaveformDragEndPayload,
  type DeckWaveformDragState,
  type DeckWaveformScrubPreviewPayload
} from '@renderer/composables/horizontalBrowse/horizontalBrowseDeckPlaybackState'
import {
  createHorizontalBrowseSyncedSeekPreparation,
  isSyncedSeekPlayheadReady
} from '@renderer/composables/horizontalBrowse/horizontalBrowseSyncedSeekPreparation'
import { resolveHorizontalBrowseBeatSyncDecks } from '@renderer/composables/horizontalBrowse/horizontalBrowseBeatSyncDecks'
import { startHorizontalBrowseBeatSyncRawWaveformDragRelease } from '@renderer/composables/horizontalBrowse/horizontalBrowseBeatSyncRawWaveformDragRelease'
import { shouldNotifyHorizontalBrowseAlignedDragReleaseSeek } from '@renderer/composables/horizontalBrowse/horizontalBrowseDragReleaseSeekIntent'
import type { UseHorizontalBrowseDeckPlaybackControllerParams } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckPlaybackControllerTypes'
import {
  normalizeLinkedDragVisualPlaybackRate,
  resolveHorizontalBrowseLinkedDragTargets
} from '@renderer/composables/horizontalBrowse/horizontalBrowseLinkedDragTargets'
import { resolveOtherHorizontalBrowseLinkedDeck } from '@renderer/composables/horizontalBrowse/horizontalBrowseLinkedDeckOrder'
import { createHorizontalBrowseSectionSeekPlayHandler } from '@renderer/composables/horizontalBrowse/horizontalBrowseSectionSeekPlay'
import { createHorizontalBrowseBeatJumpHandlers } from '@renderer/composables/horizontalBrowse/horizontalBrowseBeatJumpHandlers'
import { createHorizontalBrowseWaveformDragStart } from './horizontalBrowseWaveformDragStart'
import { createHorizontalBrowseWaveformDragLinkTransition } from './horizontalBrowseWaveformDragLinkTransition'
import { useHorizontalBrowsePlaybackToggle } from './useHorizontalBrowsePlaybackToggle'

type DeckKey = HorizontalBrowseDeckKey

const SYNCED_SEEK_PLAYHEAD_READY_TIMEOUT_MS = 1500
const SYNCED_SEEK_PLAYHEAD_READY_POLL_MS = 24
const SYNCED_SEEK_PREPARE_TIMEOUT_MS = 3000
const SYNCED_SEEK_PREPARE_MAX_ALIGNMENTS = 4
const DRAG_RELEASE_STABLE_FRAME_WAIT_MS = 120
const PLAYHEAD_READY_NEGATIVE_EPSILON_SEC = 0.0001

const clampNumber = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))
const resolveOtherDeck = resolveOtherHorizontalBrowseLinkedDeck

export const useHorizontalBrowseDeckPlaybackController = (
  params: UseHorizontalBrowseDeckPlaybackControllerParams
) => {
  const deckWaveformDragState = reactive<Record<DeckKey, DeckWaveformDragState>>({
    top: createDefaultDeckWaveformDragState(),
    bottom: createDefaultDeckWaveformDragState()
  })
  const deckSeekActionToken: Record<DeckKey, number> = {
    top: 0,
    bottom: 0
  }
  const deckSeekRunning: Record<DeckKey, boolean> = {
    top: false,
    bottom: false
  }
  const deckPendingSeekRequest: Record<DeckKey, DeckSeekRequest | null> = {
    top: null,
    bottom: null
  }
  const deckSeekResumeOnComplete: Record<DeckKey, boolean> = {
    top: false,
    bottom: false
  }
  const deckScrubPreviewInFlight: Record<DeckKey, boolean> = {
    top: false,
    bottom: false
  }
  const deckPendingScrubPreview: Record<DeckKey, DeckScrubPreviewRequest | null> = {
    top: null,
    bottom: null
  }

  const isDualTransportSyncActive = () =>
    Boolean(
      params.resolveDualTransportSyncEnabled?.() &&
      params.resolveDeckSong('top') &&
      params.resolveDeckSong('bottom')
    )

  const resolveActiveBeatSyncDecks = (deck: DeckKey) =>
    resolveHorizontalBrowseBeatSyncDecks({
      deck,
      hasDeckSong: (targetDeck) => Boolean(params.resolveDeckSong(targetDeck)),
      resolveTransportDeckSnapshot: params.resolveTransportDeckSnapshot
    })

  const resolveLinkedDragDelta = (deck: DeckKey, otherDeck: DeckKey, rawSourceTargetSec: number) =>
    resolveHorizontalBrowseLinkedDragTargets({
      deck,
      otherDeck,
      rawSourceTargetSec,
      sourceDragState: deckWaveformDragState[deck],
      otherDragState: deckWaveformDragState[otherDeck],
      resolveDeckDurationSeconds: params.resolveDeckDurationSeconds
    })

  const traceDeckAction = (deck: DeckKey, stage: string, payload?: Record<string, unknown>) => {
    const filePath = String(params.resolveDeckSong(deck)?.filePath || '').trim()
    sendHorizontalBrowseInteractionTrace(stage, {
      deck,
      filePath,
      ...payload
    })
  }

  const { resolveSyncedSeekPreparationState } = createHorizontalBrowseSyncedSeekPreparation({
    resolveDeckSong: params.resolveDeckSong,
    resolveDeckGridBpm: params.resolveDeckGridBpm,
    resolveTransportDeckSnapshot: params.resolveTransportDeckSnapshot
  })

  const canDeckExecuteImmediateTransportAction = (deck: DeckKey) =>
    Boolean(String(params.resolveDeckSong(deck)?.filePath || '').trim())

  const isDeckPlayheadReady = (deck: DeckKey) => {
    const snapshot = params.resolveTransportDeckSnapshot(deck)
    if (snapshot.playheadLoaded || snapshot.playingAudible) return true
    const currentSec = Number(snapshot.currentSec) || 0
    const renderCurrentSec = Number(snapshot.renderCurrentSec) || 0
    return (
      snapshot.loaded &&
      (currentSec < -PLAYHEAD_READY_NEGATIVE_EPSILON_SEC ||
        renderCurrentSec < -PLAYHEAD_READY_NEGATIVE_EPSILON_SEC)
    )
  }

  const prepareDeckPlayheadIfNeeded = async (deck: DeckKey) => {
    const snapshot = params.resolveTransportDeckSnapshot(deck)
    if (
      snapshot.playheadLoaded ||
      snapshot.playingAudible ||
      !canDeckExecuteImmediateTransportAction(deck)
    ) {
      return
    }
    await params.nativeTransport.preparePlayhead(deck).catch(() => undefined)
  }

  const prepareDeckStableFrameForAnchor = (
    deck: DeckKey,
    seconds: number,
    options?: { timeoutMs?: number }
  ) =>
    params.prepareDeckStableFrameForAnchor?.(deck, seconds, options).catch(() => false) ??
    Promise.resolve(false)

  const resumeDeckPlaybackAfterSeek = async (deck: DeckKey) => {
    const seekToken = deckSeekActionToken[deck]
    const dragToken = deckWaveformDragState[deck].token
    await prepareDeckPlayheadIfNeeded(deck)
    if (deckSeekActionToken[deck] !== seekToken || deckWaveformDragState[deck].token !== dragToken)
      return
    params.startDeckRenderPlaybackClock(deck, params.resolveDeckRenderCurrentSeconds(deck))
    await params.nativeTransport.setPlaying(deck, true)
  }

  const cancelDeckSeek = (deck: DeckKey, stopDragResume = false) => {
    deckSeekActionToken[deck] += 1
    deckPendingSeekRequest[deck] = null
    deckSeekResumeOnComplete[deck] = false
    const drag = deckWaveformDragState[deck]
    if (stopDragResume) drag.resumeOnRelease = false
    if (!drag.active) drag.token += 1
  }

  const {
    deckPendingPlayOnLoad,
    deckPendingPlayVisible,
    handleDeckPlayPauseToggle,
    pauseAllDeckPlayback,
    maybeResumePendingPlay,
    cancelDeckPlaybackWork,
    cancelPendingPlay
  } = useHorizontalBrowsePlaybackToggle({
    params,
    dragStates: deckWaveformDragState,
    isLinked: isDualTransportSyncActive,
    isDeckPlayheadReady,
    prepareDeckPlayheadIfNeeded,
    cancelDeckSeek,
    traceDeckAction
  })

  const resolveDeckActionToken = (deck: DeckKey) => deckSeekActionToken[deck]
  const playbackStallRecovery = createHorizontalBrowsePlaybackStallRecovery({
    nativeTransport: params.nativeTransport,
    syncDeckRenderState: params.syncDeckRenderState,
    resolveDeckSong: params.resolveDeckSong,
    resolveDeckPlaying: params.resolveDeckPlaying,
    resolveDeckActionToken,
    resolveDeckPendingPlay: (deck) => deckPendingPlayOnLoad[deck],
    resolveTransportDeckSnapshot: params.resolveTransportDeckSnapshot
  })

  onScopeDispose(() => {
    playbackStallRecovery.dispose()
  })

  const clampDeckTimelineSeconds = (deck: DeckKey, seconds: number) => {
    const numeric = Number(seconds)
    if (!Number.isFinite(numeric)) return 0
    const duration = params.resolveDeckDurationSeconds(deck)
    return duration > 0 ? Math.min(numeric, duration) : numeric
  }

  const isSyncedSeekTokenCurrent = (deck: DeckKey, token: number, _source: string) =>
    deckSeekActionToken[deck] === token

  const waitForSyncedSeekPlayheadReady = async (
    deck: DeckKey,
    token: number,
    source: string,
    timeoutMs = SYNCED_SEEK_PLAYHEAD_READY_TIMEOUT_MS
  ) => {
    const startedAt = performance.now()
    let lastSnapshot = params.resolveTransportDeckSnapshot(deck)
    const isPlayheadReady = () => isSyncedSeekPlayheadReady(lastSnapshot)
    if (isPlayheadReady()) return true
    while (performance.now() - startedAt < timeoutMs) {
      if (!isSyncedSeekTokenCurrent(deck, token, source)) {
        return false
      }
      await wait(SYNCED_SEEK_PLAYHEAD_READY_POLL_MS)
      if (!isSyncedSeekTokenCurrent(deck, token, source)) return false
      await params.nativeTransport.snapshot(performance.now()).catch(() => undefined)
      if (!isSyncedSeekTokenCurrent(deck, token, source)) return false
      lastSnapshot = params.resolveTransportDeckSnapshot(deck)
      if (isPlayheadReady()) {
        return true
      }
    }
    return isPlayheadReady()
  }

  const prepareSyncedSeekBeforeResume = async (
    deck: DeckKey,
    token: number,
    source: string,
    requestedSec: number
  ) => {
    const startedAt = performance.now()
    let anchorSec = Number(requestedSec) || 0

    for (
      let alignmentAttempt = 1;
      alignmentAttempt <= SYNCED_SEEK_PREPARE_MAX_ALIGNMENTS;
      alignmentAttempt += 1
    ) {
      if (!isSyncedSeekTokenCurrent(deck, token, source)) {
        return null
      }

      await params.nativeTransport.alignToLeader(deck, anchorSec)
      if (!isSyncedSeekTokenCurrent(deck, token, source)) return null
      params.syncDeckRenderState({ force: 'all' })

      let prepareState = resolveSyncedSeekPreparationState(deck)
      let alignedSec = Number(prepareState.snapshot.currentSec) || 0
      params.notifyDeckSeekIntent(deck, alignedSec)

      if (!isSyncedSeekTokenCurrent(deck, token, source)) {
        return null
      }

      if (!prepareState.playheadReady) {
        if (alignedSec < 0) await prepareDeckPlayheadIfNeeded(deck)
        if (!isSyncedSeekTokenCurrent(deck, token, source)) return null
        const remainingTimeoutMs = SYNCED_SEEK_PREPARE_TIMEOUT_MS - (performance.now() - startedAt)
        if (remainingTimeoutMs <= 0) break

        const playheadReady = await waitForSyncedSeekPlayheadReady(
          deck,
          token,
          source,
          Math.max(SYNCED_SEEK_PLAYHEAD_READY_POLL_MS, remainingTimeoutMs)
        )
        if (!playheadReady) {
          return null
        }

        await params.nativeTransport.snapshot(performance.now()).catch(() => undefined)
        if (!isSyncedSeekTokenCurrent(deck, token, source)) return null
        params.syncDeckRenderState({ force: 'all' })
        prepareState = resolveSyncedSeekPreparationState(deck)
        alignedSec = Number(prepareState.snapshot.currentSec) || 0
        params.notifyDeckSeekIntent(deck, alignedSec)
      }

      if (!isSyncedSeekTokenCurrent(deck, token, source)) {
        return null
      }

      if (prepareState.ready) {
        return alignedSec
      }

      if (performance.now() - startedAt >= SYNCED_SEEK_PREPARE_TIMEOUT_MS) {
        break
      }

      anchorSec = alignedSec
    }

    return null
  }

  const runLatestDeckSeekRequest = (deck: DeckKey) => {
    if (deckSeekRunning[deck]) return
    deckSeekRunning[deck] = true

    void (async () => {
      while (deckPendingSeekRequest[deck]) {
        const request = deckPendingSeekRequest[deck]
        deckPendingSeekRequest[deck] = null

        if (!request) continue

        const { token, seconds: targetSec, source, alignToLeader } = request

        try {
          const shouldPauseForSyncedSeek =
            deckSeekResumeOnComplete[deck] &&
            params.resolveTransportDeckSnapshot(deck).syncEnabled &&
            !params.isDeckLoopActive(deck)

          if (shouldPauseForSyncedSeek && params.resolveDeckPlaying(deck)) {
            await params.nativeTransport.setPlaying(deck, false)

            if (deckSeekActionToken[deck] !== token) {
              continue
            }
          }

          if (alignToLeader) {
            const preparedSec = await prepareSyncedSeekBeforeResume(deck, token, source, targetSec)
            if (deckSeekActionToken[deck] !== token) {
              continue
            }
            if (preparedSec === null) {
              deckSeekResumeOnComplete[deck] = false
              continue
            }
          } else {
            await params.nativeTransport.seek(deck, targetSec)
          }

          if (deckSeekActionToken[deck] !== token) {
            continue
          }

          if (
            !alignToLeader &&
            shouldPauseForSyncedSeek &&
            params.resolveTransportDeckSnapshot(deck).syncEnabled &&
            !params.isDeckLoopActive(deck)
          ) {
            await params.nativeTransport.beatsync(deck)

            if (deckSeekActionToken[deck] !== token) {
              continue
            }
          }

          if (deckSeekResumeOnComplete[deck]) {
            await resumeDeckPlaybackAfterSeek(deck)

            if (deckSeekActionToken[deck] !== token) {
              continue
            }
          }

          if (deckSeekActionToken[deck] !== token) {
            continue
          }

          params.syncDeckRenderState({ force: alignToLeader ? 'all' : deck })
          deckSeekResumeOnComplete[deck] = false
        } catch {
          if (deckSeekActionToken[deck] === token) {
            if (deckSeekResumeOnComplete[deck] && !params.resolveDeckPlaying(deck)) {
              try {
                await params.nativeTransport.setPlaying(deck, true)
              } catch {}
            }
            if (deckSeekActionToken[deck] === token) deckSeekResumeOnComplete[deck] = false
          }
        }
      }
    })().finally(() => {
      deckSeekRunning[deck] = false
      if (deckPendingSeekRequest[deck]) {
        runLatestDeckSeekRequest(deck)
      }
    })
  }

  const startWaveformDrag = createHorizontalBrowseWaveformDragStart({
    ...params,
    dragStates: deckWaveformDragState,
    isLinked: isDualTransportSyncActive,
    clampTimelineSeconds: clampDeckTimelineSeconds
  })

  const handleDeckRawWaveformDragStart = (deck: DeckKey) => {
    if (deckWaveformDragState[deck].active) return
    cancelDeckPlaybackWork(deck)
    if (isDualTransportSyncActive()) cancelDeckPlaybackWork(resolveOtherDeck(deck))
    startWaveformDrag(deck)
  }

  const runLatestDeckScrubPreviewRequest = (deck: DeckKey) => {
    if (deckScrubPreviewInFlight[deck]) return
    const request = deckPendingScrubPreview[deck]
    deckPendingScrubPreview[deck] = null
    if (!request) return
    if (
      request.active &&
      (!deckWaveformDragState[deck].active || deckWaveformDragState[deck].token !== request.token)
    ) {
      runLatestDeckScrubPreviewRequest(deck)
      return
    }

    deckScrubPreviewInFlight[deck] = true
    void params.nativeTransport
      .setScrubPreview(deck, request.active, request.anchorSec, request.playbackRate)
      .catch(() => {})
      .finally(() => {
        deckScrubPreviewInFlight[deck] = false
        if (deckPendingScrubPreview[deck]) {
          runLatestDeckScrubPreviewRequest(deck)
        }
      })
  }

  const queueDeckScrubPreviewRequest = (deck: DeckKey, request: DeckScrubPreviewRequest) => {
    deckPendingScrubPreview[deck] = request
    runLatestDeckScrubPreviewRequest(deck)
  }

  const finishDeckWaveformDragState = (deck: DeckKey, targetSec: number) => {
    const dragState = deckWaveformDragState[deck]
    const result = {
      wasActive: dragState.active,
      shouldResume: dragState.resumeOnRelease,
      pausePromise: dragState.pausePromise,
      token: dragState.token + 1
    }
    dragState.active = false
    dragState.sourceDeck = null
    dragState.resumeOnRelease = false
    dragState.pausePromise = null
    dragState.startAnchorSec = 0
    dragState.anchorSec = targetSec
    dragState.visualPlaybackRate = 1
    dragState.token = result.token
    queueDeckScrubPreviewRequest(deck, {
      token: result.token,
      active: false,
      anchorSec: targetSec,
      playbackRate: 0
    })
    return result
  }

  const handleDeckRawWaveformScrubPreview = (
    deck: DeckKey,
    payload: DeckWaveformScrubPreviewPayload
  ) => {
    const dragState = deckWaveformDragState[deck]
    if (!dragState.active) return
    const rawAnchorSec = Number(payload.anchorSec) || 0
    const otherDeck = resolveOtherDeck(deck)
    const otherDragState = deckWaveformDragState[otherDeck]
    const linkedDelta =
      isDualTransportSyncActive() && otherDragState.active
        ? resolveLinkedDragDelta(deck, otherDeck, rawAnchorSec)
        : null
    const anchorSec = linkedDelta?.sourceTargetSec ?? clampDeckTimelineSeconds(deck, rawAnchorSec)
    const sourcePlaybackRate = Number(payload.playbackRate) || 0
    dragState.anchorSec = anchorSec
    queueDeckScrubPreviewRequest(deck, {
      token: dragState.token,
      active: true,
      anchorSec,
      playbackRate: linkedDelta && linkedDelta.sourceBoundary !== 'none' ? 0 : sourcePlaybackRate
    })
    if (!linkedDelta) return
    const otherAnchorSec = linkedDelta.otherTargetSec
    otherDragState.anchorSec = otherAnchorSec
    params.holdDeckRenderCurrentSeconds(otherDeck, otherAnchorSec)
    queueDeckScrubPreviewRequest(otherDeck, {
      token: otherDragState.token,
      active: true,
      anchorSec: otherAnchorSec,
      playbackRate:
        linkedDelta.otherBoundary !== 'none' ? 0 : sourcePlaybackRate * linkedDelta.deltaScale
    })
  }

  const handleLinkedRawWaveformDragEnd = (deck: DeckKey, payload: DeckWaveformDragEndPayload) => {
    return handleHorizontalBrowseLinkedRawWaveformDragEnd({
      deck,
      payload,
      resolveOtherDeck,
      resolveDeckDragState: (targetDeck) => deckWaveformDragState[targetDeck],
      resolveDeckLeader: (targetDeck) => params.resolveTransportDeckSnapshot(targetDeck).leader,
      resolveLinkedDragDelta,
      finishDeckWaveformDragState,
      notifyDeckSeekIntent: params.notifyDeckSeekIntent,
      setLeader: params.nativeTransport.setLeader,
      alignToLeader: params.nativeTransport.alignToLeader,
      resolveTransportDeckSnapshot: params.resolveTransportDeckSnapshot,
      commitLinkedGridVisualTransaction: params.commitLinkedGridVisualTransaction,
      prepareDeckPlayheadIfNeeded,
      startDeckRenderPlaybackClock: params.startDeckRenderPlaybackClock,
      commitDeckStatesToNative: params.commitDeckStatesToNative,
      resumeDeckPlaybackAfterSeek,
      syncDeckRenderState: params.syncDeckRenderState,
      canDeckExecuteImmediateTransportAction
    })
  }

  const handleDeckRawWaveformDragEnd = (deck: DeckKey, payload: DeckWaveformDragEndPayload) => {
    params.touchDeckInteraction(deck)
    if (isDualTransportSyncActive() && handleLinkedRawWaveformDragEnd(deck, payload)) {
      return
    }
    const dragState = deckWaveformDragState[deck]
    const shouldResume = dragState.resumeOnRelease
    const pausePromise = dragState.pausePromise
    const startAnchorSec = dragState.startAnchorSec
    dragState.active = false
    dragState.sourceDeck = null
    dragState.resumeOnRelease = false
    dragState.pausePromise = null
    dragState.startAnchorSec = 0
    dragState.token += 1

    const token = dragState.token
    const rawTargetSec = clampDeckTimelineSeconds(deck, Number(payload.anchorSec) || 0)
    const targetSec = shouldResume ? rawTargetSec : Math.max(0, rawTargetSec)
    queueDeckScrubPreviewRequest(deck, {
      token,
      active: false,
      anchorSec: targetSec,
      playbackRate: 0
    })
    if (!payload?.committed) {
      params.notifyDeckSeekIntent(deck, startAnchorSec)
      if (shouldResume && canDeckExecuteImmediateTransportAction(deck)) {
        void (async () => {
          await pausePromise
          if (deckWaveformDragState[deck].token !== token) return
          await resumeDeckPlaybackAfterSeek(deck)
        })().catch(() => {
          if (deckWaveformDragState[deck].token === token) {
            params.syncDeckRenderState({ force: deck })
          }
        })
      } else {
        params.syncDeckRenderState({ force: deck })
      }
      return
    }

    // 未联结时，暂停轨按松手位置精确定位（包括曲头 0 秒），等下一次起播再对拍。
    const initialActiveSyncDecks = shouldResume ? resolveActiveBeatSyncDecks(deck) : null
    const beatSyncDragRelease = startHorizontalBrowseBeatSyncRawWaveformDragRelease({
      deck,
      targetSec,
      token,
      shouldResume,
      pausePromise,
      activeSyncDecks: initialActiveSyncDecks,
      resolveDeckWaveformDragToken: (targetDeck) => deckWaveformDragState[targetDeck].token,
      resolveTransportDeckSnapshot: params.resolveTransportDeckSnapshot,
      setLeader: params.nativeTransport.setLeader,
      setSyncEnabled: params.nativeTransport.setSyncEnabled,
      alignToLeader: params.nativeTransport.alignToLeader,
      syncDeckRenderState: params.syncDeckRenderState,
      resumeDeckPlaybackAfterSeek,
      beginLinkedGridVisualTransaction: params.beginLinkedGridVisualTransaction,
      commitLinkedGridVisualTransaction: params.commitLinkedGridVisualTransaction,
      cancelLinkedGridVisualTransaction: params.cancelLinkedGridVisualTransaction
    })
    if (beatSyncDragRelease) {
      void beatSyncDragRelease.catch(() => {})
      return
    }

    if (!initialActiveSyncDecks) {
      params.notifyDeckSeekIntent(deck, targetSec)
    }
    void (async () => {
      if (pausePromise) {
        await pausePromise
        if (deckWaveformDragState[deck].token !== token) {
          return
        }
      }
      if (initialActiveSyncDecks) {
        if (initialActiveSyncDecks.leader === deck) {
          await params.nativeTransport.setLeader(initialActiveSyncDecks.follower)
          if (deckWaveformDragState[deck].token !== token) return
        }
        await params.nativeTransport.alignToLeader(deck, targetSec, false)
      } else {
        await params.nativeTransport.seek(deck, targetSec)
      }
      if (deckWaveformDragState[deck].token !== token) {
        return
      }
      const alignedSnapshot = params.resolveTransportDeckSnapshot(deck)
      const alignedTargetSec = Number.isFinite(Number(alignedSnapshot.currentSec))
        ? Number(alignedSnapshot.currentSec)
        : targetSec
      if (shouldNotifyHorizontalBrowseAlignedDragReleaseSeek(targetSec, alignedTargetSec)) {
        params.notifyDeckSeekIntent(deck, alignedTargetSec)
      }
      if (shouldResume) {
        await prepareDeckStableFrameForAnchor(deck, alignedTargetSec, {
          timeoutMs: DRAG_RELEASE_STABLE_FRAME_WAIT_MS
        })
        if (deckWaveformDragState[deck].token !== token) {
          return
        }
        await resumeDeckPlaybackAfterSeek(deck)
        if (deckWaveformDragState[deck].token !== token) {
          return
        }
      }
      const activeSyncDecks = shouldResume && resolveActiveBeatSyncDecks(deck)
      params.syncDeckRenderState({ force: activeSyncDecks ? 'all' : deck })
    })().catch(() => {})
  }

  const resolveEffectiveDuration = (deck: DeckKey) => {
    const effective = params.resolveTransportDeckSnapshot(deck).effectiveDurationSec
    return effective > 0 ? effective : params.resolveDeckDurationSeconds(deck)
  }

  const seekLinkedDecksToSeconds = (deck: DeckKey, seconds: number, source: string) => {
    const otherDeck = resolveOtherDeck(deck)
    const durationSeconds = resolveEffectiveDuration(deck)
    const nextSeconds = clampNumber(
      Number(seconds) || 0,
      0,
      durationSeconds > 0 ? durationSeconds : Number.MAX_SAFE_INTEGER
    )
    const currentSeconds = params.resolveDeckCurrentSeconds(deck)
    const otherCurrentSeconds = params.resolveDeckCurrentSeconds(otherDeck)
    const otherDurationSeconds = resolveEffectiveDuration(otherDeck)
    const sourceVisualPlaybackRate = normalizeLinkedDragVisualPlaybackRate(
      params.resolveTransportDeckSnapshot(deck).playbackRate
    )
    const otherVisualPlaybackRate = normalizeLinkedDragVisualPlaybackRate(
      params.resolveTransportDeckSnapshot(otherDeck).playbackRate
    )
    const deltaScale = otherVisualPlaybackRate / sourceVisualPlaybackRate
    const sourceDeltaSec = nextSeconds - currentSeconds
    const expectedOtherDeltaSec = sourceDeltaSec * deltaScale
    const rawOtherSeconds = otherCurrentSeconds + expectedOtherDeltaSec
    const otherBoundaryExceeded =
      (otherDurationSeconds > 0 && rawOtherSeconds > otherDurationSeconds) || rawOtherSeconds < 0
    const sourceAtEnd = durationSeconds > 0 && nextSeconds >= durationSeconds
    const otherSeconds = clampNumber(
      rawOtherSeconds,
      0,
      otherDurationSeconds > 0 ? otherDurationSeconds : Number.MAX_SAFE_INTEGER
    )
    cancelDeckPlaybackWork(deck)
    cancelDeckPlaybackWork(otherDeck)
    const sourceToken = deckSeekActionToken[deck]
    const otherToken = deckSeekActionToken[otherDeck]
    const isCurrent = () =>
      deckSeekActionToken[deck] === sourceToken && deckSeekActionToken[otherDeck] === otherToken
    const sourceReturning = params.replacePendingCueSeek?.(deck)
    const otherReturning = params.replacePendingCueSeek?.(otherDeck)
    const shouldResume =
      (!sourceReturning && params.resolveDeckPlaying(deck)) ||
      (!otherReturning && params.resolveDeckPlaying(otherDeck))

    traceDeckAction(deck, 'seek:intent', {
      source,
      seconds: nextSeconds,
      linked: true
    })
    params.notifyDeckSeekIntent(deck, nextSeconds)
    params.notifyDeckSeekIntent(otherDeck, otherSeconds)

    void (async () => {
      await Promise.all([
        params.nativeTransport.seek(deck, nextSeconds),
        params.nativeTransport.seek(otherDeck, otherSeconds)
      ])
      if (!isCurrent()) return

      if (otherBoundaryExceeded) {
        // 曲尾快照可能已经触发自动解联，仍要完成本次越界跳转的停播。
        if (isDualTransportSyncActive()) params.deactivateDualTransportSync?.()
        if (shouldResume && !sourceAtEnd) {
          await resumeDeckPlaybackAfterSeek(deck)
        }
        if (!isCurrent()) return
        await params.nativeTransport.setPlaying(otherDeck, false)
        if (!isCurrent()) return
        params.syncDeckRenderState({ force: 'all' })
        return
      }

      if (!isDualTransportSyncActive()) return
      if (shouldResume) {
        await Promise.all([
          prepareDeckPlayheadIfNeeded(deck),
          prepareDeckPlayheadIfNeeded(otherDeck)
        ])
        if (!isCurrent() || !isDualTransportSyncActive()) return
        params.startDeckRenderPlaybackClock(deck, params.resolveDeckRenderCurrentSeconds(deck))
        params.startDeckRenderPlaybackClock(
          otherDeck,
          params.resolveDeckRenderCurrentSeconds(otherDeck)
        )
        await Promise.all([
          params.nativeTransport.setPlaying(deck, true),
          params.nativeTransport.setPlaying(otherDeck, true)
        ])
      }
      if (!isCurrent() || !isDualTransportSyncActive()) return
      params.syncDeckRenderState({ force: 'all' })
    })().catch(() => {
      if (isCurrent() && isDualTransportSyncActive() && shouldResume && !otherBoundaryExceeded) {
        void params.nativeTransport.setPlaying(deck, true).catch(() => undefined)
        void params.nativeTransport.setPlaying(otherDeck, true).catch(() => undefined)
      }
    })
  }

  const seekDeckToSeconds = (deck: DeckKey, seconds: number, source: string) => {
    params.touchDeckInteraction(deck)
    if (isDualTransportSyncActive()) {
      params.touchDeckInteraction(resolveOtherDeck(deck))
      seekLinkedDecksToSeconds(deck, seconds, source)
      return
    }
    cancelPendingPlay(deck)
    if (!deckWaveformDragState[deck].active) deckWaveformDragState[deck].token += 1
    const durationSeconds = params.resolveDeckDurationSeconds(deck)
    const nextSeconds = clampNumber(
      Number(seconds) || 0,
      0,
      durationSeconds > 0 ? durationSeconds : Number.MAX_SAFE_INTEGER
    )
    const token = deckSeekActionToken[deck] + 1
    deckSeekActionToken[deck] = token
    const playing = !params.replacePendingCueSeek?.(deck) && params.resolveDeckPlaying(deck)
    deckSeekResumeOnComplete[deck] = deckSeekResumeOnComplete[deck] || playing
    const snapshot = params.resolveTransportDeckSnapshot(deck)
    const alignToLeader =
      source === 'overview-or-playhead' &&
      playing &&
      snapshot.syncEnabled &&
      !snapshot.leader &&
      !params.isDeckLoopActive(deck)

    traceDeckAction(deck, 'seek:intent', {
      source,
      seconds: nextSeconds
    })
    if (!alignToLeader) {
      params.notifyDeckSeekIntent(deck, nextSeconds)
    }
    deckPendingSeekRequest[deck] = { token, seconds: nextSeconds, source, alignToLeader }
    runLatestDeckSeekRequest(deck)
  }

  const handleDeckPlayheadSeek = (deck: DeckKey, seconds: number) =>
    seekDeckToSeconds(deck, seconds, 'overview-or-playhead')

  const seekSection = createHorizontalBrowseSectionSeekPlayHandler({
    params,
    deckSeekActionToken,
    deckSeekResumeOnComplete,
    clampDeckTimelineSeconds,
    prepareDeckPlayheadIfNeeded,
    traceDeckAction
  })

  const handleDeckSectionSeekPlay = (deck: DeckKey, seconds: number) => {
    cancelDeckPlaybackWork(deck)
    params.replacePendingCueSeek?.(deck)
    seekSection(deck, seconds)
  }

  const { handleDeckBarJump, handleDeckPhraseJump, handleDeckBeatJump } =
    createHorizontalBrowseBeatJumpHandlers({
      resolveDeckGridBpm: params.resolveDeckGridBpm,
      resolveDeckCurrentSeconds: params.resolveDeckCurrentSeconds,
      resolveDeckDurationSeconds: params.resolveDeckDurationSeconds,
      resolveDeckSong: params.resolveDeckSong,
      seekDeckToSeconds
    })

  const recallStoredCue = async (
    deck: DeckKey,
    cue: Pick<ISongMemoryCue, 'sec' | 'isLoop' | 'loopEndSec' | 'source'>,
    play: boolean
  ) => {
    params.touchDeckInteraction(deck)
    if (isDualTransportSyncActive()) {
      params.deactivateDualTransportSync?.()
    }
    cancelDeckPlaybackWork(deck)
    const token = deckSeekActionToken[deck]
    const isCurrent = () => deckSeekActionToken[deck] === token
    try {
      const pendingReturn = params.resolvePendingCueReturn?.(deck)
      if (pendingReturn) {
        await pendingReturn
        if (!isCurrent()) return
      }
      const loopRange = await params.applyDeckStoredCueDefinition(deck, cue, isCurrent)
      if (!isCurrent()) return
      if (!play) {
        await params.nativeTransport.setPlaying(deck, false)
        if (!isCurrent()) return
      }
      const targetSec =
        resolveSongCueTimelineDefinition(cue, params.resolveDeckSong(deck)?.timeBasisOffsetMs)
          ?.sec ?? Math.max(0, Number(cue?.sec) || 0)
      params.notifyDeckSeekIntent(deck, targetSec)
      await params.nativeTransport.seek(deck, targetSec)
      if (!isCurrent()) return
      if (play) {
        await prepareDeckPlayheadIfNeeded(deck)
        if (!isCurrent()) return
        let startClockSec = targetSec
        if (params.resolveTransportDeckSnapshot(deck).syncEnabled && !loopRange) {
          await params.commitDeckStatesToNative()
          if (!isCurrent()) return
          await params.nativeTransport.beatsync(deck)
          if (!isCurrent()) return
          const snapshot = params.resolveTransportDeckSnapshot(deck)
          const syncedSec = Number(snapshot.renderCurrentSec ?? snapshot.currentSec)
          if (Number.isFinite(syncedSec)) startClockSec = syncedSec
        }
        params.startDeckRenderPlaybackClock(deck, startClockSec)
        await params.nativeTransport.setPlaying(deck, true)
        if (!isCurrent()) return
      }
      params.syncDeckRenderState({ force: deck })
    } catch (error) {
      if (isCurrent()) {
        console.error('[horizontal-browse] recall stored cue failed', error)
        params.syncDeckRenderState({ force: deck })
      }
    }
  }

  const handleDeckMemoryCueRecall = (
    deck: DeckKey,
    cue: Pick<ISongMemoryCue, 'sec' | 'isLoop' | 'loopEndSec' | 'source'>
  ) => recallStoredCue(deck, cue, false)

  const handleDeckHotCueRecall = (
    deck: DeckKey,
    cue: Pick<ISongHotCue, 'sec' | 'isLoop' | 'loopEndSec' | 'source'>
  ) => recallStoredCue(deck, cue, true)

  const resolveDeckWaveformDragAnchorSec = (deck: DeckKey): number | null => {
    const dragState = deckWaveformDragState[deck]
    return dragState.active ? dragState.anchorSec : null
  }

  const commitDeckWaveformDragCuePlacement = (deck: DeckKey, cueSec: number): boolean => {
    const dragState = deckWaveformDragState[deck]
    if (!dragState.active || dragState.cueCommittedDuringDrag) return false
    dragState.anchorSec = clampDeckTimelineSeconds(deck, cueSec)
    dragState.cueCommittedDuringDrag = true
    return true
  }

  const {
    resolveActiveWaveformDragSession,
    cancelPendingWaveformDragReleases,
    promoteActiveWaveformDragToLinked,
    demoteLinkedWaveformDragToSingle
  } = createHorizontalBrowseWaveformDragLinkTransition({
    dragStates: deckWaveformDragState,
    resolveTransportDeckSnapshot: params.resolveTransportDeckSnapshot,
    holdDeckRenderCurrentSeconds: params.holdDeckRenderCurrentSeconds,
    finishDeckWaveformDragState,
    seekDeckNative: params.nativeTransport.seek,
    resumeDeckPlaybackAfterSeek,
    syncDeckRenderState: params.syncDeckRenderState
  })

  return {
    deckPendingPlayOnLoad,
    deckPendingPlayVisible,
    cancelDeckPlaybackWork,
    resolveDeckActionToken,
    isDeckWaveformDragging: (deck: DeckKey) => deckWaveformDragState[deck].active,
    resolveDeckDragPlayback: (deck: DeckKey) =>
      deckWaveformDragState[deck].active ? deckWaveformDragState[deck].resumeOnRelease : null,
    resolveDeckWaveformDragAnchorSec,
    resolveActiveWaveformDragSession,
    cancelPendingWaveformDragReleases,
    promoteActiveWaveformDragToLinked,
    demoteLinkedWaveformDragToSingle,
    commitDeckWaveformDragCuePlacement,
    handleDeckRawWaveformDragStart,
    handleDeckRawWaveformScrubPreview,
    handleDeckRawWaveformDragEnd,
    handleDeckPlayheadSeek,
    handleDeckSectionSeekPlay,
    handleDeckBarJump,
    handleDeckPhraseJump,
    handleDeckBeatJump,
    handleDeckMemoryCueRecall,
    handleDeckHotCueRecall,
    handleDeckPlayPauseToggle,
    pauseAllDeckPlayback,
    maybeResumePendingPlay
  }
}
