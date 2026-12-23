import { computed, nextTick, onScopeDispose, reactive, ref, watch, type Ref } from 'vue'
import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import type { ISettingConfig, ISongInfo } from 'src/types/globals'
import type { HorizontalBrowseClearLinkedPresentationState } from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveformPresentationCoordinator'
import type {
  HorizontalBrowseDeckKey,
  HorizontalBrowseTransportBandState,
  HorizontalBrowseTransportDeckSnapshot
} from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import type { HorizontalBrowseRenderSyncOptions } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseRenderSync'
import type { HorizontalBrowseLinkedGridVisualTransactionDeckState } from '@renderer/composables/horizontalBrowse/horizontalBrowseLinkedGridVisualTransaction'
import type {
  HorizontalBrowseDeckStateCommitOptions,
  HorizontalBrowseDeckTransportStateOverride
} from '@renderer/composables/horizontalBrowse/useHorizontalBrowseTransportMutations'
import type { HorizontalBrowseFaderWaveformDragBridge } from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveformPresentationShellBridge'

type DeckKey = HorizontalBrowseDeckKey
export type HorizontalBrowseBandKey = keyof HorizontalBrowseTransportBandState
const DUAL_DECKS: DeckKey[] = ['top', 'bottom']

type PreDualTransportSyncSnapshot = {
  syncEnabled: Record<DeckKey, boolean>
  leaderDeck: DeckKey | null
}

type UseHorizontalBrowseFaderControlsParams = {
  topDeckSong: Ref<ISongInfo | null>
  bottomDeckSong: Ref<ISongInfo | null>
  setting: Pick<ISettingConfig, 'horizontalBrowseFaderControlsExpanded'>
  deckSyncState: {
    leaderDeck?: string
  }
  nativeTransport: {
    setBandState: (deck: DeckKey, bands: HorizontalBrowseTransportBandState) => Promise<unknown>
    setCueMonitorEnabled: (deck: DeckKey, enabled: boolean) => Promise<unknown>
    setLeader: (deck?: DeckKey | null) => Promise<unknown>
    setSyncEnabled: (deck: DeckKey, enabled: boolean) => Promise<unknown>
    alignToLeader: (deck: DeckKey, targetSec?: number, skipGridSnap?: boolean) => Promise<unknown>
    setPlaying: (deck: DeckKey, playing: boolean) => Promise<unknown>
    preparePlayhead?: (deck: DeckKey) => Promise<unknown>
  }
  commitDeckStatesToNative: (
    overrides?: Partial<Record<DeckKey, HorizontalBrowseDeckTransportStateOverride>>,
    options?: HorizontalBrowseDeckStateCommitOptions
  ) => Promise<unknown>
  syncDeckRenderState: (input?: number | HorizontalBrowseRenderSyncOptions) => void
  commitLinkedGridVisualTransaction?: (
    payload: {
      leader: DeckKey
      follower: DeckKey
      deckStates?: Partial<Record<DeckKey, HorizontalBrowseLinkedGridVisualTransactionDeckState>>
    },
    options?: { begin?: boolean }
  ) => Promise<boolean> | boolean
  beginLinkedGridVisualTransaction?: (payload: { leader: DeckKey; follower: DeckKey }) => void
  cancelLinkedGridVisualTransaction?: (payload: { leader: DeckKey; follower: DeckKey }) => void
  clearLinkedPresentation?: (playbackStates?: HorizontalBrowseClearLinkedPresentationState) => void
  resolveDeckSong: (deck: DeckKey) => ISongInfo | null
  resolveDeckPlaying: (deck: DeckKey) => boolean
  resolveDeckCurrentSeconds: (deck: DeckKey) => number
  resolveDeckRenderCurrentSeconds?: (deck: DeckKey, nowMs?: number) => number
  resolveDeckSyncEnabled?: (deck: DeckKey) => boolean
  resolveDeckDurationSeconds: (deck: DeckKey) => number
  resolveTransportDeckSnapshot: (deck: DeckKey) => HorizontalBrowseTransportDeckSnapshot
  waveformDragBridge?: HorizontalBrowseFaderWaveformDragBridge
}

const createDefaultBandState = (): HorizontalBrowseTransportBandState => ({
  high: true,
  mid: true,
  low: true
})

const waitForAnimationFrame = () =>
  new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve())
      return
    }
    setTimeout(resolve, 16)
  })

const waitForLinkedGridVisualHold = async () => {
  await nextTick()
  await waitForAnimationFrame()
}

export const useHorizontalBrowseFaderControls = (
  params: UseHorizontalBrowseFaderControlsParams
) => {
  const deckBandState = reactive<Record<DeckKey, HorizontalBrowseTransportBandState>>({
    top: createDefaultBandState(),
    bottom: createDefaultBandState()
  })
  const deckCueMonitorState = reactive<Record<DeckKey, boolean>>({
    top: false,
    bottom: false
  })
  const faderControlsExpanded = ref(Boolean(params.setting.horizontalBrowseFaderControlsExpanded))
  const dualTransportSyncEnabled = ref(false)
  const dualTransportSyncActivating = ref(false)
  const dualTransportSyncDeactivating = ref(false)
  let dualTransportSyncActivationToken = 0
  onScopeDispose(() => {
    dualTransportSyncActivationToken += 1
  })
  let dualTransportSyncDeactivationPromise: Promise<void> | null = null
  let preDualTransportSyncSnapshot: PreDualTransportSyncSnapshot | null = null
  let boundWaveformDragBridge: HorizontalBrowseFaderWaveformDragBridge | null =
    params.waveformDragBridge ?? null
  const bindWaveformDragBridge = (bridge: HorizontalBrowseFaderWaveformDragBridge) => {
    boundWaveformDragBridge = bridge
  }
  const resolveWaveformDragBridge = () => boundWaveformDragBridge ?? params.waveformDragBridge
  const canUseDualTransportSync = computed(() =>
    Boolean(params.topDeckSong.value && params.bottomDeckSong.value)
  )

  const resolveFiniteTimelineSeconds = (value: unknown, fallback = 0) => {
    if (value === null || value === undefined) return fallback
    const numeric = Number(value)
    return Number.isFinite(numeric) ? numeric : fallback
  }

  const resolveEffectiveDeckRenderSeconds = (deck: DeckKey, nowMs?: number) => {
    const resolver =
      resolveWaveformDragBridge()?.resolveDeckRenderCurrentSeconds ??
      params.resolveDeckRenderCurrentSeconds
    if (resolver) {
      const rendered = resolver(deck, nowMs)
      if (typeof rendered === 'number' && Number.isFinite(rendered)) return rendered
    }
    return resolveFiniteTimelineSeconds(params.resolveDeckCurrentSeconds(deck), 0)
  }

  const capturePreDualTransportSyncSnapshot = (): PreDualTransportSyncSnapshot => {
    const syncResolver =
      resolveWaveformDragBridge()?.resolveDeckSyncEnabled ?? params.resolveDeckSyncEnabled
    const resolvePreSync = (deck: DeckKey) =>
      syncResolver
        ? Boolean(syncResolver(deck))
        : Boolean(params.resolveTransportDeckSnapshot(deck).syncEnabled)
    const rawLeader = params.deckSyncState.leaderDeck
    return {
      syncEnabled: {
        top: resolvePreSync('top'),
        bottom: resolvePreSync('bottom')
      },
      leaderDeck: rawLeader === 'top' || rawLeader === 'bottom' ? rawLeader : null
    }
  }

  const buildClearLinkedPresentationPlaybackStates =
    (): HorizontalBrowseClearLinkedPresentationState => {
      const startedAtMs = performance.now()
      const buildDeckState = (deck: DeckKey) => {
        const snapshot = params.resolveTransportDeckSnapshot(deck)
        return {
          currentSec: resolveFiniteTimelineSeconds(
            snapshot.renderCurrentSec ?? snapshot.currentSec,
            0
          ),
          playbackRate: Math.max(0.25, Number(snapshot.playbackRate) || 1),
          playing: snapshot.playing === true,
          startedAtMs
        }
      }
      return {
        top: buildDeckState('top'),
        bottom: buildDeckState('bottom')
      }
    }

  const isDeckAtEnd = (deck: DeckKey) => {
    // 原生曲尾会钉在有效时长上。提前判断会误拆正在最后几十毫秒回环的 Loop。
    const effectiveDuration = params.resolveTransportDeckSnapshot(deck).effectiveDurationSec
    const duration =
      effectiveDuration > 0 ? effectiveDuration : params.resolveDeckDurationSeconds(deck)
    if (duration <= 0) return false
    return params.resolveDeckCurrentSeconds(deck) >= duration
  }

  const restorePreDualTransportSyncState = async (
    snapshot: PreDualTransportSyncSnapshot | null
  ) => {
    const targetSyncEnabled = snapshot?.syncEnabled ?? { top: false, bottom: false }
    const targetLeaderDeck = snapshot?.leaderDeck ?? null
    const leader = resolveDualTransportLeader()
    const follower: DeckKey = leader === 'top' ? 'bottom' : 'top'
    // 每次关闭都会发布快照。对需要关闭 sync 的轨道，先解除从轨再解除主轨，
    // 避免主轨先关闭后的中间快照触发从轨相位重锚；开启联结前已开启 sync 的轨道保持开启。
    for (const deck of [follower, leader] as const) {
      if (!targetSyncEnabled[deck]) {
        await params.nativeTransport.setSyncEnabled(deck, false).catch(() => {})
      }
    }
    if (
      (targetSyncEnabled.top || targetSyncEnabled.bottom) &&
      targetLeaderDeck &&
      Boolean(params.resolveDeckSong(targetLeaderDeck)) &&
      params.deckSyncState.leaderDeck !== targetLeaderDeck
    ) {
      await params.nativeTransport.setLeader(targetLeaderDeck).catch(() => {})
    }
    for (const deck of [leader, follower] as const) {
      if (
        targetSyncEnabled[deck] &&
        Boolean(params.resolveDeckSong(deck)) &&
        !params.resolveTransportDeckSnapshot(deck).syncEnabled
      ) {
        await params.nativeTransport.setSyncEnabled(deck, true).catch(() => {})
      }
    }
  }

  const deactivateDualTransportSync = () => {
    if (
      dualTransportSyncDeactivating.value ||
      (!dualTransportSyncEnabled.value && !dualTransportSyncActivating.value)
    ) {
      return dualTransportSyncDeactivationPromise ?? Promise.resolve()
    }
    const capturedPreLinkSnapshot = preDualTransportSyncSnapshot
    preDualTransportSyncSnapshot = null
    const deactivationToken = dualTransportSyncActivationToken + 1
    dualTransportSyncActivationToken = deactivationToken
    dualTransportSyncEnabled.value = false
    dualTransportSyncActivating.value = false
    dualTransportSyncDeactivating.value = true
    let deactivationTask: Promise<void> | null = null
    deactivationTask = (async () => {
      try {
        await restorePreDualTransportSyncState(capturedPreLinkSnapshot)
        const demotedDrag =
          (await resolveWaveformDragBridge()?.demoteLinkedDragOnDeactivate()) === true
        params.syncDeckRenderState()
        await nextTick()
        if (!demotedDrag) {
          params.clearLinkedPresentation?.(buildClearLinkedPresentationPlaybackStates())
        }
      } catch {
        // Keep deactivation best-effort so the UI state can still clear in finally.
      } finally {
        await waitForLinkedGridVisualHold()
        if (dualTransportSyncActivationToken === deactivationToken) {
          dualTransportSyncDeactivating.value = false
        }
        if (deactivationTask && dualTransportSyncDeactivationPromise === deactivationTask) {
          dualTransportSyncDeactivationPromise = null
        }
      }
    })()
    dualTransportSyncDeactivationPromise = deactivationTask
    return deactivationTask
  }

  const resolveDualTransportLeader = (sourceDeck?: DeckKey): DeckKey => {
    if (sourceDeck && params.resolveDeckSong(sourceDeck)) return sourceDeck
    const leaderDeck = params.deckSyncState.leaderDeck
    if ((leaderDeck === 'top' || leaderDeck === 'bottom') && params.resolveDeckSong(leaderDeck)) {
      return leaderDeck
    }
    if (params.resolveDeckPlaying('top')) return 'top'
    if (params.resolveDeckPlaying('bottom')) return 'bottom'
    return 'top'
  }

  const isDeckFullBeatSyncPlaying = (deck: DeckKey) => {
    const snapshot = params.resolveTransportDeckSnapshot(deck)
    const playbackActive =
      params.resolveDeckPlaying(deck) ||
      snapshot.playing === true ||
      snapshot.playingAudible === true
    return playbackActive && snapshot.syncEnabled === true && snapshot.syncLock === 'full'
  }

  const canActivateDualTransportSyncWithoutAlignment = () =>
    DUAL_DECKS.every(
      (deck) => Boolean(params.resolveDeckSong(deck)) && isDeckFullBeatSyncPlaying(deck)
    )

  const buildCommitVisualTransactionDeckStates = () => {
    const commitStartedAtMs = performance.now()
    const resolveCommitDeckState = (
      deck: DeckKey
    ): HorizontalBrowseLinkedGridVisualTransactionDeckState => {
      const snapshot = params.resolveTransportDeckSnapshot(deck)
      return {
        currentSeconds: resolveFiniteTimelineSeconds(
          snapshot.currentSec ?? snapshot.renderCurrentSec,
          0
        ),
        playbackRate: Math.max(0.25, Number(snapshot.playbackRate) || 1),
        playbackActive: snapshot.playing === true || snapshot.playingAudible === true,
        startedAtMs: commitStartedAtMs
      }
    }
    return {
      top: resolveCommitDeckState('top'),
      bottom: resolveCommitDeckState('bottom')
    }
  }

  const isCurrentActivation = (token: number) =>
    dualTransportSyncActivationToken === token && canUseDualTransportSync.value

  // 每次 IPC 等待期间都可能退碟或退出双轨。取消以后不能再覆盖刚恢复的 Sync 状态。
  const alignForActivation = async (
    token: number,
    leader: DeckKey,
    follower: DeckKey,
    anchorSec: number
  ) => {
    if (!isCurrentActivation(token)) return false
    await params.nativeTransport.setLeader(leader)
    for (const deck of DUAL_DECKS) {
      if (!isCurrentActivation(token)) return false
      await params.nativeTransport.setSyncEnabled(deck, true)
    }
    if (!isCurrentActivation(token)) return false
    await params.nativeTransport.alignToLeader(follower, anchorSec, false)
    return isCurrentActivation(token)
  }

  const resumeForActivation = async (token: number, decks: DeckKey[]) => {
    for (const deck of decks) {
      if (!isCurrentActivation(token)) return false
      await params.nativeTransport.preparePlayhead?.(deck)?.catch(() => {})
    }
    for (const deck of decks) {
      if (!isCurrentActivation(token)) return false
      await params.nativeTransport.setPlaying(deck, true)
    }
    return isCurrentActivation(token)
  }

  const activateDualTransportSyncDuringDrag = async (
    activationToken: number,
    preLinkSnapshot: PreDualTransportSyncSnapshot,
    activeDrag: NonNullable<
      ReturnType<HorizontalBrowseFaderWaveformDragBridge['resolveActiveDragSession']>
    >
  ) => {
    const draggedDeck = activeDrag.sourceDeck
    const leader: DeckKey = draggedDeck === 'top' ? 'bottom' : 'top'
    const follower: DeckKey = draggedDeck
    dualTransportSyncActivating.value = true
    try {
      if (activeDrag.pausePromise) {
        await activeDrag.pausePromise.catch(() => {})
      }
      if (!isCurrentActivation(activationToken)) return false
      const observedAtMs = performance.now()
      const leaderWasPlaying = params.resolveDeckPlaying(leader)
      const latestDrag = resolveWaveformDragBridge()?.resolveActiveDragSession()
      const draggedAnchorSec =
        latestDrag && latestDrag.sourceDeck === draggedDeck
          ? latestDrag.anchorSec
          : activeDrag.anchorSec
      const leaderCurrentSec = resolveEffectiveDeckRenderSeconds(leader, observedAtMs)
      await params.commitDeckStatesToNative(
        {
          [leader]: {
            currentSec: leaderCurrentSec,
            lastObservedAtMs: observedAtMs,
            playing: false
          },
          [follower]: {
            currentSec: draggedAnchorSec,
            lastObservedAtMs: observedAtMs,
            playing: false
          }
        },
        { allowPhaseAlignment: false }
      )
      if (!(await alignForActivation(activationToken, leader, follower, draggedAnchorSec)))
        return false
      params.syncDeckRenderState({
        force: 'all',
        preserveRevision: true
      })
      if (dualTransportSyncActivationToken !== activationToken) {
        return false
      }
      const alignedAnchors: Record<DeckKey, number> = {
        [leader]: resolveFiniteTimelineSeconds(
          params.resolveTransportDeckSnapshot(leader).currentSec,
          leaderCurrentSec
        ),
        [follower]: resolveFiniteTimelineSeconds(
          params.resolveTransportDeckSnapshot(follower).currentSec,
          draggedAnchorSec
        )
      } as Record<DeckKey, number>
      // The user can toggle playback while the linked positions are being aligned.
      const pendingDrag = resolveWaveformDragBridge()?.resolveActiveDragSession()
      const shouldResume =
        leaderWasPlaying ||
        (pendingDrag?.sourceDeck === draggedDeck
          ? pendingDrag.resumeOnRelease
          : activeDrag.resumeOnRelease)
      dualTransportSyncEnabled.value = true
      const promotedToLinkedDrag =
        resolveWaveformDragBridge()?.completeLinkedDragActivation({
          sourceDeck: draggedDeck,
          alignedAnchors,
          shouldResume
        }) ?? false
      if (!promotedToLinkedDrag) {
        if (shouldResume) {
          if (!(await resumeForActivation(activationToken, [leader, follower]))) return false
          params.syncDeckRenderState({
            force: 'all',
            preserveRevision: true
          })
        }
        await nextTick()
        if (!isCurrentActivation(activationToken)) return false
        try {
          await params.commitLinkedGridVisualTransaction?.({
            leader,
            follower,
            deckStates: buildCommitVisualTransactionDeckStates()
          })
        } catch {
          // Ignore visual commit failure after drag release fallback.
        }
      }
      return isCurrentActivation(activationToken)
    } catch (error) {
      if (
        dualTransportSyncActivationToken === activationToken &&
        preDualTransportSyncSnapshot === preLinkSnapshot
      ) {
        preDualTransportSyncSnapshot = null
        dualTransportSyncEnabled.value = false
        await restorePreDualTransportSyncState(preLinkSnapshot)
      }
      throw error
    } finally {
      await waitForLinkedGridVisualHold()
      if (dualTransportSyncActivationToken === activationToken) {
        dualTransportSyncActivating.value = false
      }
    }
  }

  const activateDualTransportSync = async (sourceDeck?: DeckKey) => {
    if (dualTransportSyncDeactivationPromise) await dualTransportSyncDeactivationPromise
    if (!canUseDualTransportSync.value) return false
    if (dualTransportSyncEnabled.value) return true
    if (dualTransportSyncActivating.value) return true
    const activationToken = dualTransportSyncActivationToken + 1
    dualTransportSyncActivationToken = activationToken
    const preLinkSnapshot = capturePreDualTransportSyncSnapshot()
    preDualTransportSyncSnapshot = preLinkSnapshot
    const dragBridge = resolveWaveformDragBridge()
    const activeDrag = dragBridge?.resolveActiveDragSession() ?? null
    if (activeDrag) {
      return activateDualTransportSyncDuringDrag(activationToken, preLinkSnapshot, activeDrag)
    }
    dragBridge?.cancelPendingDragReleases()
    if (canActivateDualTransportSyncWithoutAlignment()) {
      dualTransportSyncEnabled.value = true
      dualTransportSyncActivating.value = false
      return true
    }
    const leader = resolveDualTransportLeader(sourceDeck)
    const follower: DeckKey = leader === 'top' ? 'bottom' : 'top'
    const visualTransaction = { leader, follower }
    let visualTransactionFinished = false
    dualTransportSyncActivating.value = true
    params.beginLinkedGridVisualTransaction?.(visualTransaction)
    await nextTick()
    try {
      if (!isCurrentActivation(activationToken)) return false
      const topWasPlaying = params.resolveDeckPlaying('top')
      const bottomWasPlaying = params.resolveDeckPlaying('bottom')
      const followerPlaying = follower === 'top' ? topWasPlaying : bottomWasPlaying
      const rawFollowerNativeSec = resolveFiniteTimelineSeconds(
        params.resolveDeckCurrentSeconds(follower),
        0
      )
      const alignTargetSec = followerPlaying
        ? rawFollowerNativeSec
        : resolveEffectiveDeckRenderSeconds(follower)
      if (!followerPlaying && Math.abs(alignTargetSec - rawFollowerNativeSec) > 0.0001) {
        await params.commitDeckStatesToNative({
          [follower]: {
            currentSec: alignTargetSec,
            lastObservedAtMs: performance.now(),
            playing: false
          }
        })
      } else {
        await params.commitDeckStatesToNative()
      }
      if (!(await alignForActivation(activationToken, leader, follower, alignTargetSec)))
        return false
      if (topWasPlaying !== bottomWasPlaying) {
        if (!(await resumeForActivation(activationToken, [topWasPlaying ? 'bottom' : 'top'])))
          return false
      }
      // visualPending 会抑制普通 render sync，但此时 native 已完成对齐。这里必须先把
      // 两轨 Renderer 时钟重锚到最新 snapshot，再提交最终视觉帧；同时保留现有
      // playback revision，避免额外生成一轮替代帧和联结开启卡顿。
      params.syncDeckRenderState({
        force: 'all',
        preserveRevision: true
      })
      await nextTick()
      if (!isCurrentActivation(activationToken)) return false
      try {
        await params.commitLinkedGridVisualTransaction?.(
          {
            ...visualTransaction,
            deckStates: buildCommitVisualTransactionDeckStates()
          },
          {
            begin: false
          }
        )
        visualTransactionFinished = true
      } catch {
        // Failed visual transaction commits are handled by the cancellation path below.
      }
      if (!isCurrentActivation(activationToken)) return false
      dualTransportSyncEnabled.value = true
      return true
    } catch (error) {
      if (
        dualTransportSyncActivationToken === activationToken &&
        preDualTransportSyncSnapshot === preLinkSnapshot
      ) {
        preDualTransportSyncSnapshot = null
        dualTransportSyncEnabled.value = false
        await restorePreDualTransportSyncState(preLinkSnapshot)
      }
      throw error
    } finally {
      if (!visualTransactionFinished) {
        params.cancelLinkedGridVisualTransaction?.(visualTransaction)
      }
      await waitForLinkedGridVisualHold()
      if (dualTransportSyncActivationToken === activationToken) {
        dualTransportSyncActivating.value = false
      }
    }
  }

  const handleDualTransportSyncToggle = () => {
    if (dualTransportSyncActivating.value || dualTransportSyncDeactivating.value) return
    if (dualTransportSyncEnabled.value || dualTransportSyncActivating.value) {
      deactivateDualTransportSync()
      return
    }
    if (!canUseDualTransportSync.value) return
    // 请求自身按 activationToken 清理状态，迟到的异常不能关闭下一次联结。
    void activateDualTransportSync().catch(() => {})
  }

  const handleDeckBandToggle = (deck: DeckKey, band: HorizontalBrowseBandKey) => {
    const nextValue = !deckBandState[deck][band]
    deckBandState[deck][band] = nextValue
    void params.nativeTransport.setBandState(deck, { ...deckBandState[deck] }).catch(() => {
      deckBandState[deck][band] = !nextValue
    })
  }

  const setDeckCueMonitorEnabled = (deck: DeckKey, enabled: boolean, revertOnFailure = true) => {
    const nextValue = Boolean(enabled && params.resolveDeckSong(deck))
    const previousValue = deckCueMonitorState[deck]
    deckCueMonitorState[deck] = nextValue
    void params.nativeTransport.setCueMonitorEnabled(deck, nextValue).catch(() => {
      if (revertOnFailure) {
        deckCueMonitorState[deck] = previousValue
      }
    })
  }

  const handleDeckCueMonitorToggle = (deck: DeckKey) => {
    if (!params.resolveDeckSong(deck)) return
    setDeckCueMonitorEnabled(deck, !deckCueMonitorState[deck])
  }

  const clearDeckCueMonitor = (deck: DeckKey) => {
    if (!deckCueMonitorState[deck]) return
    setDeckCueMonitorEnabled(deck, false, false)
  }

  const clearAllDeckCueMonitor = () => {
    clearDeckCueMonitor('top')
    clearDeckCueMonitor('bottom')
  }

  watch(
    [
      () => rendererFilePathKey(params.topDeckSong.value?.filePath),
      () => rendererFilePathKey(params.bottomDeckSong.value?.filePath)
    ],
    ([nextTop, nextBottom], [prevTop, prevBottom]) => {
      const topChanged = nextTop !== prevTop
      const bottomChanged = nextBottom !== prevBottom
      if (preDualTransportSyncSnapshot) {
        if (topChanged) {
          preDualTransportSyncSnapshot.syncEnabled.top = false
          if (preDualTransportSyncSnapshot.leaderDeck === 'top') {
            preDualTransportSyncSnapshot.leaderDeck = null
          }
        }
        if (bottomChanged) {
          preDualTransportSyncSnapshot.syncEnabled.bottom = false
          if (preDualTransportSyncSnapshot.leaderDeck === 'bottom') {
            preDualTransportSyncSnapshot.leaderDeck = null
          }
        }
      }
      if (
        !canUseDualTransportSync.value ||
        dualTransportSyncActivating.value ||
        (dualTransportSyncEnabled.value && (topChanged || bottomChanged))
      ) {
        void deactivateDualTransportSync()
      }
    },
    { flush: 'sync' }
  )

  watch(
    () => params.resolveDeckSong('top'),
    (song) => {
      if (!song) clearDeckCueMonitor('top')
    }
  )

  watch(
    () => params.resolveDeckSong('bottom'),
    (song) => {
      if (!song) clearDeckCueMonitor('bottom')
    }
  )

  watch(
    () => dualTransportSyncEnabled.value && (isDeckAtEnd('top') || isDeckAtEnd('bottom')),
    (ended) => {
      if (ended) deactivateDualTransportSync()
    }
  )

  watch(faderControlsExpanded, (expanded) => {
    params.setting.horizontalBrowseFaderControlsExpanded = expanded
  })

  return {
    deckBandState,
    deckCueMonitorState,
    faderControlsExpanded,
    dualTransportSyncEnabled,
    dualTransportSyncActivating,
    dualTransportSyncDeactivating,
    canUseDualTransportSync,
    bindWaveformDragBridge,
    activateDualTransportSync,
    deactivateDualTransportSync,
    handleDualTransportSyncToggle,
    handleDeckBandToggle,
    handleDeckCueMonitorToggle,
    clearAllDeckCueMonitor
  }
}
