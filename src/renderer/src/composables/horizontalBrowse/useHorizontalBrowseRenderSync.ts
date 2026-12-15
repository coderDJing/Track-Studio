import { reactive, ref, watch, type WatchStopHandle } from 'vue'
import type {
  HorizontalBrowseDeckKey,
  HorizontalBrowseTransportDeckSnapshot
} from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import { rebaseHorizontalBrowsePlaybackClock } from '@renderer/composables/horizontalBrowse/horizontalBrowseLivePlaybackClock'
import { resolveHorizontalBrowseSyncedPlaybackLeader } from './horizontalBrowseBeatSyncDecks'
import {
  resolveHorizontalBrowseLoopClockDeltaSec,
  resolveHorizontalBrowseLoopClockDriftSec,
  resolveHorizontalBrowseLoopPlaybackSeconds,
  shiftHorizontalBrowseLoopClock
} from '@shared/horizontalBrowseLoopClock'
import {
  publishHorizontalBrowseLinkedGridRenderClock,
  publishHorizontalBrowseLinkedGridRenderClockPair
} from '@renderer/composables/horizontalBrowse/horizontalBrowseLinkedGridVisualPhase'

type DeckKey = HorizontalBrowseDeckKey
type HorizontalBrowseRenderSyncTarget = DeckKey | DeckKey[] | 'all'
export type HorizontalBrowseRenderSyncOptions = {
  nowMs?: number
  snapshotAtMs?: number
  force?: HorizontalBrowseRenderSyncTarget
  forceRevision?: boolean
  preserveRevision?: boolean
}

type UseHorizontalBrowseRenderSyncParams = {
  nativeTransport: {
    state?: {
      stateRevision?: number
      auditionSuspended?: boolean
      outputInterrupted?: boolean
    }
    snapshot: (nowMs?: number) => Promise<unknown>
    resolveLiveClockPlaybackRate?: (deck: DeckKey) => number | null
  }
  resolveTransportDeckSnapshot: (deck: DeckKey) => HorizontalBrowseTransportDeckSnapshot
  resolveDeckPlaying: (deck: DeckKey) => boolean
  linkedGridVisualPending?: () => boolean
}

const TRANSPORT_SNAPSHOT_FALLBACK_INTERVAL_IDLE_MS = 5000
const TRANSPORT_SNAPSHOT_FALLBACK_INTERVAL_PLAYING_MS = 4000
const RENDER_SYNC_REANCHOR_DRIFT_SEC = 0.35
const RENDER_SYNC_FULL_SYNC_PHASE_REANCHOR_SEC = 0.002
const RENDER_SYNC_RELATIVE_DRIFT_SEC = 0.0001
const RENDER_SYNC_PENDING_INTENT_EPSILON_SEC = 0.05
const RENDER_SYNC_PENDING_INTENT_MAX_MS = 1500
const RENDER_SYNC_RECENT_INTENT_CONFIRM_MS = 1000
const RENDER_SYNC_POSITION_HOLD_MAX_MS = 700

type PendingRenderSeekIntent = {
  seconds: number
  startedAtMs: number
}

type PlaybackSample = {
  positionSec: number
  renderedSec: number
  rate: number
  atMs: number
}

const followsRenderedAudio = (
  previous: PlaybackSample | null,
  sample: PlaybackSample,
  loop: ReturnType<typeof resolveDeckRenderLoopRange>,
  previewDriftSec: number | null
) => {
  if (!previous || !(sample.renderedSec > 0)) return false
  const playedSec = sample.renderedSec - previous.renderedSec
  // IPC 广播使用毫秒整数时间戳，同一缓冲的广播可能比刚处理的命令快照早不到 1ms。
  if (playedSec < 0 || sample.atMs + 1 < previous.atMs) return false
  // 只消除音频缓冲与快照取样之间的时差。真正的断流、跳转和相位校正仍跟随原生位置。
  if (Math.abs(playedSec - (sample.atMs - previous.atMs) / 1000) > 0.05) return false
  // 两次快照之间可能有多次实时调速。画面已逐帧累积各段速度，不能按旧倍率重算整段。
  if (previewDriftSec !== null) return previewDriftSec <= 0.05
  const expected = shiftHorizontalBrowseLoopClock(
    previous.positionSec,
    playedSec * previous.rate,
    loop
  )
  return resolveHorizontalBrowseLoopClockDriftSec(sample.positionSec, expected, loop) < 0.000001
}

const TIMELINE_ZERO_EPSILON_SEC = 0.0001
const normalizeTimelineSeconds = (seconds: number) => {
  const numeric = Number(seconds)
  return Number.isFinite(numeric) ? numeric : 0
}

const resolveDeckRenderLimitSec = (snapshot: HorizontalBrowseTransportDeckSnapshot) => {
  const effectiveDurationSec = Math.max(0, Number(snapshot.effectiveDurationSec) || 0)
  if (effectiveDurationSec > 0) return effectiveDurationSec
  return Math.max(0, Number(snapshot.durationSec) || 0)
}

const resolveDeckRenderLoopRange = (snapshot: HorizontalBrowseTransportDeckSnapshot) =>
  snapshot.loopActive
    ? {
        startSec: snapshot.loopStartSec,
        endSec: snapshot.loopEndSec,
        pendingEntry: snapshot.loopPendingEntry
      }
    : null

// 预滚会正常穿过零点。已经进入音频区间后，解码暂时断流时应停在原生位置，
// 不能退回几秒甚至几分钟前的显示时钟基准，也不能把中断时间算进下一帧。
const isDeckAwaitingAudio = (snapshot: HorizontalBrowseTransportDeckSnapshot) =>
  snapshot.playing && !snapshot.playingAudible && snapshot.renderCurrentSec >= 0

const resolveDeckReachedRenderEndSec = (snapshot: HorizontalBrowseTransportDeckSnapshot) => {
  const endSec = resolveDeckRenderLimitSec(snapshot)
  return snapshot.playing &&
    !snapshot.playingAudible &&
    endSec > 0 &&
    snapshot.renderCurrentSec >= endSec
    ? endSec
    : null
}

const assignDeckRenderCurrentSeconds = (
  deck: DeckKey,
  seconds: number,
  topDeckRenderCurrentSeconds: { value: number },
  bottomDeckRenderCurrentSeconds: { value: number },
  atMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
) => {
  if (deck === 'top') {
    topDeckRenderCurrentSeconds.value = seconds
    publishHorizontalBrowseLinkedGridRenderClock('up', seconds, atMs)
    return
  }
  bottomDeckRenderCurrentSeconds.value = seconds
  publishHorizontalBrowseLinkedGridRenderClock('down', seconds, atMs)
}

export const useHorizontalBrowseRenderSync = (params: UseHorizontalBrowseRenderSyncParams) => {
  const topDeckRenderCurrentSeconds = ref(0)
  const bottomDeckRenderCurrentSeconds = ref(0)
  const topDeckPlaybackSyncRevision = ref(0)
  const bottomDeckPlaybackSyncRevision = ref(0)
  const auditionPresentationSuspended = ref(false)
  const auditionPresentationFrozenSec: Record<DeckKey, number> = {
    top: 0,
    bottom: 0
  }

  const deckRenderSyncBaseSec = reactive<Record<DeckKey, number>>({
    top: 0,
    bottom: 0
  })
  const deckRenderSyncBaseAtMs = reactive<Record<DeckKey, number>>({
    top: 0,
    bottom: 0
  })
  const deckRenderTimelineSignature = reactive<Record<DeckKey, string>>({
    top: '',
    bottom: ''
  })
  const deckRenderStateRevision = reactive<Record<DeckKey, number>>({
    top: 0,
    bottom: 0
  })
  const pendingRenderSeekIntent = reactive<Record<DeckKey, PendingRenderSeekIntent | null>>({
    top: null,
    bottom: null
  })
  const pendingRenderPositionHold = reactive<Record<DeckKey, PendingRenderSeekIntent | null>>({
    top: null,
    bottom: null
  })
  const recentRenderSeekIntent = reactive<Record<DeckKey, PendingRenderSeekIntent | null>>({
    top: null,
    bottom: null
  })

  let renderSyncRaf = 0
  let transportSnapshotInFlight = false
  let lastTransportSnapshotAt = 0

  const resolveAuditionSuspended = () =>
    auditionPresentationSuspended.value || params.nativeTransport.state?.auditionSuspended === true

  const lastClockPlaybackRate: Record<DeckKey, number | null> = {
    top: null,
    bottom: null
  }
  const lastPlaybackSample: Record<DeckKey, PlaybackSample | null> = { top: null, bottom: null }
  const liveRateSinceSnapshot: Record<DeckKey, boolean> = { top: false, bottom: false }

  const estimateDeckRenderCurrentSeconds = (deck: DeckKey, nowMs = performance.now()) => {
    if (auditionPresentationSuspended.value) {
      return auditionPresentationFrozenSec[deck]
    }
    const pendingHold = pendingRenderPositionHold[deck]
    if (pendingHold && nowMs - pendingHold.startedAtMs < RENDER_SYNC_POSITION_HOLD_MAX_MS) {
      return pendingHold.seconds
    }
    const pendingIntent = pendingRenderSeekIntent[deck]
    if (pendingIntent) return pendingIntent.seconds
    const snapshot = params.resolveTransportDeckSnapshot(deck)
    const renderLimitSec = resolveDeckRenderLimitSec(snapshot)
    // Once audio reaches the tail, pin to its final position instead of the old clock base.
    const reachedEndSec = resolveDeckReachedRenderEndSec(snapshot)
    if (reachedEndSec !== null) return reachedEndSec
    if (isDeckAwaitingAudio(snapshot) || params.nativeTransport.state?.outputInterrupted) {
      return normalizeTimelineSeconds(snapshot.renderCurrentSec)
    }
    const liveClockRate = params.nativeTransport.resolveLiveClockPlaybackRate?.(deck)
    if (liveClockRate != null) liveRateSinceSnapshot[deck] = true
    const playbackRate = Math.max(0.25, Number(liveClockRate ?? snapshot.playbackRate) || 1)
    const previousClockRate = lastClockPlaybackRate[deck]
    const baseSec = normalizeTimelineSeconds(deckRenderSyncBaseSec[deck])
    const baseAtMs = Math.max(0, Number(deckRenderSyncBaseAtMs[deck]) || 0)
    const canEstimatePlayback =
      !resolveAuditionSuspended() &&
      baseAtMs > 0 &&
      (snapshot.playingAudible || (snapshot.playing && baseSec < 0))
    if (canEstimatePlayback && previousClockRate != null) {
      const rebased = rebaseHorizontalBrowsePlaybackClock(
        deckRenderSyncBaseSec[deck],
        deckRenderSyncBaseAtMs[deck],
        previousClockRate,
        playbackRate,
        nowMs
      )
      deckRenderSyncBaseSec[deck] = rebased.baseSec
      deckRenderSyncBaseAtMs[deck] = rebased.baseAtMs
    }
    lastClockPlaybackRate[deck] = playbackRate
    const nextBaseSec = normalizeTimelineSeconds(deckRenderSyncBaseSec[deck])
    const nextBaseAtMs = Math.max(0, Number(deckRenderSyncBaseAtMs[deck]) || 0)
    const deltaSec = canEstimatePlayback ? Math.max(0, nowMs - nextBaseAtMs) / 1000 : 0
    const linearSec = nextBaseSec + deltaSec * playbackRate
    const nextSec = canEstimatePlayback
      ? resolveHorizontalBrowseLoopPlaybackSeconds(linearSec, resolveDeckRenderLoopRange(snapshot))
      : linearSec
    return renderLimitSec > 0 ? Math.min(renderLimitSec, nextSec) : nextSec
  }

  const resolveDeckRenderCurrentSeconds = (deck: DeckKey, nowMs?: number) =>
    estimateDeckRenderCurrentSeconds(deck, nowMs)

  // 只有时间线坐标会变的字段才能触发渲染重锚；解码/可听状态变化不能打断负时间外推。
  const buildDeckRenderTimelineSignature = (snapshot: HorizontalBrowseTransportDeckSnapshot) =>
    [
      snapshot.label || '',
      snapshot.loaded ? 1 : 0,
      snapshot.playing ? 1 : 0,
      isDeckAwaitingAudio(snapshot) ? 1 : 0,
      params.nativeTransport.state?.outputInterrupted ? 1 : 0,
      resolveDeckReachedRenderEndSec(snapshot) !== null ? 1 : 0,
      Number(snapshot.durationSec || 0).toFixed(3),
      Number(snapshot.effectiveDurationSec || 0).toFixed(3),
      snapshot.loopActive ? 1 : 0,
      Number(snapshot.loopStartSec || 0).toFixed(6),
      Number(snapshot.loopEndSec || 0).toFixed(6)
    ].join('|')

  const resolveTransportStateRevision = () => {
    const revision = Number(params.nativeTransport.state?.stateRevision)
    return Number.isFinite(revision) ? Math.max(0, Math.floor(revision)) : 0
  }

  const resolveForcedDecks = (target?: HorizontalBrowseRenderSyncTarget) => {
    if (!target) return new Set<DeckKey>()
    if (target === 'all') return new Set<DeckKey>(['top', 'bottom'])
    return new Set<DeckKey>(Array.isArray(target) ? target : [target])
  }

  const bumpDeckPlaybackSyncRevision = (deck: DeckKey) => {
    if (deck === 'top') {
      topDeckPlaybackSyncRevision.value += 1
      return
    }
    bottomDeckPlaybackSyncRevision.value += 1
  }

  const resolveSnapshotSecondsOnLeaderClock = (
    deck: DeckKey,
    snapshotAtMs: number,
    snapshotSec: number
  ) => {
    const follower = params.resolveTransportDeckSnapshot(deck)
    const leaderDeck = deck === 'top' ? 'bottom' : 'top'
    const leader = params.resolveTransportDeckSnapshot(leaderDeck)
    const liveRate = params.nativeTransport.resolveLiveClockPlaybackRate?.(deck)
    const liveLeaderRate = params.nativeTransport.resolveLiveClockPlaybackRate?.(leaderDeck)
    if (
      (follower.loopActive && follower.loopEndSec <= follower.loopStartSec) ||
      (leader.loopActive && leader.loopEndSec <= leader.loopStartSec) ||
      resolveAuditionSuspended() ||
      !deckRenderTimelineSignature[leaderDeck] ||
      deckRenderSyncBaseAtMs[leaderDeck] > snapshotAtMs + 1 ||
      pendingRenderSeekIntent[leaderDeck] ||
      pendingRenderPositionHold[leaderDeck] ||
      (liveRate == null) !== (liveLeaderRate == null)
    ) {
      return null
    }
    const leaderRate = Number(liveLeaderRate ?? leader.playbackRate)
    const followerRate = Number(liveRate ?? follower.playbackRate)
    if (!(leaderRate > 0) || !(followerRate > 0)) return null
    // 同一快照里的两轨属于同一音频缓冲。用其相对位置接入 Master 的平滑时钟，
    // 避免单独 force 从轨时把 IPC 延迟/缓冲采样差变成永久显示偏移；不改变音频相位。
    const leaderClockDeltaSec = resolveHorizontalBrowseLoopClockDeltaSec(
      estimateDeckRenderCurrentSeconds(leaderDeck, snapshotAtMs),
      normalizeTimelineSeconds(leader.renderCurrentSec),
      resolveDeckRenderLoopRange(leader)
    )
    return shiftHorizontalBrowseLoopClock(
      snapshotSec,
      leaderClockDeltaSec * (followerRate / leaderRate),
      resolveDeckRenderLoopRange(follower)
    )
  }

  const syncDeckFromSnapshot = (
    deck: DeckKey,
    snapshotAtMs: number,
    renderNowMs: number,
    force: boolean,
    forceRevision: boolean,
    preserveRevision: boolean,
    followLeader: boolean
  ) => {
    if (auditionPresentationSuspended.value) {
      assignDeckRenderCurrentSeconds(
        deck,
        auditionPresentationFrozenSec[deck],
        topDeckRenderCurrentSeconds,
        bottomDeckRenderCurrentSeconds,
        renderNowMs
      )
      return
    }
    const snapshot = params.resolveTransportDeckSnapshot(deck)
    const rawSnapshotSec = normalizeTimelineSeconds(snapshot.renderCurrentSec)
    const estimatedSec = estimateDeckRenderCurrentSeconds(deck, snapshotAtMs)
    const renderEstimatedSec = estimateDeckRenderCurrentSeconds(deck, renderNowMs)
    const pendingHold = pendingRenderPositionHold[deck]
    const holdExpired =
      pendingHold && renderNowMs - pendingHold.startedAtMs >= RENDER_SYNC_POSITION_HOLD_MAX_MS
    const holdConfirmed =
      pendingHold &&
      Math.abs(rawSnapshotSec - pendingHold.seconds) <= RENDER_SYNC_FULL_SYNC_PHASE_REANCHOR_SEC
    if (pendingHold && !holdExpired && !holdConfirmed) {
      assignDeckRenderCurrentSeconds(
        deck,
        pendingHold.seconds,
        topDeckRenderCurrentSeconds,
        bottomDeckRenderCurrentSeconds
      )
      return
    }
    pendingRenderPositionHold[deck] = null
    const pendingIntent = pendingRenderSeekIntent[deck]
    let confirmedPendingIntent = false
    let adoptNativePosition = false
    if (pendingIntent) {
      const intentAgeMs = renderNowMs - pendingIntent.startedAtMs
      const intentExpired = intentAgeMs >= RENDER_SYNC_PENDING_INTENT_MAX_MS
      // 很短的负时间预滚可能在首个快照前已播过零点。用原始请求时间核对，
      // 不能让每个未确认的快照重置超时，也不能让另一轨的 force 提前取消预滚。
      const negativeIntent = pendingIntent.seconds < -TIMELINE_ZERO_EPSILON_SEC
      const crossedZero = negativeIntent && rawSnapshotSec >= -TIMELINE_ZERO_EPSILON_SEC
      const expectedSec =
        pendingIntent.seconds +
        (Math.max(0, snapshotAtMs - pendingIntent.startedAtMs) / 1000) * snapshot.playbackRate
      // 回 Cue 先收到暂停快照，随后才收到 seek。暂停位置没有播放推进量，
      // 不能用播放中的 50ms 容差把旧位置当成已抵达 Cue。
      const confirmationEpsilon = snapshot.playing
        ? RENDER_SYNC_PENDING_INTENT_EPSILON_SEC
        : TIMELINE_ZERO_EPSILON_SEC
      const intentConfirmed = crossedZero
        ? snapshot.playingAudible &&
          expectedSec >= -TIMELINE_ZERO_EPSILON_SEC &&
          Math.abs(rawSnapshotSec - expectedSec) <= RENDER_SYNC_PENDING_INTENT_EPSILON_SEC
        : Math.abs(rawSnapshotSec - pendingIntent.seconds) <= confirmationEpsilon
      if ((!force || crossedZero) && !intentConfirmed && !intentExpired) {
        assignDeckRenderCurrentSeconds(
          deck,
          pendingIntent.seconds,
          topDeckRenderCurrentSeconds,
          bottomDeckRenderCurrentSeconds,
          renderNowMs
        )
        return
      }
      // intent 过期但 native snapshot 仍未确认到目标位置（连续快速 seek 时 snapshot 滞后）：
      // 不要 reanchor 回滞后的 snapshotSec（那会让渲染位置一次性回退到旧位置，造成抽动），
      // 而是把渲染基准锚定到 intent 目标值继续。后续 snapshot 一旦真正到位会通过正常 reanchor 修正。
      if (!force && intentExpired && !intentConfirmed && !negativeIntent) {
        const expiredIntentSec = pendingIntent.seconds
        pendingRenderSeekIntent[deck] = null
        deckRenderSyncBaseSec[deck] = expiredIntentSec
        deckRenderSyncBaseAtMs[deck] = renderNowMs
        deckRenderTimelineSignature[deck] = buildDeckRenderTimelineSignature(snapshot)
        deckRenderStateRevision[deck] = resolveTransportStateRevision()
        assignDeckRenderCurrentSeconds(
          deck,
          expiredIntentSec,
          topDeckRenderCurrentSeconds,
          bottomDeckRenderCurrentSeconds
        )
        return
      }
      pendingRenderSeekIntent[deck] = null
      confirmedPendingIntent = intentConfirmed
      adoptNativePosition = negativeIntent
    }
    const signature = buildDeckRenderTimelineSignature(snapshot)
    const previousSignature = deckRenderTimelineSignature[deck]
    const signatureChanged = previousSignature !== signature
    const transportStateRevision = resolveTransportStateRevision()
    const previousStateRevision = deckRenderStateRevision[deck]
    const stateRevisionChanged =
      transportStateRevision > 0 &&
      previousStateRevision > 0 &&
      transportStateRevision !== previousStateRevision
    const auditionSuspended = resolveAuditionSuspended()
    const playbackSnapshotAuthoritative =
      auditionSuspended || !snapshot.playing || snapshot.playingAudible
    const previousBaseAtMs = deckRenderSyncBaseAtMs[deck]
    const stalePlayingSnapshot =
      !force &&
      !auditionSuspended &&
      snapshot.playing &&
      previousSignature === signature &&
      snapshotAtMs + 1 < previousBaseAtMs
    if (stalePlayingSnapshot) {
      const nextSec = estimateDeckRenderCurrentSeconds(deck, renderNowMs)
      assignDeckRenderCurrentSeconds(
        deck,
        nextSec,
        topDeckRenderCurrentSeconds,
        bottomDeckRenderCurrentSeconds,
        renderNowMs
      )
      return
    }
    // 先用原生位置确认拖动/跳转，再把同一缓冲中的从轨投影到 Master 的显示时刻。
    const pairedSec = followLeader
      ? resolveSnapshotSecondsOnLeaderClock(deck, snapshotAtMs, rawSnapshotSec)
      : null
    const snapshotSec = pairedSec ?? rawSnapshotSec
    const loopRange = resolveDeckRenderLoopRange(snapshot)
    const lastSample = lastPlaybackSample[deck]
    const sample: PlaybackSample = {
      positionSec: rawSnapshotSec,
      renderedSec: snapshot.renderedPlaybackSec,
      rate: snapshot.playbackRate,
      atMs: snapshotAtMs
    }
    const rateChanged = lastSample && Math.abs(sample.rate - lastSample.rate) >= 0.000001
    const driftSec = resolveHorizontalBrowseLoopClockDriftSec(snapshotSec, estimatedSec, loopRange)
    const continuous =
      !signatureChanged &&
      snapshot.playingAudible &&
      !pendingIntent &&
      !pendingHold &&
      followsRenderedAudio(
        lastSample,
        sample,
        loopRange,
        liveRateSinceSnapshot[deck] ? driftSec : null
      )
    const reanchorDriftSec =
      !continuous && loopRange && loopRange.endSec > loopRange.startSec
        ? Math.min(
            RENDER_SYNC_FULL_SYNC_PHASE_REANCHOR_SEC,
            (loopRange.endSec - loopRange.startSec) * 0.1
          )
        : RENDER_SYNC_REANCHOR_DRIFT_SEC
    const recentIntent = recentRenderSeekIntent[deck]
    const recentIntentAgeMs = recentIntent
      ? Math.max(0, renderNowMs - recentIntent.startedAtMs)
      : Number.POSITIVE_INFINITY
    const forceConfirmsRecentIntent =
      force &&
      !confirmedPendingIntent &&
      !!recentIntent &&
      recentIntentAgeMs <= RENDER_SYNC_RECENT_INTENT_CONFIRM_MS &&
      Math.abs(rawSnapshotSec - recentIntent.seconds) <= RENDER_SYNC_PENDING_INTENT_EPSILON_SEC
    // Native 只校正跟随轨的相位；另一轨的 Cue 也会更新全局版本，不能因此重置 Master 时钟。
    const fullSyncPhaseChanged =
      stateRevisionChanged &&
      !snapshot.leader &&
      snapshot.syncEnabled &&
      snapshot.syncLock === 'full' &&
      playbackSnapshotAuthoritative &&
      driftSec >= RENDER_SYNC_FULL_SYNC_PHASE_REANCHOR_SEC
    const shouldReanchor =
      force ||
      adoptNativePosition ||
      (pairedSec !== null && driftSec >= RENDER_SYNC_RELATIVE_DRIFT_SEC) ||
      auditionSuspended ||
      !previousSignature ||
      !snapshot.playing ||
      signatureChanged ||
      (rateChanged && !continuous) ||
      fullSyncPhaseChanged ||
      (playbackSnapshotAuthoritative && driftSec >= reanchorDriftSec)
    const shouldBumpPlaybackRevision =
      !preserveRevision &&
      ((shouldReanchor && forceRevision) ||
        (shouldReanchor &&
          !confirmedPendingIntent &&
          !forceConfirmsRecentIntent &&
          (force ||
            fullSyncPhaseChanged ||
            (snapshot.playing &&
              (!previousSignature || driftSec >= RENDER_SYNC_REANCHOR_DRIFT_SEC)))))
    const visualPending = params.linkedGridVisualPending?.() === true
    const suppressedByVisualPending = visualPending && !force

    if (suppressedByVisualPending) {
      assignDeckRenderCurrentSeconds(
        deck,
        renderEstimatedSec,
        topDeckRenderCurrentSeconds,
        bottomDeckRenderCurrentSeconds,
        renderNowMs
      )
      return
    }

    if (shouldReanchor) {
      deckRenderSyncBaseSec[deck] = snapshotSec
      deckRenderSyncBaseAtMs[deck] = snapshotAtMs
      if (shouldBumpPlaybackRevision) {
        bumpDeckPlaybackSyncRevision(deck)
      }
    }
    deckRenderTimelineSignature[deck] = signature
    lastPlaybackSample[deck] = sample
    liveRateSinceSnapshot[deck] =
      params.nativeTransport.resolveLiveClockPlaybackRate?.(deck) != null
    deckRenderStateRevision[deck] = transportStateRevision

    const nextSec = shouldReanchor
      ? estimateDeckRenderCurrentSeconds(deck, renderNowMs)
      : renderEstimatedSec
    assignDeckRenderCurrentSeconds(
      deck,
      nextSec,
      topDeckRenderCurrentSeconds,
      bottomDeckRenderCurrentSeconds,
      renderNowMs
    )
  }

  const syncDeckRenderState = (
    input: number | HorizontalBrowseRenderSyncOptions = performance.now()
  ) => {
    const nowMs = typeof input === 'number' ? input : (input.nowMs ?? performance.now())
    const snapshotAtMs = typeof input === 'number' ? nowMs : (input.snapshotAtMs ?? nowMs)
    const forcedDecks = resolveForcedDecks(typeof input === 'number' ? undefined : input.force)
    const forceRevision = typeof input === 'number' ? false : input.forceRevision === true
    const preserveRevision = typeof input === 'number' ? false : input.preserveRevision === true
    // 先处理实际 Master，再投影从轨。单独 force Master 后也要同步从轨的相对位置，
    // 双轨一起 force 时两者已经使用同一快照，不再引入旧时钟。
    const top = params.resolveTransportDeckSnapshot('top')
    const bottom = params.resolveTransportDeckSnapshot('bottom')
    const leader = resolveHorizontalBrowseSyncedPlaybackLeader(top, bottom)
    const first = leader ?? 'top'
    const second = first === 'top' ? 'bottom' : 'top'
    const syncDeck = (deck: DeckKey, followLeader = false) =>
      syncDeckFromSnapshot(
        deck,
        snapshotAtMs,
        nowMs,
        forcedDecks.has(deck),
        forceRevision && forcedDecks.has(deck),
        preserveRevision,
        followLeader
      )
    if (!forcedDecks.size || forcedDecks.has(first)) {
      syncDeck(first)
    } else if (leader) {
      assignDeckRenderCurrentSeconds(
        first,
        estimateDeckRenderCurrentSeconds(first, nowMs),
        topDeckRenderCurrentSeconds,
        bottomDeckRenderCurrentSeconds,
        nowMs
      )
    }
    if (!forcedDecks.size || forcedDecks.has(second) || leader) {
      // 单独起播时，Loop 的起点已经由原生引擎选定。等两轨都在滚动后再同步环内偏差。
      const startingLoop = forcedDecks.has(second) && (top.loopActive || bottom.loopActive)
      syncDeck(second, leader !== null && forcedDecks.size < 2 && !startingLoop)
    }
    ensureRenderSyncTickScheduled()
  }

  const setAuditionPresentationSuspended = (suspended: boolean) => {
    if (auditionPresentationSuspended.value === suspended) return
    const nowMs = performance.now()
    for (const deck of ['top', 'bottom'] as const) {
      const snapshot = params.resolveTransportDeckSnapshot(deck)
      const frozenSec = normalizeTimelineSeconds(snapshot.renderCurrentSec)
      auditionPresentationFrozenSec[deck] = frozenSec
      deckRenderSyncBaseSec[deck] = frozenSec
      deckRenderSyncBaseAtMs[deck] = nowMs
      assignDeckRenderCurrentSeconds(
        deck,
        frozenSec,
        topDeckRenderCurrentSeconds,
        bottomDeckRenderCurrentSeconds,
        nowMs
      )
    }
    auditionPresentationSuspended.value = suspended
  }

  // 强制把某条 deck 的"渲染当前播放位置"立刻拉到指定秒数。
  // 和 syncDeckRenderState() 读取 nativeTransport snapshot 不同，这里是"目标优先"：
  //   点 cue / 拖动落点 / 概览点击等会发起 seek 的交互，发起瞬间就知道最终要到的位置，
  //   但 nativeTransport.seek 的 IPC 来回要 10~30ms，这期间如果放任：
  //     * startRenderSyncLoop 的 RAF tick 会用 playing=true&baseSec=旧值 继续外推，
  //       把 topDeckRenderCurrentSeconds 往前推；
  //     * HorizontalBrowseRawWaveformDetail 会继续吃旧的 currentSeconds，
  //       previewStartSec / 大波形 canvas 还会沿着旧时间基准往前滚几个像素；
  //   视觉上就是"点了 cue 波形先往前跳一下再顿住"。
  //
  // 通过在 notifyDeckSeekIntent 里先调用本函数，把 baseSec=目标秒、baseAtMs=now、
  // topDeckRenderCurrentSeconds.value=目标秒 一起提交，相当于让所有依赖渲染时间的插值器
  // 立刻 teleport 到新位置：
  //   * RAF tick: pending seek 确认前固定返回目标秒，避免联结模式下另一轨
  //     先沿旧播放状态外推一小段再被 native seek 拉回。
  //   * currentSeconds watcher: 大波形收到新的 topDeckRenderCurrentSeconds 后会立刻把
  //     previewStartSec 推到目标秒对应的位置，不会再沿着旧位置继续外推。
  //   * drawWaveform: previewStartSec 经 watcher → applyPreviewPlaybackPosition 推到
  //     目标秒 - visible/2，配合 rawData 覆盖判断立刻进入 stream-live，用户看到大波形
  //     瞬间锚定在目标位置。
  //
  // 当真正的 nativeTransport.seek IPC 完成后，调用方仍然会 syncDeckRenderState() 兜底一次，
  // 那时 snapshot.renderCurrentSec 已经是目标秒，本函数的提交与之一致，不会造成回跳。
  const applyDeckRenderCurrentSeconds = (deck: DeckKey, seconds: number) => {
    const nowMs = performance.now()
    const snapshot = params.resolveTransportDeckSnapshot(deck)
    const renderLimitSec = resolveDeckRenderLimitSec(snapshot)
    const normalizedSeconds = normalizeTimelineSeconds(seconds)
    const safeSeconds =
      renderLimitSec > 0 ? Math.min(normalizedSeconds, renderLimitSec) : normalizedSeconds
    pendingRenderPositionHold[deck] = null
    pendingRenderSeekIntent[deck] = {
      seconds: safeSeconds,
      startedAtMs: nowMs
    }
    recentRenderSeekIntent[deck] = {
      seconds: safeSeconds,
      startedAtMs: nowMs
    }
    deckRenderSyncBaseSec[deck] = safeSeconds
    deckRenderSyncBaseAtMs[deck] = nowMs
    bumpDeckPlaybackSyncRevision(deck)
    assignDeckRenderCurrentSeconds(
      deck,
      safeSeconds,
      topDeckRenderCurrentSeconds,
      bottomDeckRenderCurrentSeconds,
      nowMs
    )
    ensureRenderSyncTickScheduled()
  }

  const holdDeckRenderCurrentSeconds = (deck: DeckKey, seconds: number) => {
    const nowMs = performance.now()
    const snapshot = params.resolveTransportDeckSnapshot(deck)
    const renderLimitSec = resolveDeckRenderLimitSec(snapshot)
    const normalizedSeconds = normalizeTimelineSeconds(seconds)
    const safeSeconds =
      renderLimitSec > 0 ? Math.min(normalizedSeconds, renderLimitSec) : normalizedSeconds
    pendingRenderPositionHold[deck] = {
      seconds: safeSeconds,
      startedAtMs: nowMs
    }
    deckRenderSyncBaseSec[deck] = safeSeconds
    deckRenderSyncBaseAtMs[deck] = nowMs
    assignDeckRenderCurrentSeconds(
      deck,
      safeSeconds,
      topDeckRenderCurrentSeconds,
      bottomDeckRenderCurrentSeconds,
      nowMs
    )
    ensureRenderSyncTickScheduled()
  }

  const startDeckRenderPlaybackClock = (deck: DeckKey, seconds: number) => {
    const nowMs = performance.now()
    const snapshot = params.resolveTransportDeckSnapshot(deck)
    const renderLimitSec = resolveDeckRenderLimitSec(snapshot)
    const normalizedSeconds = normalizeTimelineSeconds(seconds)
    const safeSeconds =
      renderLimitSec > 0 ? Math.min(normalizedSeconds, renderLimitSec) : normalizedSeconds
    pendingRenderPositionHold[deck] = null
    pendingRenderSeekIntent[deck] = null
    deckRenderSyncBaseSec[deck] = safeSeconds
    deckRenderSyncBaseAtMs[deck] = nowMs
    assignDeckRenderCurrentSeconds(
      deck,
      safeSeconds,
      topDeckRenderCurrentSeconds,
      bottomDeckRenderCurrentSeconds,
      nowMs
    )
    ensureRenderSyncTickScheduled()
  }

  const syncNativeTransportNow = async () => {
    const snapshotAtMs = performance.now()
    await params.nativeTransport.snapshot(snapshotAtMs)
    syncDeckRenderState({
      nowMs: performance.now(),
      snapshotAtMs
    })
  }

  const markTransportStateFresh = (nowMs = performance.now()) => {
    lastTransportSnapshotAt = nowMs
  }

  let renderSyncActive = false
  let activeLoopPlaybackTickHandler: ((deck: DeckKey) => void) | null = null
  let idleSnapshotTimer: ReturnType<typeof setInterval> | null = null
  let stopRenderSyncPlayingWatch: WatchStopHandle | null = null

  const needsActiveRenderSyncFrame = () =>
    params.resolveDeckPlaying('top') ||
    params.resolveDeckPlaying('bottom') ||
    Boolean(pendingRenderSeekIntent.top) ||
    Boolean(pendingRenderSeekIntent.bottom) ||
    Boolean(pendingRenderPositionHold.top) ||
    Boolean(pendingRenderPositionHold.bottom) ||
    Boolean(params.linkedGridVisualPending?.())

  const pollFallbackSnapshotIfDue = (nowMs: number, playing: boolean) => {
    const pollIntervalMs = playing
      ? TRANSPORT_SNAPSHOT_FALLBACK_INTERVAL_PLAYING_MS
      : TRANSPORT_SNAPSHOT_FALLBACK_INTERVAL_IDLE_MS
    if (!transportSnapshotInFlight && nowMs - lastTransportSnapshotAt >= pollIntervalMs) {
      transportSnapshotInFlight = true
      markTransportStateFresh(nowMs)
      void syncNativeTransportNow()
        .catch(() => {})
        .finally(() => {
          transportSnapshotInFlight = false
        })
    }
  }

  const runRenderSyncTick = () => {
    renderSyncRaf = 0
    if (!renderSyncActive) return
    const nowMs = performance.now()
    if (!resolveAuditionSuspended() && activeLoopPlaybackTickHandler) {
      activeLoopPlaybackTickHandler('top')
      activeLoopPlaybackTickHandler('bottom')
    }
    const topSeconds = estimateDeckRenderCurrentSeconds('top', nowMs)
    const bottomSeconds = estimateDeckRenderCurrentSeconds('bottom', nowMs)
    topDeckRenderCurrentSeconds.value = topSeconds
    bottomDeckRenderCurrentSeconds.value = bottomSeconds
    publishHorizontalBrowseLinkedGridRenderClockPair(topSeconds, bottomSeconds, nowMs)
    const playing = params.resolveDeckPlaying('top') || params.resolveDeckPlaying('bottom')
    pollFallbackSnapshotIfDue(nowMs, playing)
    if (needsActiveRenderSyncFrame()) {
      renderSyncRaf = requestAnimationFrame(runRenderSyncTick)
    }
  }

  const ensureRenderSyncTickScheduled = () => {
    if (!renderSyncActive || renderSyncRaf) return
    if (!needsActiveRenderSyncFrame()) return
    renderSyncRaf = requestAnimationFrame(runRenderSyncTick)
  }

  const stopRenderSyncLoop = () => {
    renderSyncActive = false
    activeLoopPlaybackTickHandler = null
    if (idleSnapshotTimer !== null) {
      clearInterval(idleSnapshotTimer)
      idleSnapshotTimer = null
    }
    if (stopRenderSyncPlayingWatch) {
      stopRenderSyncPlayingWatch()
      stopRenderSyncPlayingWatch = null
    }
    if (renderSyncRaf) {
      cancelAnimationFrame(renderSyncRaf)
      renderSyncRaf = 0
    }
    transportSnapshotInFlight = false
  }

  const startRenderSyncLoop = (handleDeckLoopPlaybackTick: (deck: DeckKey) => void) => {
    stopRenderSyncLoop()
    renderSyncActive = true
    activeLoopPlaybackTickHandler = handleDeckLoopPlaybackTick
    stopRenderSyncPlayingWatch = watch(
      () => params.resolveDeckPlaying('top') || params.resolveDeckPlaying('bottom'),
      (playing) => {
        if (playing) ensureRenderSyncTickScheduled()
      }
    )
    idleSnapshotTimer = setInterval(() => {
      if (!renderSyncActive || renderSyncRaf) return
      const nowMs = performance.now()
      const playing = params.resolveDeckPlaying('top') || params.resolveDeckPlaying('bottom')
      if (playing) {
        ensureRenderSyncTickScheduled()
        return
      }
      pollFallbackSnapshotIfDue(nowMs, false)
    }, TRANSPORT_SNAPSHOT_FALLBACK_INTERVAL_IDLE_MS)
    runRenderSyncTick()
  }

  return {
    topDeckRenderCurrentSeconds,
    bottomDeckRenderCurrentSeconds,
    topDeckPlaybackSyncRevision,
    bottomDeckPlaybackSyncRevision,
    auditionPresentationSuspended,
    resolveDeckRenderCurrentSeconds,
    syncDeckRenderState,
    setAuditionPresentationSuspended,
    markTransportStateFresh,
    applyDeckRenderCurrentSeconds,
    holdDeckRenderCurrentSeconds,
    startDeckRenderPlaybackClock,
    startRenderSyncLoop,
    stopRenderSyncLoop
  }
}
