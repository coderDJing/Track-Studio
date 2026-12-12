import { describe, expect, it, vi } from 'vitest'
import {
  createEmptyHorizontalBrowseTransportSnapshot,
  type HorizontalBrowseDeckKey
} from '@shared/horizontalBrowseTransport'
import { useHorizontalBrowseRenderSync } from './useHorizontalBrowseRenderSync'

const createPlayingSnapshot = () => {
  const snapshot = { ...createEmptyHorizontalBrowseTransportSnapshot(), stateRevision: 1 }
  snapshot.top = {
    ...snapshot.top,
    label: 'top',
    loaded: true,
    playing: true,
    playingAudible: true,
    durationSec: 180,
    effectiveDurationSec: 180,
    currentSec: 11.188552,
    renderCurrentSec: 11.188552,
    playbackRate: 1,
    syncEnabled: true,
    syncLock: 'full',
    leader: true
  }
  snapshot.bottom = {
    ...snapshot.bottom,
    label: 'bottom',
    loaded: true,
    playing: true,
    playingAudible: true,
    durationSec: 180,
    effectiveDurationSec: 180,
    currentSec: 3.907291,
    renderCurrentSec: 3.907291,
    playbackRate: 123 / 126,
    syncEnabled: true,
    syncLock: 'full',
    leader: false
  }
  return snapshot
}

const createRenderSync = (
  linkedGridVisualPending: () => boolean,
  resolveLiveClockPlaybackRate?: (deck: HorizontalBrowseDeckKey) => number | null
) => {
  const snapshot = createPlayingSnapshot()
  const resolveDeckSnapshot = (deck: HorizontalBrowseDeckKey) =>
    deck === 'top' ? snapshot.top : snapshot.bottom
  return {
    snapshot,
    renderSync: useHorizontalBrowseRenderSync({
      nativeTransport: {
        state: snapshot,
        resolveLiveClockPlaybackRate,
        snapshot: vi.fn(async () => snapshot)
      },
      resolveTransportDeckSnapshot: resolveDeckSnapshot,
      resolveDeckPlaying: (deck) => resolveDeckSnapshot(deck).playing,
      linkedGridVisualPending
    })
  }
}

describe('useHorizontalBrowseRenderSync', () => {
  it('同一缓冲内交接 Master 时，取整后早到 0.6ms 的快照不能把回环时钟拉回音频位置', () => {
    const { snapshot, renderSync } = createRenderSync(() => false)
    Object.assign(snapshot.top, {
      renderCurrentSec: 10,
      renderedPlaybackSec: 5,
      loopActive: true,
      loopStartSec: 10,
      loopEndSec: 10.5,
      leader: false
    })
    Object.assign(snapshot.bottom, {
      renderCurrentSec: 4,
      renderedPlaybackSec: 5,
      playbackRate: 1,
      leader: true
    })
    renderSync.syncDeckRenderState(1000)
    snapshot.top.renderCurrentSec = 10.1
    snapshot.bottom.renderCurrentSec = 4.1
    snapshot.top.renderedPlaybackSec = snapshot.bottom.renderedPlaybackSec = 5.1
    renderSync.syncDeckRenderState(1108)
    snapshot.top.leader = true
    snapshot.bottom.leader = false
    snapshot.stateRevision++
    renderSync.syncDeckRenderState({ snapshotAtMs: 1107.4, nowMs: 1108.4 })
    expect(renderSync.topDeckRenderCurrentSeconds.value).toBeCloseTo(10.1084, 8)
    expect(renderSync.bottomDeckRenderCurrentSeconds.value).toBeCloseTo(4.1084, 8)
  })

  it.each(['quick', 'loop'] as const)('%s 实时调速不会因中间倍率缺失回跳到音频缓冲边界', (mode) => {
    let live: number | null = null
    const { snapshot, renderSync } = createRenderSync(
      () => false,
      () => live
    )
    for (const deck of [snapshot.top, snapshot.bottom]) {
      Object.assign(deck, { renderCurrentSec: 10, playbackRate: 1, renderedPlaybackSec: 1 })
    }
    if (mode === 'loop')
      Object.assign(snapshot.top, { loopActive: true, loopStartSec: 10, loopEndSec: 10.5 })
    renderSync.syncDeckRenderState(1000)
    live = 1.1
    for (const key of ['top', 'bottom'] as const)
      renderSync.resolveDeckRenderCurrentSeconds(key, 1010)
    if (mode === 'quick') live = null
    for (const deck of [snapshot.top, snapshot.bottom]) {
      Object.assign(deck, {
        renderCurrentSec: 10.045,
        renderedPlaybackSec: 1.042,
        playbackRate: live === null ? 1.1 : 1
      })
    }
    snapshot.stateRevision++
    renderSync.syncDeckRenderState(1050)
    expect(renderSync.topDeckRenderCurrentSeconds.value).toBeCloseTo(10.054, 8)
    expect(renderSync.bottomDeckRenderCurrentSeconds.value).toBeCloseTo(10.054, 8)
  })

  it('拖动 BPM 时只有成对的实时倍率才能用 Master 时钟消除采样偏差', () => {
    let live: number | null = null
    const { snapshot, renderSync } = createRenderSync(
      () => false,
      () => live
    )
    for (const deck of [snapshot.top, snapshot.bottom]) {
      Object.assign(deck, { renderCurrentSec: 10, playbackRate: 1, renderedPlaybackSec: 1 })
    }
    renderSync.syncDeckRenderState(1000)
    live = 1.1
    for (const key of ['top', 'bottom'] as const)
      renderSync.resolveDeckRenderCurrentSeconds(key, 1010)
    for (const deck of [snapshot.top, snapshot.bottom]) {
      Object.assign(deck, { renderCurrentSec: 10.265, renderedPlaybackSec: 1.242 })
    }
    snapshot.stateRevision++
    renderSync.syncDeckRenderState(1250)
    expect(renderSync.bottomDeckRenderCurrentSeconds.value).toBeCloseTo(10.274, 8)
    expect(renderSync.topDeckRenderCurrentSeconds.value).toBeCloseTo(10.274, 8)
    live = null
    for (const deck of [snapshot.top, snapshot.bottom]) {
      Object.assign(deck, {
        renderCurrentSec: 10.32,
        renderedPlaybackSec: 1.292,
        playbackRate: 1.11
      })
    }
    snapshot.stateRevision++
    renderSync.syncDeckRenderState(1300)
    expect(renderSync.bottomDeckRenderCurrentSeconds.value).toBeCloseTo(10.329, 8)
    expect(renderSync.topDeckRenderCurrentSeconds.value).toBeCloseTo(10.329, 8)
  })

  it('长时间滚动后做微量变速不会把新倍率套到已播放的部分', () => {
    const { snapshot, renderSync } = createRenderSync(() => false)
    Object.assign(snapshot.top, { renderCurrentSec: 10, renderedPlaybackSec: 1, playbackRate: 1 })
    renderSync.syncDeckRenderState(1000)
    Object.assign(snapshot.top, {
      renderCurrentSec: 110,
      renderedPlaybackSec: 101,
      playbackRate: 0.99995
    })
    snapshot.stateRevision++
    renderSync.syncDeckRenderState(101000)
    expect(renderSync.resolveDeckRenderCurrentSeconds('top', 101000)).toBeCloseTo(110, 9)
    expect(renderSync.resolveDeckRenderCurrentSeconds('top', 102000)).toBeCloseTo(110.99995, 9)
  })

  it('设备掉线冻结负时间预滚，恢复后不补跑静止时间', () => {
    const { snapshot, renderSync } = createRenderSync(() => false)
    Object.assign(snapshot.top, {
      renderCurrentSec: -2,
      currentSec: -2,
      playingAudible: false,
      playbackRate: 1
    })
    renderSync.syncDeckRenderState(1000)
    expect(renderSync.resolveDeckRenderCurrentSeconds('top', 1250)).toBeCloseTo(-1.75)
    snapshot.outputInterrupted = true
    snapshot.top.renderCurrentSec = -1.7
    renderSync.syncDeckRenderState(1300)
    expect(renderSync.resolveDeckRenderCurrentSeconds('top', 7200)).toBeCloseTo(-1.7)
    snapshot.outputInterrupted = false
    renderSync.syncDeckRenderState(7300)
    expect(renderSync.resolveDeckRenderCurrentSeconds('top', 7500)).toBeCloseTo(-1.5)
  })

  it.each(['tempo', 'loop'] as const)(
    '%s 正常滚动时，不因音频缓冲的取样时刻在两轨上同时倒退',
    (mode) => {
      const { snapshot, renderSync } = createRenderSync(() => false)
      Object.assign(snapshot.top, { renderCurrentSec: 10, playbackRate: 1, renderedPlaybackSec: 5 })
      Object.assign(snapshot.bottom, {
        renderCurrentSec: 4,
        playbackRate: 1,
        renderedPlaybackSec: 5
      })
      if (mode === 'loop')
        Object.assign(snapshot.top, { loopActive: true, loopStartSec: 10, loopEndSec: 10.5 })
      renderSync.syncDeckRenderState(1000)
      let clock = 0
      let actual = 0
      for (let i = 1; i <= 120; i++) {
        const at = 1000 + i * 81
        const delta = i % 2 === 1 ? 0.072 : 0.09
        const rate = mode === 'tempo' ? 1 + 0.15 * Math.sin(i * 0.2) : 1
        clock += 0.081 * snapshot.top.playbackRate
        actual += delta * snapshot.top.playbackRate
        for (const deck of [snapshot.top, snapshot.bottom]) {
          deck.renderedPlaybackSec += delta
          deck.playbackRate = rate
        }
        snapshot.top.renderCurrentSec = 10 + (mode === 'loop' ? actual % 0.5 : actual)
        snapshot.bottom.renderCurrentSec = 4 + actual
        snapshot.stateRevision++
        renderSync.syncDeckRenderState({ snapshotAtMs: at, nowMs: at + 2 })
        const expected = clock + rate * 0.002
        expect(renderSync.bottomDeckRenderCurrentSeconds.value).toBeCloseTo(4 + expected, 7)
        expect(renderSync.topDeckRenderCurrentSeconds.value).toBeCloseTo(
          10 + (mode === 'loop' ? expected % 0.5 : expected),
          7
        )
      }
    }
  )
  it.each(['top', 'bottom'] as const)(
    '%s 正常播放之后音频暂时不可用时停在实际位置，恢复后不补走等待时长',
    (deck) => {
      const { snapshot, renderSync } = createRenderSync(() => false)
      for (const d of [snapshot.top, snapshot.bottom]) {
        Object.assign(d, { syncEnabled: false, syncLock: 'off', playbackRate: 1 })
      }
      snapshot[deck].renderCurrentSec = 3
      renderSync.syncDeckRenderState(1000)
      snapshot[deck].renderCurrentSec = 15.245
      renderSync.syncDeckRenderState(13250)
      snapshot[deck].renderCurrentSec = 15.5
      snapshot[deck].playingAudible = false
      expect(renderSync.resolveDeckRenderCurrentSeconds(deck, 13505)).toBeCloseTo(15.5, 9)
      renderSync.syncDeckRenderState(13510)
      expect(renderSync.resolveDeckRenderCurrentSeconds(deck, 13700)).toBeCloseTo(15.5, 9)
      snapshot[deck].playingAudible = true
      snapshot[deck].renderCurrentSec = 15.51
      renderSync.syncDeckRenderState(13710)
      expect(renderSync.resolveDeckRenderCurrentSeconds(deck, 13740)).toBeCloseTo(15.54, 9)
    }
  )
  it.each(['top', 'bottom'] as const)('%s 回 Cue 先到的暂停快照不能把波形拉回旧位置', (deck) => {
    const { snapshot, renderSync } = createRenderSync(() => false)
    const now = performance.now()
    renderSync.syncDeckRenderState(now)
    renderSync.applyDeckRenderCurrentSeconds(deck, 4)
    const seconds =
      deck === 'top'
        ? renderSync.topDeckRenderCurrentSeconds
        : renderSync.bottomDeckRenderCurrentSeconds
    Object.assign(snapshot[deck], {
      playing: false,
      playingAudible: false,
      renderCurrentSec: 4.018
    })
    renderSync.syncDeckRenderState(now + 10)
    expect(seconds.value).toBe(4)
    snapshot[deck].renderCurrentSec = 4
    renderSync.syncDeckRenderState(now + 20)
    expect(seconds.value).toBe(4)
    snapshot[deck].renderCurrentSec = 5
    renderSync.syncDeckRenderState(now + 30)
    expect(seconds.value).toBe(5)
  })

  it.each(['top', 'bottom'] as const)(
    '%s Master 的音频缓冲和显示时刻不一致时，普通快照和单轨强制同步都保留相对位置',
    (leader) => {
      const { snapshot, renderSync } = createRenderSync(() => false)
      const follower = leader === 'top' ? 'bottom' : 'top'
      Object.assign(snapshot[leader], {
        leader: true,
        syncEnabled: false,
        syncLock: 'off',
        renderCurrentSec: 10,
        playbackRate: 1.2
      })
      Object.assign(snapshot[follower], { leader: false, renderCurrentSec: 4, playbackRate: 0.8 })
      renderSync.syncDeckRenderState(1000)
      const revision =
        follower === 'top'
          ? renderSync.topDeckPlaybackSyncRevision
          : renderSync.bottomDeckPlaybackSyncRevision
      const initialRevision = revision.value
      for (const [step, delayMs] of [8, 17, 3, 12].entries()) {
        const elapsedMs = (step + 1) * 250
        const snapshotAtMs = 1000 + elapsedMs
        const nowMs = snapshotAtMs + 11
        const audioSec = (elapsedMs - delayMs) / 1000
        snapshot[leader].renderCurrentSec = 10 + audioSec * 1.2
        snapshot[follower].renderCurrentSec = 4 + audioSec * 0.8
        snapshot.stateRevision += 1
        renderSync.syncDeckRenderState({ nowMs, snapshotAtMs })
        expect(renderSync.resolveDeckRenderCurrentSeconds(leader, nowMs)).toBeCloseTo(
          10 + (elapsedMs + 11) * 0.0012,
          9
        )
        expect(renderSync.resolveDeckRenderCurrentSeconds(follower, nowMs)).toBeCloseTo(
          4 + (elapsedMs + 11) * 0.0008,
          9
        )
        expect(revision.value).toBe(initialRevision)
      }
      for (const force of [follower, leader] as const) {
        renderSync.syncDeckRenderState({ nowMs: 2020, snapshotAtMs: 2000, force })
        const leaderSec = renderSync.resolveDeckRenderCurrentSeconds(leader, 2040)
        const followerSec = renderSync.resolveDeckRenderCurrentSeconds(follower, 2040)
        expect((leaderSec - 10) / 1.2).toBeCloseTo((followerSec - 4) / 0.8, 9)
      }
    }
  )

  it.each(['top', 'bottom'] as const)(
    '切换到 %s Master 时两轨按同一时刻变速，保留真实相位差',
    (leader) => {
      const { snapshot, renderSync } = createRenderSync(() => false)
      Object.assign(snapshot.top, {
        leader: leader !== 'top',
        playbackRate: 1,
        renderCurrentSec: 10
      })
      Object.assign(snapshot.bottom, {
        leader: leader !== 'bottom',
        playbackRate: 1,
        renderCurrentSec: 4
      })
      renderSync.syncDeckRenderState(1000)
      snapshot.stateRevision += 1
      snapshot.top.leader = leader === 'top'
      snapshot.bottom.leader = leader === 'bottom'
      Object.assign(snapshot.top, { playbackRate: 1.1, renderCurrentSec: 10.193 })
      Object.assign(snapshot.bottom, { playbackRate: 0.9, renderCurrentSec: 4.201 })
      renderSync.syncDeckRenderState({ nowMs: 1210, snapshotAtMs: 1200 })
      expect(renderSync.topDeckRenderCurrentSeconds.value).toBeCloseTo(10.204, 9)
      expect(renderSync.bottomDeckRenderCurrentSeconds.value).toBeCloseTo(4.21, 9)
      snapshot.top.renderCurrentSec += 0.25 * 1.1
      snapshot.bottom.renderCurrentSec += 0.25 * 0.9
      renderSync.syncDeckRenderState({ nowMs: 1460, force: leader })
      const top = renderSync.resolveDeckRenderCurrentSeconds('top', 1480)
      const bottom = renderSync.resolveDeckRenderCurrentSeconds('bottom', 1480)
      expect((top - 10.193) / 1.1).toBeCloseTo((bottom - 4.201) / 0.9, 9)
    }
  )

  it('负时间拖拽后首个快照已经越过零点，不会永久锁住大波形', () => {
    const { snapshot, renderSync } = createRenderSync(() => false)
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000)
    try {
      renderSync.syncDeckRenderState(1000)
      renderSync.applyDeckRenderCurrentSeconds('top', -0.01)
      renderSync.syncDeckRenderState(1005)
      expect(renderSync.topDeckRenderCurrentSeconds.value).toBe(-0.01)
      snapshot.top.renderCurrentSec = 0.01
      renderSync.syncDeckRenderState(1020)
      expect(renderSync.resolveDeckRenderCurrentSeconds('top', 1050)).toBeCloseTo(0.04, 9)
    } finally {
      clock.mockRestore()
    }
  })

  it('负时间跳转未被确认时有超时上限，到期后采用最新播放位置', () => {
    const { snapshot, renderSync } = createRenderSync(() => false)
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000)
    try {
      renderSync.syncDeckRenderState(1000)
      renderSync.applyDeckRenderCurrentSeconds('top', -2)
      for (let at = 1250; at <= 2750; at += 250) {
        snapshot.top.renderCurrentSec = 8 + (at - 1000) / 1000
        renderSync.syncDeckRenderState(at)
      }
      expect(renderSync.resolveDeckRenderCurrentSeconds('top', 3000)).toBeCloseTo(10, 9)
    } finally {
      clock.mockRestore()
    }
  })

  it.each(['top', 'bottom'] as const)(
    '%s Master 关闭 Sync 时，从轨起播沿用主轨时钟并保留 native 相对位置',
    (leader) => {
      const { snapshot, renderSync } = createRenderSync(() => false)
      const follower = leader === 'top' ? 'bottom' : 'top'
      Object.assign(snapshot[leader], {
        leader: true,
        syncEnabled: false,
        syncLock: 'off',
        playbackRate: 1.2,
        renderCurrentSec: 10
      })
      Object.assign(snapshot[follower], {
        leader: false,
        playing: false,
        playingAudible: false,
        playbackRate: 0.8,
        renderCurrentSec: 4
      })
      renderSync.syncDeckRenderState({ nowMs: 1000, snapshotAtMs: 1000 })
      const leaderRevision =
        leader === 'top'
          ? renderSync.topDeckPlaybackSyncRevision
          : renderSync.bottomDeckPlaybackSyncRevision
      const revision = leaderRevision.value

      // 同一音频缓冲中的主从位置；主轨显示时钟仍平滑外推到 10.12。
      snapshot.stateRevision += 1
      snapshot[leader].renderCurrentSec = 10.108
      Object.assign(snapshot[follower], {
        playing: true,
        playingAudible: true,
        renderCurrentSec: 4.072
      })
      renderSync.syncDeckRenderState({ nowMs: 1100, snapshotAtMs: 1100 })
      // 模拟播放命令返回后再次 force 从轨；不能把 IPC 的 20ms 单独加到从轨时钟。
      renderSync.syncDeckRenderState({ nowMs: 1120, force: follower })
      const clock = vi.spyOn(performance, 'now').mockReturnValue(1120)
      try {
        const leaderSec = renderSync.resolveDeckRenderCurrentSeconds(leader)
        const followerSec = renderSync.resolveDeckRenderCurrentSeconds(follower)
        expect(leaderSec).toBeCloseTo(10.144, 9)
        expect(followerSec).toBeCloseTo(4.096, 9)
        expect((followerSec - 4.072) / 0.8).toBeCloseTo((leaderSec - 10.108) / 1.2, 9)
        expect(leaderRevision.value).toBe(revision)
      } finally {
        clock.mockRestore()
      }
    }
  )

  it.each(['sync-off', 'tempo-only', 'leader-paused', 'follower-loop', 'leader-loop'] as const)(
    '起播显示校正不介入 %s',
    (mode) => {
      const { snapshot, renderSync } = createRenderSync(() => false)
      Object.assign(snapshot.top, { playbackRate: 1, renderCurrentSec: 10 })
      Object.assign(snapshot.bottom, { playbackRate: 1, renderCurrentSec: 4 })
      renderSync.syncDeckRenderState({ nowMs: 1000, snapshotAtMs: 1000 })
      if (mode === 'sync-off') snapshot.bottom.syncEnabled = false
      if (mode === 'tempo-only') snapshot.bottom.syncLock = 'tempo-only'
      if (mode === 'leader-paused') snapshot.top.playingAudible = false
      if (mode === 'follower-loop')
        Object.assign(snapshot.bottom, { loopActive: true, loopStartSec: 4, loopEndSec: 5 })
      if (mode === 'leader-loop')
        Object.assign(snapshot.top, { loopActive: true, loopStartSec: 10, loopEndSec: 11 })
      renderSync.syncDeckRenderState({ nowMs: 1120, force: 'bottom' })
      const clock = vi.spyOn(performance, 'now').mockReturnValue(1120)
      try {
        expect(renderSync.resolveDeckRenderCurrentSeconds('bottom')).toBeCloseTo(4, 9)
      } finally {
        clock.mockRestore()
      }
    }
  )

  it.each(['top', 'bottom'] as const)('另一轨反复 Cue 不应重置 %s Master 波形', (deck) => {
    const { snapshot, renderSync } = createRenderSync(() => false)
    const cueDeck = deck === 'top' ? 'bottom' : 'top'
    snapshot[cueDeck].playing = false
    snapshot[cueDeck].leader = false
    Object.assign(snapshot[deck], { leader: true, playbackRate: 1, renderCurrentSec: 10 })
    const playbackRevision =
      deck === 'top'
        ? renderSync.topDeckPlaybackSyncRevision
        : renderSync.bottomDeckPlaybackSyncRevision
    const renderSeconds =
      deck === 'top'
        ? renderSync.topDeckRenderCurrentSeconds
        : renderSync.bottomDeckRenderCurrentSeconds
    renderSync.syncDeckRenderState({ nowMs: 1000, snapshotAtMs: 1000 })
    const revision = playbackRevision.value
    for (let step = 1; step <= 6; step += 1) {
      snapshot.stateRevision += 1
      snapshot[cueDeck].playing = step % 2 === 1
      // Native output buffers and IPC timestamps can differ by a few milliseconds.
      snapshot[deck].renderCurrentSec = 10 + step * 0.2 - 0.008
      renderSync.syncDeckRenderState({ nowMs: 1000 + step * 200, snapshotAtMs: 1000 + step * 200 })
      expect(playbackRevision.value).toBe(revision)
      expect(renderSeconds.value).toBeCloseTo(10 + step * 0.2, 6)
    }
  })

  it('跟随轨的真实相位校正仍会更新波形', () => {
    const { snapshot, renderSync } = createRenderSync(() => false)
    Object.assign(snapshot.bottom, { playbackRate: 1, renderCurrentSec: 10 })
    renderSync.syncDeckRenderState({ nowMs: 1000, snapshotAtMs: 1000 })
    const revision = renderSync.bottomDeckPlaybackSyncRevision.value
    snapshot.stateRevision += 1
    snapshot.top.renderCurrentSec += 0.2
    snapshot.bottom.renderCurrentSec = 10.208
    renderSync.syncDeckRenderState({ nowMs: 1200, snapshotAtMs: 1200 })
    expect(renderSync.bottomDeckPlaybackSyncRevision.value).toBe(revision + 1)
    expect(renderSync.bottomDeckRenderCurrentSeconds.value).toBeCloseTo(10.208, 6)
  })

  it('Master 本轨的主动小幅跳转和明显偏差仍会更新波形', () => {
    const { snapshot, renderSync } = createRenderSync(() => false)
    snapshot.top.renderCurrentSec = 10
    renderSync.syncDeckRenderState({ nowMs: 1000, snapshotAtMs: 1000 })
    const revision = renderSync.topDeckPlaybackSyncRevision.value
    snapshot.stateRevision += 1
    snapshot.top.renderCurrentSec = 10.208
    renderSync.syncDeckRenderState({ nowMs: 1200, snapshotAtMs: 1200, force: 'top' })
    expect(renderSync.topDeckPlaybackSyncRevision.value).toBe(revision + 1)
    expect(renderSync.topDeckRenderCurrentSeconds.value).toBeCloseTo(10.208, 6)
    snapshot.top.renderCurrentSec = 20
    renderSync.syncDeckRenderState({ nowMs: 1400, snapshotAtMs: 1400 })
    expect(renderSync.topDeckPlaybackSyncRevision.value).toBe(revision + 2)
    expect(renderSync.topDeckRenderCurrentSeconds.value).toBe(20)
  })

  it.each([0.5, 0.125, 0.0625, 0.03125, 0.0078125])(
    '两轨短 Loop（%s 秒）每帧回环，无需等待 native 快照',
    (loopDurationSec) => {
      const { snapshot, renderSync } = createRenderSync(() => false)
      for (const deck of ['top', 'bottom'] as const) {
        snapshot[deck].loopActive = true
        snapshot[deck].loopStartSec = 10.123
        snapshot[deck].loopEndSec = 10.123 + loopDurationSec
        snapshot[deck].renderCurrentSec = 10.123 + loopDurationSec * 0.4
        snapshot[deck].playbackRate = 1
      }
      renderSync.syncDeckRenderState({ nowMs: 1000, snapshotAtMs: 1000 })
      const clock = vi.spyOn(performance, 'now').mockReturnValue(1000 + loopDurationSec * 3200)
      try {
        for (const deck of ['top', 'bottom'] as const) {
          expect(renderSync.resolveDeckRenderCurrentSeconds(deck)).toBeCloseTo(
            10.123 + loopDurationSec * 0.6,
            9
          )
        }
      } finally {
        clock.mockRestore()
      }
    }
  )

  it('Loop 快照小幅相位误差及时修正，正常回环不提升播放 revision', () => {
    const { snapshot, renderSync } = createRenderSync(() => false)
    Object.assign(snapshot.top, {
      loopActive: true,
      loopStartSec: 10.123,
      loopEndSec: 10.248,
      renderCurrentSec: 10.173,
      playbackRate: 1
    })
    renderSync.syncDeckRenderState({ nowMs: 1000, snapshotAtMs: 1000 })
    const initialRevision = renderSync.topDeckPlaybackSyncRevision.value
    // Two cycles later native audio is 5 ms behind the visual clock.
    snapshot.top.renderCurrentSec = 10.168
    renderSync.syncDeckRenderState({ nowMs: 1250, snapshotAtMs: 1250 })
    expect(renderSync.topDeckRenderCurrentSeconds.value).toBeCloseTo(10.168, 9)
    expect(renderSync.topDeckPlaybackSyncRevision.value).toBe(initialRevision)
  })

  it.each(['top', 'bottom'] as const)(
    '%s 单轨 Loop 跨界时，另一轨按同一个音频缓冲滚动',
    (loopDeck) => {
      const { snapshot, renderSync } = createRenderSync(() => false)
      Object.assign(snapshot.top, { playbackRate: 1, renderCurrentSec: 10 })
      Object.assign(snapshot.bottom, { playbackRate: 1, renderCurrentSec: 4 })
      const startSec = snapshot[loopDeck].renderCurrentSec
      Object.assign(snapshot[loopDeck], {
        loopActive: true,
        loopStartSec: startSec,
        loopEndSec: startSec + 0.5
      })
      renderSync.syncDeckRenderState(1000)
      // 快照与平滑时钟刚好落在回环点两侧。相对时差应为整拍，不能多减或多加一轮。
      for (const [elapsed, audio] of [
        [0.501, 0.493],
        [0.999, 1.004],
        [1.501, 1.4995]
      ]) {
        snapshot.top.renderCurrentSec = 10 + (loopDeck === 'top' ? audio % 0.5 : audio)
        snapshot.bottom.renderCurrentSec = 4 + (loopDeck === 'bottom' ? audio % 0.5 : audio)
        renderSync.syncDeckRenderState(1000 + elapsed * 1000)
        const top = renderSync.topDeckRenderCurrentSeconds.value
        const bottom = renderSync.bottomDeckRenderCurrentSeconds.value
        expect((top - bottom) / 0.5).toBeCloseTo(Math.round((top - bottom) / 0.5), 8)
        const linear = loopDeck === 'top' ? bottom - 4 : top - 10
        expect(Math.abs(linear - elapsed)).toBeLessThan(0.01)
      }
    }
  )

  it('Loop 关闭后继续正常外推，暂停时保持当前位置', () => {
    const { snapshot, renderSync } = createRenderSync(() => false)
    Object.assign(snapshot.top, {
      loopActive: true,
      loopStartSec: 10.123,
      loopEndSec: 10.248,
      renderCurrentSec: 10.173,
      playbackRate: 1
    })
    renderSync.syncDeckRenderState({ nowMs: 1000, snapshotAtMs: 1000 })
    snapshot.top.loopActive = false
    renderSync.syncDeckRenderState({ nowMs: 1250, snapshotAtMs: 1250 })
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1500)
    try {
      expect(renderSync.resolveDeckRenderCurrentSeconds('top')).toBeCloseTo(10.423, 9)
      snapshot.top.playing = false
      snapshot.top.playingAudible = false
      snapshot.top.renderCurrentSec = 10.223
      renderSync.syncDeckRenderState({ nowMs: 1500, snapshotAtMs: 1500 })
      clock.mockReturnValue(5000)
      expect(renderSync.resolveDeckRenderCurrentSeconds('top')).toBe(10.223)
    } finally {
      clock.mockRestore()
    }
  })

  it.each([
    ['top', 180, false],
    ['bottom', 180, false],
    ['top', 179.9, true],
    ['bottom', 179.9, true]
  ] as const)('曲尾保持播放时 %s 渲染位置锁定在 %s，BeatSync=%s', (deck, endSec, syncEnabled) => {
    const { snapshot, renderSync } = createRenderSync(() => false)
    snapshot[deck].syncEnabled = syncEnabled
    snapshot[deck].syncLock = syncEnabled ? 'full' : 'off'
    snapshot[deck].effectiveDurationSec = endSec
    snapshot[deck].currentSec = endSec - 0.2
    snapshot[deck].renderCurrentSec = endSec - 0.2
    snapshot[deck].playbackRate = 1
    renderSync.syncDeckRenderState({ nowMs: 1000, snapshotAtMs: 1000 })

    const clock = vi.spyOn(performance, 'now').mockReturnValue(1250)
    try {
      expect(renderSync.resolveDeckRenderCurrentSeconds(deck)).toBe(endSec)
      snapshot[deck].currentSec = endSec
      snapshot[deck].renderCurrentSec = endSec
      snapshot[deck].playingAudible = false

      // Audible status can update before the next render synchronization/RAF tick.
      expect(renderSync.resolveDeckRenderCurrentSeconds(deck)).toBe(endSec)
      renderSync.syncDeckRenderState({ nowMs: 1300, snapshotAtMs: 1300 })
      const renderedSeconds =
        deck === 'top'
          ? renderSync.topDeckRenderCurrentSeconds
          : renderSync.bottomDeckRenderCurrentSeconds
      expect(renderedSeconds.value).toBe(endSec)
      clock.mockReturnValue(8000)
      expect(renderSync.resolveDeckRenderCurrentSeconds(deck)).toBe(endSec)

      // The user's drag target still takes priority over the old end snapshot.
      renderSync.applyDeckRenderCurrentSeconds(deck, 120)
      expect(renderSync.resolveDeckRenderCurrentSeconds(deck)).toBe(120)
      snapshot[deck].currentSec = 120
      snapshot[deck].renderCurrentSec = 120
      snapshot[deck].playingAudible = true
      renderSync.syncDeckRenderState({ nowMs: 8000, snapshotAtMs: 8000 })
      clock.mockReturnValue(8250)
      expect(renderSync.resolveDeckRenderCurrentSeconds(deck)).toBe(120.25)
    } finally {
      clock.mockRestore()
    }
  })

  it('联结视觉事务 pending 时普通同步不会重锚', () => {
    const { renderSync } = createRenderSync(() => true)

    renderSync.syncDeckRenderState({
      nowMs: 1000,
      snapshotAtMs: 1000
    })

    expect(renderSync.topDeckRenderCurrentSeconds.value).toBe(0)
    expect(renderSync.bottomDeckRenderCurrentSeconds.value).toBe(0)
  })

  it('联结开启可强制重锚两轨但不提升播放 revision', () => {
    const { snapshot, renderSync } = createRenderSync(() => true)

    renderSync.syncDeckRenderState({
      nowMs: 1000,
      snapshotAtMs: 1000,
      force: 'all',
      preserveRevision: true
    })

    expect(renderSync.topDeckRenderCurrentSeconds.value).toBeCloseTo(
      snapshot.top.renderCurrentSec,
      6
    )
    expect(renderSync.bottomDeckRenderCurrentSeconds.value).toBeCloseTo(
      snapshot.bottom.renderCurrentSec,
      6
    )
    expect(renderSync.topDeckPlaybackSyncRevision.value).toBe(0)
    expect(renderSync.bottomDeckPlaybackSyncRevision.value).toBe(0)
  })

  it('现有 force 同步仍会提升播放 revision', () => {
    const { renderSync } = createRenderSync(() => true)

    renderSync.syncDeckRenderState({
      nowMs: 1000,
      snapshotAtMs: 1000,
      force: 'all'
    })

    expect(renderSync.topDeckPlaybackSyncRevision.value).toBe(1)
    expect(renderSync.bottomDeckPlaybackSyncRevision.value).toBe(1)
  })

  it('BeatSync 快照经过 IPC 延迟后按命令时刻外推，保持不同 BPM 两轨相位一致', () => {
    const { snapshot, renderSync } = createRenderSync(() => true)
    snapshot.top.renderCurrentSec = 20.560113
    snapshot.top.playbackRate = 1
    snapshot.bottom.renderCurrentSec = 15.07100129787234
    snapshot.bottom.playbackRate = 150 / 141

    renderSync.syncDeckRenderState({
      nowMs: 1100,
      snapshotAtMs: 1000,
      force: 'all'
    })

    const topBeatDistance = ((renderSync.topDeckRenderCurrentSeconds.value - 0.050113) * 150) / 60
    const bottomBeatDistance =
      ((renderSync.bottomDeckRenderCurrentSeconds.value - 0.060363) * 141) / 60
    expect(topBeatDistance - bottomBeatDistance).toBeCloseTo(16, 6)
  })

  it('列表试听暂挂时锁存两轨 UI，忽略后续轮询快照的小幅推进', () => {
    const { snapshot, renderSync } = createRenderSync(() => false)
    snapshot.auditionSuspended = true
    snapshot.top.playingAudible = false
    snapshot.bottom.playingAudible = false
    const frozenTopSec = snapshot.top.renderCurrentSec
    const frozenBottomSec = snapshot.bottom.renderCurrentSec

    renderSync.setAuditionPresentationSuspended(true)
    snapshot.top.renderCurrentSec += 0.2
    snapshot.bottom.renderCurrentSec += 0.15
    renderSync.syncDeckRenderState({
      nowMs: 5000,
      snapshotAtMs: 5000
    })

    expect(renderSync.topDeckRenderCurrentSeconds.value).toBeCloseTo(frozenTopSec, 6)
    expect(renderSync.bottomDeckRenderCurrentSeconds.value).toBeCloseTo(frozenBottomSec, 6)

    snapshot.auditionSuspended = false
    renderSync.setAuditionPresentationSuspended(false)
    expect(renderSync.topDeckRenderCurrentSeconds.value).toBeCloseTo(
      snapshot.top.renderCurrentSec,
      6
    )
    expect(renderSync.bottomDeckRenderCurrentSeconds.value).toBeCloseTo(
      snapshot.bottom.renderCurrentSec,
      6
    )
  })
})
