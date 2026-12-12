import { watch } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type {
  HorizontalBrowseDeckKey,
  HorizontalBrowseTransportDeckSnapshot,
  HorizontalBrowseTransportSnapshot
} from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import type { HorizontalBrowseRenderSyncOptions } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseRenderSync'

type DeckKey = HorizontalBrowseDeckKey

type PlaybackStallState = {
  lastCurrentSec: number | null
  lastAudioCurrentSec: number | null
  lastRenderCurrentSec: number | null
  lastRenderedPlaybackSec: number
  stalledSinceMs: number
  recoveryInFlight: boolean
  lastRecoveryAtMs: number
}

type HorizontalBrowsePlaybackStallRecoveryParams = {
  nativeTransport: {
    state?: { auditionSuspended?: boolean; outputInterrupted?: boolean }
    preparePlayhead: (deck: DeckKey) => Promise<unknown>
    setPlaying: (deck: DeckKey, playing: boolean) => Promise<unknown>
    snapshot: (nowMs?: number) => Promise<HorizontalBrowseTransportSnapshot>
  }
  syncDeckRenderState: (input?: number | HorizontalBrowseRenderSyncOptions) => void
  resolveDeckSong: (deck: DeckKey) => ISongInfo | null
  resolveDeckPlaying: (deck: DeckKey) => boolean
  resolveDeckPendingPlay: (deck: DeckKey) => boolean
  resolveDeckActionToken?: (deck: DeckKey) => number
  resolveTransportDeckSnapshot: (deck: DeckKey) => HorizontalBrowseTransportDeckSnapshot
}

const WATCH_INTERVAL_MS = 250
const STALL_THRESHOLD_MS = 500
const RECOVERY_COOLDOWN_MS = 3000
const PROGRESS_EPSILON_SEC = 0.03

const isDeckAtTrackEnd = (snapshot: HorizontalBrowseTransportDeckSnapshot) => {
  const endSec =
    snapshot.effectiveDurationSec > 0 ? snapshot.effectiveDurationSec : snapshot.durationSec
  return Number.isFinite(endSec) && endSec > 0 && snapshot.currentSec >= endSec
}

const createDefaultPlaybackStallState = (): PlaybackStallState => ({
  lastCurrentSec: null,
  lastAudioCurrentSec: null,
  lastRenderCurrentSec: null,
  lastRenderedPlaybackSec: 0,
  stalledSinceMs: 0,
  recoveryInFlight: false,
  lastRecoveryAtMs: 0
})

export const createHorizontalBrowsePlaybackStallRecovery = (
  params: HorizontalBrowsePlaybackStallRecoveryParams
) => {
  const deckState: Record<DeckKey, PlaybackStallState> = {
    top: createDefaultPlaybackStallState(),
    bottom: createDefaultPlaybackStallState()
  }
  let watchTimer: number | null = null
  let disposed = false

  // 250ms 的巡检可能每次恰好落在 Loop 的同一相位。保留两次巡检间原生快照
  // 已经前进的证据，短于 30ms 的 Loop 也能判断；真正停住时仍走原有恢复流程。
  const stopLoopWatches = (['top', 'bottom'] as const).map((deck) =>
    watch(
      () => {
        const snapshot = params.resolveTransportDeckSnapshot(deck)
        return snapshot.loopActive && snapshot.playing ? snapshot.currentSec : null
      },
      (current, previous) => {
        if (current !== null && previous !== null && Math.abs(current - previous) > 0.000001) {
          deckState[deck].stalledSinceMs = 0
        }
      }
    )
  )

  const resetDeckWatch = (deck: DeckKey, snapshot: HorizontalBrowseTransportDeckSnapshot) => {
    const state = deckState[deck]
    state.lastCurrentSec = Number(snapshot.currentSec) || 0
    state.lastAudioCurrentSec = Number(snapshot.audioCurrentSec) || 0
    state.lastRenderCurrentSec = Number(snapshot.renderCurrentSec) || 0
    state.lastRenderedPlaybackSec = snapshot.renderedPlaybackSec
    state.stalledSinceMs = 0
  }

  const hasSnapshotProgressed = (
    state: PlaybackStallState,
    snapshot: HorizontalBrowseTransportDeckSnapshot
  ) => {
    const currentSec = Number(snapshot.currentSec) || 0
    const audioCurrentSec = Number(snapshot.audioCurrentSec) || 0
    const renderCurrentSec = Number(snapshot.renderCurrentSec) || 0
    const progressed =
      (snapshot.loopActive && state.lastRenderedPlaybackSec !== snapshot.renderedPlaybackSec) ||
      state.lastCurrentSec === null ||
      state.lastAudioCurrentSec === null ||
      state.lastRenderCurrentSec === null ||
      Math.abs(currentSec - state.lastCurrentSec) >= PROGRESS_EPSILON_SEC ||
      Math.abs(audioCurrentSec - state.lastAudioCurrentSec) >= PROGRESS_EPSILON_SEC ||
      Math.abs(renderCurrentSec - state.lastRenderCurrentSec) >= PROGRESS_EPSILON_SEC
    state.lastCurrentSec = currentSec
    state.lastAudioCurrentSec = audioCurrentSec
    state.lastRenderCurrentSec = renderCurrentSec
    state.lastRenderedPlaybackSec = snapshot.renderedPlaybackSec
    return progressed
  }

  const recoverDeck = (deck: DeckKey) => {
    const state = deckState[deck]
    if (state.recoveryInFlight) return
    const nowMs = performance.now()
    if (nowMs - state.lastRecoveryAtMs < RECOVERY_COOLDOWN_MS) return
    state.recoveryInFlight = true
    state.lastRecoveryAtMs = nowMs
    const action = params.resolveDeckActionToken?.(deck)
    const isCurrent = () =>
      !disposed &&
      action === params.resolveDeckActionToken?.(deck) &&
      !params.nativeTransport.state?.auditionSuspended &&
      !params.nativeTransport.state?.outputInterrupted &&
      !params.resolveDeckPendingPlay(deck) &&
      params.resolveTransportDeckSnapshot(deck).playing
    void (async () => {
      try {
        const freshTransportSnapshot = await params.nativeTransport.snapshot(performance.now())
        if (
          !isCurrent() ||
          freshTransportSnapshot.auditionSuspended ||
          freshTransportSnapshot.outputInterrupted
        )
          return
        const freshDeckSnapshot =
          deck === 'top' ? freshTransportSnapshot.top : freshTransportSnapshot.bottom
        if (
          !state.stalledSinceMs ||
          !freshDeckSnapshot.playing ||
          isDeckAtTrackEnd(freshDeckSnapshot) ||
          hasSnapshotProgressed(state, freshDeckSnapshot)
        ) {
          return
        }
        await params.nativeTransport.preparePlayhead(deck)
        if (!isCurrent() || !state.stalledSinceMs) return
        const latest = params.resolveTransportDeckSnapshot(deck)
        if (isDeckAtTrackEnd(latest) || hasSnapshotProgressed(state, latest)) return
        await params.nativeTransport.setPlaying(deck, true)
        if (!isCurrent()) return
        await params.nativeTransport.snapshot(performance.now()).catch(() => undefined)
        if (!isCurrent()) return
        params.syncDeckRenderState({ force: deck, forceRevision: true })
      } catch {
      } finally {
        state.recoveryInFlight = false
        if (!disposed) resetDeckWatch(deck, params.resolveTransportDeckSnapshot(deck))
      }
    })()
  }

  const inspectDeck = (deck: DeckKey) => {
    const snapshot = params.resolveTransportDeckSnapshot(deck)
    const song = params.resolveDeckSong(deck)
    const state = deckState[deck]
    const playRequested = snapshot.playing || params.resolveDeckPlaying(deck)
    const canInspect =
      playRequested &&
      !params.nativeTransport.state?.auditionSuspended &&
      !params.nativeTransport.state?.outputInterrupted &&
      !isDeckAtTrackEnd(snapshot) &&
      !!String(song?.filePath || '').trim() &&
      !params.resolveDeckPendingPlay(deck)
    if (!canInspect) {
      resetDeckWatch(deck, snapshot)
      return
    }
    if (hasSnapshotProgressed(state, snapshot)) {
      state.stalledSinceMs = 0
      return
    }
    const nowMs = performance.now()
    if (!state.stalledSinceMs) {
      state.stalledSinceMs = nowMs
      return
    }
    if (nowMs - state.stalledSinceMs < STALL_THRESHOLD_MS) return
    recoverDeck(deck)
  }

  const start = () => {
    if (watchTimer !== null) return
    watchTimer = window.setInterval(() => {
      inspectDeck('top')
      inspectDeck('bottom')
    }, WATCH_INTERVAL_MS)
  }

  const dispose = () => {
    disposed = true
    for (const stop of stopLoopWatches) stop()
    if (watchTimer !== null) {
      window.clearInterval(watchTimer)
      watchTimer = null
    }
  }

  start()

  return {
    dispose
  }
}
