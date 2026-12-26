import { onScopeDispose, reactive, watch } from 'vue'
import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import type { HorizontalBrowseDeckKey as DeckKey } from '@shared/horizontalBrowseTransport'
import {
  beginHorizontalBrowseDeckAction,
  resolveHorizontalBrowseDeckActionElapsedMs
} from '@renderer/composables/horizontalBrowse/horizontalBrowseInteractionTimeline'
import { startHorizontalBrowseUserTiming } from '@renderer/composables/horizontalBrowse/horizontalBrowseUserTiming'
import { queueHorizontalBrowseDeckAnalysis } from '@renderer/composables/horizontalBrowse/horizontalBrowseExternalDjAnalysis'
import {
  resolveHorizontalBrowseLinkedDeckPlaybackOrder,
  resolveOtherHorizontalBrowseLinkedDeck
} from './horizontalBrowseLinkedDeckOrder'
import { pauseHorizontalBrowseLinkedPlayback } from './horizontalBrowseWaveformDragStart'
import type { DeckWaveformDragState } from './horizontalBrowseDeckPlaybackState'
import type { UseHorizontalBrowseDeckPlaybackControllerParams } from './useHorizontalBrowseDeckPlaybackControllerTypes'

const PENDING_PLAY_VISIBLE_DELAY_MS = 250

type ToggleOptions = {
  params: UseHorizontalBrowseDeckPlaybackControllerParams
  dragStates: Record<DeckKey, DeckWaveformDragState>
  resolveDeckActionToken: (deck: DeckKey) => number
  isLinked: () => boolean
  isDeckPlayheadReady: (deck: DeckKey) => boolean
  prepareDeckPlayheadIfNeeded: (deck: DeckKey) => Promise<void>
  cancelDeckSeek: (deck: DeckKey, stopDragResume?: boolean) => void
  traceDeckAction: (deck: DeckKey, stage: string, payload?: Record<string, unknown>) => void
}

type PlayRequest = {
  source: DeckKey
  decks: DeckKey[]
  syncReference?: { deck: DeckKey; token: number; seconds: number }
  waiting: boolean
  isCurrent: () => boolean
}

export const useHorizontalBrowsePlaybackToggle = ({
  params,
  dragStates,
  resolveDeckActionToken,
  isLinked,
  isDeckPlayheadReady,
  prepareDeckPlayheadIfNeeded,
  cancelDeckSeek,
  traceDeckAction
}: ToggleOptions) => {
  const deckPendingPlayOnLoad = reactive<Record<DeckKey, boolean>>({
    top: false,
    bottom: false
  })
  const deckPendingPlayVisible = reactive<Record<DeckKey, boolean>>({
    top: false,
    bottom: false
  })
  const deckPendingPlayVisibleTimers: Record<DeckKey, number | null> = {
    top: null,
    bottom: null
  }
  const clearPendingPlayVisibleTimer = (deck: DeckKey) => {
    const timer = deckPendingPlayVisibleTimers[deck]
    if (timer !== null) {
      window.clearTimeout(timer)
      deckPendingPlayVisibleTimers[deck] = null
    }
  }

  const syncPendingPlayVisible = (deck: DeckKey, pending: boolean) => {
    clearPendingPlayVisibleTimer(deck)
    if (!pending) {
      deckPendingPlayVisible[deck] = false
      return
    }
    deckPendingPlayVisibleTimers[deck] = window.setTimeout(() => {
      deckPendingPlayVisibleTimers[deck] = null
      deckPendingPlayVisible[deck] = deckPendingPlayOnLoad[deck]
    }, PENDING_PLAY_VISIBLE_DELAY_MS)
  }

  const requests: Record<DeckKey, PlayRequest | null> = { top: null, bottom: null }
  const pausing: Record<DeckKey, Promise<void> | null> = { top: null, bottom: null }
  const fileKey = (deck: DeckKey) => rendererFilePathKey(params.resolveDeckSong(deck)?.filePath)
  const clearRequest = (request: PlayRequest) => {
    for (const deck of request.decks) {
      if (requests[deck] !== request) continue
      requests[deck] = null
      deckPendingPlayOnLoad[deck] = false
    }
  }

  const cancelPendingPlay = (deck: DeckKey) => {
    const request = requests[deck]
    if (request) clearRequest(request)
  }

  const cancelDeckPlaybackWork = (deck: DeckKey, stopDragResume = false) => {
    cancelPendingPlay(deck)
    cancelDeckSeek(deck, stopDragResume)
  }

  for (const deck of ['top', 'bottom'] as const) {
    watch(
      () => deckPendingPlayOnLoad[deck],
      (pending) => syncPendingPlayVisible(deck, pending)
    )
    watch(
      () => fileKey(deck),
      () => {
        pausing[deck] = null
        cancelDeckPlaybackWork(deck, true)
      },
      { flush: 'sync' }
    )
    onScopeDispose(() => {
      cancelDeckPlaybackWork(deck, true)
      clearPendingPlayVisibleTimer(deck)
    })
  }
  watch(
    isLinked,
    () => {
      cancelPendingPlay('top')
      cancelPendingPlay('bottom')
    },
    { flush: 'sync' }
  )
  watch(
    () => params.resolveBrowseViewMode?.(),
    () => {
      cancelDeckPlaybackWork('top', true)
      cancelDeckPlaybackWork('bottom', true)
    },
    { flush: 'sync' }
  )

  const pauseDeck = async (deck: DeckKey) => {
    params.holdDeckRenderCurrentSeconds(deck, params.resolveDeckRenderCurrentSeconds(deck))
    const finishTiming = startHorizontalBrowseUserTiming(`frkb:hb:play-toggle:${deck}`)
    try {
      await params.nativeTransport.setPlaying(deck, false)
      params.syncDeckRenderState()
    } finally {
      finishTiming()
    }
  }

  const trackPause = (decks: DeckKey[], task: Promise<void>) => {
    for (const deck of decks) pausing[deck] = task
    void task
      .catch((error) => console.error('[horizontal-browse] pause failed', error))
      .finally(() => {
        for (const deck of decks) {
          if (pausing[deck] === task) pausing[deck] = null
        }
      })
  }

  const pauseAllDeckPlayback = () => {
    cancelDeckPlaybackWork('top', true)
    cancelDeckPlaybackWork('bottom', true)
    if (isLinked()) {
      trackPause(['top', 'bottom'], pauseHorizontalBrowseLinkedPlayback(params))
      return
    }
    trackPause(['top'], pauseDeck('top'))
    trackPause(['bottom'], pauseDeck('bottom'))
  }

  const startLinked = async ({ source, decks, isCurrent }: PlayRequest) => {
    if ((await params.ensureDualTransportSync?.(source)) === false || !isCurrent()) return false
    const { leader, follower } = resolveHorizontalBrowseLinkedDeckPlaybackOrder(source, params)
    const leaderPath = fileKey(leader)
    for (const deck of [leader, follower]) {
      params.startDeckRenderPlaybackClock(deck, params.resolveDeckRenderCurrentSeconds(deck))
    }
    await params.nativeTransport.setPlaying(leader, true)
    if (!isCurrent()) {
      if (fileKey(leader) === leaderPath && !requests[leader]?.isCurrent()) {
        await params.nativeTransport.setPlaying(leader, false).catch(() => undefined)
        params.syncDeckRenderState({ force: 'all' })
      }
      return false
    }
    try {
      await params.nativeTransport.setPlaying(follower, true)
    } catch (error) {
      if (fileKey(leader) === leaderPath && decks.includes(leader)) {
        await params.nativeTransport.setPlaying(leader, false).catch(() => undefined)
      }
      throw error
    }
    if (!isCurrent()) return false
    params.syncDeckRenderState({ force: 'all' })
    return true
  }

  const startSingle = async ({ source: deck, syncReference, isCurrent }: PlayRequest) => {
    const pendingSync = syncReference && params.prepareBeatSyncForPlay?.(deck)
    if (pendingSync) {
      await pendingSync
      if (!isCurrent()) return false
    }
    const sync =
      params.resolveTransportDeckSnapshot(deck).syncEnabled && !params.isDeckLoopActive(deck)
    if (sync && syncReference && params.resolveDeckPlaying(syncReference.deck)) {
      // 等待期间主轨若换曲、暂停或跳转，原来的拍号已失效。
      const leaderSec =
        resolveDeckActionToken(syncReference.deck) === syncReference.token
          ? syncReference.seconds
          : params.resolveDeckRenderCurrentSeconds(syncReference.deck)
      // 选拍和起播在同一个音频缓冲边界完成，不提前显示未对齐的播放位置。
      await params.nativeTransport.setPlaying(deck, true, leaderSec)
      if (!isCurrent()) return false
      const snapshot = params.resolveTransportDeckSnapshot(deck)
      params.startDeckRenderPlaybackClock(deck, snapshot.renderCurrentSec ?? snapshot.currentSec)
    } else {
      if (sync) {
        await params.nativeTransport.beatsync(deck)
        if (!isCurrent()) return false
      }
      const snapshot = params.resolveTransportDeckSnapshot(deck)
      params.startDeckRenderPlaybackClock(
        deck,
        sync
          ? (snapshot.renderCurrentSec ?? snapshot.currentSec)
          : params.resolveDeckRenderCurrentSeconds(deck)
      )
      await params.nativeTransport.setPlaying(deck, true)
    }
    if (!isCurrent()) return false
    traceDeckAction(deck, 'play-toggle:done', {
      sincePlayToggleMs: resolveHorizontalBrowseDeckActionElapsedMs(
        deck,
        'play-toggle',
        String(params.resolveDeckSong(deck)?.filePath || '').trim()
      )
    })
    params.syncDeckRenderState({ force: deck })
    return true
  }

  const runPlay = async (request: PlayRequest) => {
    const { source, decks, isCurrent } = request
    const linked = decks.length === 2
    const finishTiming = startHorizontalBrowseUserTiming(
      linked ? `frkb:hb:linked-play-toggle:${source}` : `frkb:hb:play-toggle:${source}`
    )
    try {
      const pendingStops = decks
        .flatMap((deck) => [pausing[deck], params.resolvePendingCueReturn?.(deck)])
        .filter(Boolean)
      if (pendingStops.length) {
        await Promise.all(pendingStops)
        if (!isCurrent()) return
      }
      for (const deck of decks) {
        const song = params.resolveDeckSong(deck)
        const filePath = String(song?.filePath || '').trim()
        if (!filePath) return
        beginHorizontalBrowseDeckAction(deck, 'play-toggle', filePath)
        if (!linked) traceDeckAction(deck, 'play-toggle:start')
      }
      if (!decks.every(isDeckPlayheadReady)) {
        for (const deck of decks) deckPendingPlayOnLoad[deck] = true
        // 已经开始解码的轨道只需准备播放头，不重交两轨曲目和响度缓存。
        if (
          decks.some((deck) => {
            const snapshot = params.resolveTransportDeckSnapshot(deck)
            return !snapshot.loaded && !snapshot.decoding
          })
        ) {
          await params.commitDeckStatesToNative()
          if (!isCurrent()) return
        }
        for (const deck of decks) {
          await prepareDeckPlayheadIfNeeded(deck)
          if (!isCurrent()) return
        }
        if (!decks.every(isDeckPlayheadReady)) {
          await params.nativeTransport.snapshot(performance.now()).catch(() => undefined)
          if (!isCurrent()) return
        }
        params.syncDeckRenderState({ force: linked ? 'all' : source })
        if (!decks.every(isDeckPlayheadReady)) {
          // 只有准备流程确实结束、音频仍未就绪时，才把起播交给后续快照。
          request.waiting = true
          return
        }
      }
      for (const deck of decks) deckPendingPlayOnLoad[deck] = false
      const started = await (linked ? startLinked(request) : startSingle(request))
      // 分析和播放共用主进程，先完成所有目标轨的起播，再提升分析优先级。
      if (started && isCurrent()) {
        for (const deck of decks)
          queueHorizontalBrowseDeckAnalysis(deck, params.resolveDeckSong(deck))
      }
    } catch (error) {
      if (isCurrent()) {
        console.error('[horizontal-browse] play failed', error)
        params.syncDeckRenderState({ force: linked ? 'all' : source })
      }
    } finally {
      if (!request.waiting || !isCurrent()) clearRequest(request)
      finishTiming()
    }
  }

  const handleDeckPlayPauseToggle = (source: DeckKey, pressedAtMs?: number) => {
    const linked = isLinked()
    const decks = linked ? [source, resolveOtherHorizontalBrowseLinkedDeck(source)] : [source]
    for (const deck of decks) params.touchDeckInteraction(deck)
    // Dragging temporarily pauses native playback. Change only the release intent,
    // even if the pause command is still in flight or the other linked deck was targeted.
    const dragging = decks.filter((deck) => dragStates[deck].active)
    if (dragging.length) {
      const resume = !dragging.some((deck) => dragStates[deck].resumeOnRelease)
      for (const deck of dragging) dragStates[deck].resumeOnRelease = resume
      return
    }
    if (
      params.resolveDeckPlaying(source) &&
      !pausing[source] &&
      !params.resolvePendingCueReturn?.(source)
    ) {
      if (linked) pauseAllDeckPlayback()
      else {
        cancelDeckPlaybackWork(source, true)
        trackPause([source], pauseDeck(source))
      }
      return
    }
    const existingRequest = requests[source]
    if (existingRequest?.isCurrent()) {
      if (existingRequest.waiting || deckPendingPlayOnLoad[source]) {
        clearRequest(existingRequest)
      }
      return
    }
    const mode = params.resolveBrowseViewMode?.()
    const paths = decks.map(fileKey)
    const other = resolveOtherHorizontalBrowseLinkedDeck(source)
    const reference = params.resolveTransportDeckSnapshot(other)
    const captureSync =
      !linked && reference.playing && (reference.playingAudible || reference.renderCurrentSec < 0)
    const request: PlayRequest = {
      source,
      decks,
      // 取按键时的大波形时钟，等 Cue 回跳或音频首段就绪后仍使用这一次选拍。
      syncReference: captureSync
        ? {
            deck: other,
            token: resolveDeckActionToken(other),
            seconds: params.resolveDeckRenderCurrentSeconds(other, pressedAtMs)
          }
        : undefined,
      waiting: false,
      isCurrent: () =>
        linked === isLinked() &&
        mode === params.resolveBrowseViewMode?.() &&
        decks.every((deck, index) => requests[deck] === request && paths[index] === fileKey(deck))
    }
    for (const deck of decks) {
      cancelDeckPlaybackWork(deck)
      requests[deck] = request
    }
    void runPlay(request)
  }

  const maybeResumePendingPlay = (deck: DeckKey, playheadReady: boolean) => {
    const request = requests[deck]
    if (!request?.waiting || !playheadReady) return
    if (!request.isCurrent()) return clearRequest(request)
    if (!request.decks.every(isDeckPlayheadReady)) return
    request.waiting = false
    void runPlay(request)
  }

  return {
    deckPendingPlayOnLoad,
    deckPendingPlayVisible,
    pauseAllDeckPlayback,
    handleDeckPlayPauseToggle,
    maybeResumePendingPlay,
    cancelDeckPlaybackWork,
    cancelPendingPlay
  }
}
