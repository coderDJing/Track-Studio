import { reactive, type Ref } from 'vue'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import type { ISongInfo } from 'src/types/globals'
import type {
  HorizontalBrowseDeckKey,
  HorizontalBrowseTransportDeckSnapshot
} from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import {
  beginHorizontalBrowseDeckAction,
  resolveHorizontalBrowseDeckActionElapsedMs
} from '@renderer/composables/horizontalBrowse/horizontalBrowseInteractionTimeline'
import { sendHorizontalBrowseInteractionTrace } from '@renderer/composables/horizontalBrowse/horizontalBrowseInteractionTrace'
import { startHorizontalBrowseUserTiming } from '@renderer/composables/horizontalBrowse/horizontalBrowseUserTiming'
import type { HorizontalBrowseRenderSyncOptions } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseRenderSync'

type DeckKey = HorizontalBrowseDeckKey

type DeckCuePreviewState = {
  active: boolean
  pointerId: number | null
  cueSeconds: number
  syncEnabledBefore: boolean
  syncLockBefore: string
  token: number
}

type UseHorizontalBrowseDeckCueControllerParams = {
  onCueAction?: (deck: DeckKey) => void
  touchDeckInteraction: (deck: DeckKey) => void
  notifyDeckSeekIntent: (deck: DeckKey, seconds: number) => void
  nativeTransport: {
    setPlaying: (deck: DeckKey, playing: boolean) => Promise<unknown>
    seek: (deck: DeckKey, currentSec: number) => Promise<unknown>
    setSyncEnabled: (deck: DeckKey, enabled: boolean) => Promise<unknown>
  }
  syncDeckRenderState: (input?: number | HorizontalBrowseRenderSyncOptions) => void
  resolveDeckSong: (deck: DeckKey) => ISongInfo | null
  resolveDeckLoaded: (deck: DeckKey) => boolean
  resolveDeckPlaying: (deck: DeckKey) => boolean
  resolveDeckCurrentSeconds: (deck: DeckKey) => number
  resolveDeckRenderCurrentSeconds: (deck: DeckKey) => number
  resolveTransportDeckSnapshot: (deck: DeckKey) => HorizontalBrowseTransportDeckSnapshot
  resolveDeckCuePointRef: (deck: DeckKey) => Ref<number>
  resolveDeckCuePlacementSec: (deck: DeckKey, anchorOverrideSec?: number | null) => number
  resolveDeckWaveformDragAnchorSec: (deck: DeckKey) => number | null
  commitDeckWaveformDragCuePlacement: (deck: DeckKey, cueSec: number) => boolean
}

const CUE_POINT_TRIGGER_EPSILON_SEC = 0.05

const createDefaultDeckCuePreviewState = (): DeckCuePreviewState => ({
  active: false,
  pointerId: null,
  cueSeconds: 0,
  syncEnabledBefore: false,
  syncLockBefore: 'off',
  token: 0
})

export const useHorizontalBrowseDeckCueController = (
  params: UseHorizontalBrowseDeckCueControllerParams
) => {
  const deckCuePreviewState = reactive<Record<DeckKey, DeckCuePreviewState>>({
    top: createDefaultDeckCuePreviewState(),
    bottom: createDefaultDeckCuePreviewState()
  })
  const deckPendingCuePreviewOnLoad = reactive<Record<DeckKey, boolean>>({
    top: false,
    bottom: false
  })
  const suppressDeckCueClick = reactive<Record<DeckKey, boolean>>({ top: false, bottom: false })
  const returningToCue: Record<DeckKey, Promise<void> | null> = { top: null, bottom: null }
  const replacedCueSeek: Record<DeckKey, number | null> = { top: null, bottom: null }

  // 用户指定新位置时，保留松开 Cue 的暂停和 Sync 恢复，只撤销旧的回跳。
  const replacePendingCueSeek = (deck: DeckKey) => {
    if (!returningToCue[deck]) return false
    replacedCueSeek[deck] = deckCuePreviewState[deck].token
    return true
  }

  const isCurrent = (deck: DeckKey, token: number, filePath: string) =>
    deckCuePreviewState[deck].token === token &&
    sameRendererFilePath(String(params.resolveDeckSong(deck)?.filePath || '').trim(), filePath)

  const canDeckExecuteImmediateTransportAction = (deck: DeckKey) =>
    Boolean(String(params.resolveDeckSong(deck)?.filePath || '').trim())

  const traceDeckAction = (deck: DeckKey, stage: string, payload?: Record<string, unknown>) => {
    const filePath = String(params.resolveDeckSong(deck)?.filePath || '').trim()
    sendHorizontalBrowseInteractionTrace(stage, {
      deck,
      filePath,
      ...payload
    })
  }

  const isDeckStoppedAtCuePoint = (deck: DeckKey) => {
    if (params.resolveDeckWaveformDragAnchorSec(deck) !== null) return false
    if (params.resolveDeckPlaying(deck) || !params.resolveDeckSong(deck)) return false
    const cueSeconds = params.resolveDeckCuePointRef(deck).value
    return (
      Math.abs(params.resolveDeckRenderCurrentSeconds(deck) - cueSeconds) <=
      CUE_POINT_TRIGGER_EPSILON_SEC
    )
  }

  const handleDeckBackCue = async (
    deck: DeckKey,
    cueSeconds = params.resolveDeckCuePointRef(deck).value
  ) => {
    params.touchDeckInteraction(deck)
    params.onCueAction?.(deck)
    const safeCueSeconds = Math.max(0, Number(cueSeconds) || 0)
    const token = ++deckCuePreviewState[deck].token
    const filePath = String(params.resolveDeckSong(deck)?.filePath || '').trim()
    params.notifyDeckSeekIntent(deck, safeCueSeconds)
    const task = (async () => {
      await params.nativeTransport.setPlaying(deck, false)
      if (!isCurrent(deck, token, filePath) || replacedCueSeek[deck] === token) return
      await params.nativeTransport.seek(deck, safeCueSeconds)
      if (isCurrent(deck, token, filePath) && replacedCueSeek[deck] !== token) {
        params.syncDeckRenderState({ force: deck })
      }
    })()
    returningToCue[deck] = task
    try {
      await task
    } finally {
      if (returningToCue[deck] === task) returningToCue[deck] = null
    }
  }

  const handleDeckSetCueFromCurrentPosition = async (deck: DeckKey) => {
    params.touchDeckInteraction(deck)
    params.onCueAction?.(deck)
    const cueRef = params.resolveDeckCuePointRef(deck)
    const waveformDragAnchorSec = params.resolveDeckWaveformDragAnchorSec(deck)
    // 暂停、拖动刚结束时显示位置已经确认，上一份 native 快照可能还在半拍分界的另一侧。
    const anchor = waveformDragAnchorSec ?? params.resolveDeckRenderCurrentSeconds(deck)
    const nextCuePoint = params.resolveDeckCuePlacementSec(deck, anchor)
    const token = ++deckCuePreviewState[deck].token
    const filePath = String(params.resolveDeckSong(deck)?.filePath || '').trim()
    cueRef.value = nextCuePoint
    if (waveformDragAnchorSec !== null) {
      params.commitDeckWaveformDragCuePlacement(deck, nextCuePoint)
      await params.nativeTransport.setPlaying(deck, false).catch(() => {})
      if (
        !isCurrent(deck, token, filePath) ||
        params.resolveDeckWaveformDragAnchorSec(deck) === null
      )
        return
    }
    params.notifyDeckSeekIntent(deck, Math.max(0, Number(nextCuePoint) || 0))
    await params.nativeTransport.seek(deck, nextCuePoint)
    if (isCurrent(deck, token, filePath)) params.syncDeckRenderState({ force: deck })
  }

  const startDeckCuePreview = (deck: DeckKey, pointerId: number) => {
    params.touchDeckInteraction(deck)
    const cuePreviewState = deckCuePreviewState[deck]
    if (cuePreviewState.active) return
    params.onCueAction?.(deck)

    const pendingReturn = returningToCue[deck]
    returningToCue[deck] = null
    const snapshot = params.resolveTransportDeckSnapshot(deck)
    cuePreviewState.active = true
    cuePreviewState.pointerId = pointerId
    cuePreviewState.cueSeconds = params.resolveDeckCuePointRef(deck).value
    if (!pendingReturn || !cuePreviewState.syncEnabledBefore) {
      cuePreviewState.syncEnabledBefore = snapshot.syncEnabled
      cuePreviewState.syncLockBefore = snapshot.syncLock
    }
    cuePreviewState.token += 1

    const token = cuePreviewState.token
    const syncEnabledBefore = cuePreviewState.syncEnabledBefore
    void (async () => {
      const filePath = String(params.resolveDeckSong(deck)?.filePath || '').trim()
      const finishTiming = startHorizontalBrowseUserTiming(`frkb:hb:cue-preview:${deck}`)
      beginHorizontalBrowseDeckAction(deck, 'cue-preview', filePath)
      traceDeckAction(deck, 'cue-preview:start')
      try {
        if (pendingReturn) {
          await pendingReturn
          if (!isCurrent(deck, token, filePath)) return
        }
        if (syncEnabledBefore) {
          await params.nativeTransport.setSyncEnabled(deck, false)
        }
        if (!isCurrent(deck, token, filePath)) return
        const cueSec = cuePreviewState.cueSeconds
        // 50ms 只决定按键是否为试听。真正起播要从 Cue 本身开始。
        if (
          params.resolveDeckLoaded(deck) &&
          Math.abs(params.resolveDeckCurrentSeconds(deck) - cueSec) > 0.000001
        ) {
          params.notifyDeckSeekIntent(deck, cueSec)
          await params.nativeTransport.seek(deck, cueSec)
          if (!isCurrent(deck, token, filePath)) return
        }
        await params.nativeTransport.setPlaying(deck, true)
        if (!isCurrent(deck, token, filePath)) return
        traceDeckAction(deck, 'cue-preview:playing', {
          sinceCuePreviewMs: resolveHorizontalBrowseDeckActionElapsedMs(
            deck,
            'cue-preview',
            filePath
          )
        })
        params.syncDeckRenderState({ force: deck })
      } finally {
        finishTiming()
      }
    })()
  }

  const capturedCueTargets: Record<
    DeckKey,
    { el: HTMLElement; pointerId: number; handler: () => void } | null
  > = { top: null, bottom: null }

  const releaseCuePointerCapture = (deck: DeckKey) => {
    const captured = capturedCueTargets[deck]
    if (!captured) return
    capturedCueTargets[deck] = null
    captured.el.removeEventListener('lostpointercapture', captured.handler)
    try {
      if (captured.el.hasPointerCapture?.(captured.pointerId)) {
        captured.el.releasePointerCapture(captured.pointerId)
      }
    } catch {}
  }

  const captureCuePointer = (deck: DeckKey, event: PointerEvent) => {
    releaseCuePointerCapture(deck)
    if (typeof HTMLElement === 'undefined' || !(event.currentTarget instanceof HTMLElement)) return
    const el = event.currentTarget
    const pointerId = event.pointerId
    const handler = () => {
      stopDeckCuePreview(deck, pointerId)
      clearDeckCueClickSuppressSoon()
    }
    try {
      el.setPointerCapture?.(pointerId)
      el.addEventListener('lostpointercapture', handler)
      capturedCueTargets[deck] = { el, pointerId, handler }
    } catch {}
  }

  const stopDeckCuePreview = (deck: DeckKey, pointerId?: number) => {
    const cuePreviewState = deckCuePreviewState[deck]
    if (!cuePreviewState.active) {
      releaseCuePointerCapture(deck)
      return
    }
    if (typeof pointerId === 'number' && cuePreviewState.pointerId !== pointerId) return
    releaseCuePointerCapture(deck)
    params.touchDeckInteraction(deck)

    const cueSeconds = cuePreviewState.cueSeconds
    const syncEnabledBefore = cuePreviewState.syncEnabledBefore
    cuePreviewState.active = false
    cuePreviewState.pointerId = null
    cuePreviewState.cueSeconds = 0
    const token = ++cuePreviewState.token
    // 连按时下一次试听接管原来的 Sync 开关，并等待进行中的暂停指令返回。
    returningToCue[deck] = (async () => {
      const filePath = String(params.resolveDeckSong(deck)?.filePath || '').trim()
      const finishTiming = startHorizontalBrowseUserTiming(`frkb:hb:cue-stop:${deck}`)
      beginHorizontalBrowseDeckAction(deck, 'cue-stop', filePath)
      beginHorizontalBrowseDeckAction(deck, 'seek', filePath)
      traceDeckAction(deck, 'cue-stop:start')
      try {
        params.notifyDeckSeekIntent(deck, Math.max(0, Number(cueSeconds) || 0))
        await params.nativeTransport.setPlaying(deck, false).catch(() => {})
        if (!isCurrent(deck, token, filePath)) return
        traceDeckAction(deck, 'cue-stop:paused', {
          sinceCueStopMs: resolveHorizontalBrowseDeckActionElapsedMs(deck, 'cue-stop', filePath)
        })
        if (replacedCueSeek[deck] !== token) {
          await params.nativeTransport.seek(deck, cueSeconds).catch(() => {})
          if (!isCurrent(deck, token, filePath)) return
          traceDeckAction(deck, 'cue-stop:seeked', {
            sinceSeekMs: resolveHorizontalBrowseDeckActionElapsedMs(deck, 'seek', filePath),
            cueSeconds
          })
        }
        if (syncEnabledBefore) {
          await params.nativeTransport.setSyncEnabled(deck, true).catch(() => {})
        }
        if (isCurrent(deck, token, filePath) && replacedCueSeek[deck] !== token) {
          params.syncDeckRenderState({ force: deck })
        }
      } finally {
        if (cuePreviewState.token === token) {
          returningToCue[deck] = null
          cuePreviewState.syncEnabledBefore = false
          cuePreviewState.syncLockBefore = 'off'
        }
        finishTiming()
      }
    })()
  }

  const stopAllDeckCuePreview = () => {
    stopDeckCuePreview('top')
    stopDeckCuePreview('bottom')
    suppressDeckCueClick.top = false
    suppressDeckCueClick.bottom = false
  }

  const clearDeckCueClickSuppressSoon = () =>
    requestAnimationFrame(() => {
      suppressDeckCueClick.top = false
      suppressDeckCueClick.bottom = false
    })

  const handleWindowDeckCuePointerUp = (event: PointerEvent) => {
    stopDeckCuePreview('top', event.pointerId)
    stopDeckCuePreview('bottom', event.pointerId)
    deckPendingCuePreviewOnLoad.top = false
    deckPendingCuePreviewOnLoad.bottom = false
    clearDeckCueClickSuppressSoon()
  }

  const handleDeckCuePointerDown = (deck: DeckKey, event: PointerEvent) => {
    if (event.isPrimary === false || event.button !== 0) return
    params.touchDeckInteraction(deck)
    suppressDeckCueClick[deck] = true
    event.preventDefault()

    if (deckCuePreviewState[deck].active) return
    if (returningToCue[deck]) {
      captureCuePointer(deck, event)
      startDeckCuePreview(deck, event.pointerId)
      return
    }
    if (params.resolveDeckWaveformDragAnchorSec(deck) !== null) {
      void handleDeckSetCueFromCurrentPosition(deck)
      return
    }
    if (params.resolveDeckPlaying(deck)) {
      void handleDeckBackCue(deck)
      return
    }
    if (!params.resolveDeckLoaded(deck)) {
      if (!canDeckExecuteImmediateTransportAction(deck)) return
      deckPendingCuePreviewOnLoad[deck] = false
      captureCuePointer(deck, event)
      startDeckCuePreview(deck, event.pointerId)
      return
    }
    if (isDeckStoppedAtCuePoint(deck)) {
      captureCuePointer(deck, event)
      startDeckCuePreview(deck, event.pointerId)
      return
    }
    void handleDeckSetCueFromCurrentPosition(deck)
  }

  const handleDeckCueClick = (deck: DeckKey) => {
    params.touchDeckInteraction(deck)
    if (suppressDeckCueClick[deck]) {
      suppressDeckCueClick[deck] = false
      return
    }
    if (params.resolveDeckWaveformDragAnchorSec(deck) !== null) {
      void handleDeckSetCueFromCurrentPosition(deck)
      return
    }
    if (params.resolveDeckPlaying(deck)) {
      void handleDeckBackCue(deck)
      return
    }
    if (isDeckStoppedAtCuePoint(deck)) return
    void handleDeckSetCueFromCurrentPosition(deck)
  }

  const handleDeckCueHotkeyDown = (deck: DeckKey) => {
    params.touchDeckInteraction(deck)
    if (deckCuePreviewState[deck].active) return false
    if (returningToCue[deck]) {
      startDeckCuePreview(deck, -1)
      return true
    }
    if (params.resolveDeckWaveformDragAnchorSec(deck) !== null) {
      void handleDeckSetCueFromCurrentPosition(deck)
      return false
    }
    if (params.resolveDeckPlaying(deck)) {
      void handleDeckBackCue(deck)
      return false
    }
    if (!params.resolveDeckLoaded(deck)) {
      if (!canDeckExecuteImmediateTransportAction(deck)) return false
      deckPendingCuePreviewOnLoad[deck] = false
      startDeckCuePreview(deck, -1)
      return true
    }
    if (!isDeckStoppedAtCuePoint(deck)) {
      void handleDeckSetCueFromCurrentPosition(deck)
      return false
    }
    startDeckCuePreview(deck, -1)
    return true
  }

  const handleDeckCueHotkeyUp = (deck: DeckKey) => {
    stopDeckCuePreview(deck, -1)
  }

  const maybeResumePendingCuePreview = (deck: DeckKey, loaded: boolean) => {
    if (!deckPendingCuePreviewOnLoad[deck] || !loaded) return
    deckPendingCuePreviewOnLoad[deck] = false
    if (!isDeckStoppedAtCuePoint(deck)) {
      void handleDeckSetCueFromCurrentPosition(deck)
      return
    }
    startDeckCuePreview(deck, -1)
  }

  const resetDeckCueInteractionState = (deck: DeckKey) => {
    returningToCue[deck] = null
    deckPendingCuePreviewOnLoad[deck] = false
    suppressDeckCueClick[deck] = false
    const cuePreviewState = deckCuePreviewState[deck]
    cuePreviewState.active = false
    cuePreviewState.pointerId = null
    cuePreviewState.cueSeconds = 0
    cuePreviewState.syncEnabledBefore = false
    cuePreviewState.syncLockBefore = 'off'
    cuePreviewState.token += 1
  }

  return {
    resolvePendingCueReturn: (deck: DeckKey) => returningToCue[deck],
    replacePendingCueSeek,
    deckPendingCuePreviewOnLoad,
    suppressDeckCueClick,
    resolveDeckCuePreviewRuntimeState: (deck: DeckKey) => deckCuePreviewState[deck],
    handleDeckBackCue,
    handleDeckSetCueFromCurrentPosition,
    stopAllDeckCuePreview,
    handleWindowDeckCuePointerUp,
    handleDeckCuePointerDown,
    handleDeckCueClick,
    handleDeckCueHotkeyDown,
    handleDeckCueHotkeyUp,
    maybeResumePendingCuePreview,
    resetDeckCueInteractionState
  }
}
