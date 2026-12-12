import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { createEmptyHorizontalBrowseTransportSnapshot } from '@shared/horizontalBrowseTransport'
import { createHorizontalBrowsePlaybackStallRecovery } from './horizontalBrowsePlaybackStallRecovery'

const createPlayingSnapshot = (currentSec: number) => {
  const snapshot = createEmptyHorizontalBrowseTransportSnapshot()
  return {
    ...snapshot,
    top: {
      ...snapshot.top,
      loaded: true,
      playheadLoaded: true,
      playing: true,
      playingAudible: true,
      currentSec,
      audioCurrentSec: currentSec,
      renderCurrentSec: currentSec
    }
  }
}

const loadedSong = { filePath: 'F:\\test.mp3' } as ISongInfo

describe('horizontalBrowsePlaybackStallRecovery', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', {
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it.each([0.25, 0.125, 0.015625])(
    '正常运行的 %s 秒短 Loop 恰好整周期采样，不得每三秒强制重启',
    async (period) => {
      const state = reactive(createPlayingSnapshot(1))
      Object.assign(state.top, { loopActive: true, loopStartSec: 1, loopEndSec: 1 + period })
      const preparePlayhead = vi.fn(async () => undefined)
      const setPlaying = vi.fn(async () => undefined)
      const syncDeckRenderState = vi.fn()
      const recovery = createHorizontalBrowsePlaybackStallRecovery({
        nativeTransport: { preparePlayhead, setPlaying, snapshot: async () => state },
        syncDeckRenderState,
        resolveDeckSong: (deck) => (deck === 'top' ? loadedSong : null),
        resolveDeckPlaying: (deck) => state[deck].playing,
        resolveDeckPendingPlay: () => false,
        resolveTransportDeckSnapshot: (deck) => state[deck]
      })
      try {
        for (let tick = 0; tick < 28; tick++) {
          await vi.advanceTimersByTimeAsync(80)
          state.top.audioCurrentSec =
            state.top.currentSec =
            state.top.renderCurrentSec =
              1 + period / 2
          await vi.advanceTimersByTimeAsync(90)
          state.top.audioCurrentSec = state.top.currentSec = state.top.renderCurrentSec = 1
          await vi.advanceTimersByTimeAsync(80)
        }
        expect(preparePlayhead).not.toHaveBeenCalled()
        expect(syncDeckRenderState).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1100)
        expect(preparePlayhead).toHaveBeenCalledOnce()
        expect(setPlaying).toHaveBeenCalledExactlyOnceWith('top', true)
      } finally {
        recovery.dispose()
      }
    }
  )

  it.each(['audition', 'output', 'dispose', 'pause'] as const)(
    '恢复期间发生 %s，不得再发起播放或强制跳帧',
    async (event) => {
      const state = createPlayingSnapshot(1)
      let token = 0
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const setPlaying = vi.fn(async () => undefined)
      const syncDeckRenderState = vi.fn()
      const preparePlayhead = vi.fn(() => gate)
      state.auditionSuspended = event === 'audition'
      state.outputInterrupted = event === 'output'
      const recovery = createHorizontalBrowsePlaybackStallRecovery({
        nativeTransport: { preparePlayhead, setPlaying, snapshot: async () => state },
        syncDeckRenderState,
        resolveDeckSong: (deck) => (deck === 'top' ? loadedSong : null),
        resolveDeckPlaying: (deck) => state[deck].playing,
        resolveDeckActionToken: () => token,
        resolveDeckPendingPlay: () => false,
        resolveTransportDeckSnapshot: (deck) => state[deck]
      })
      try {
        await vi.advanceTimersByTimeAsync(3250)
        if (event === 'dispose') recovery.dispose()
        if (event === 'pause') token++
        release()
        await vi.advanceTimersByTimeAsync(50)
        if (event === 'audition' || event === 'output')
          expect(preparePlayhead).not.toHaveBeenCalled()
        else expect(preparePlayhead).toHaveBeenCalledOnce()
        expect(setPlaying).not.toHaveBeenCalled()
        expect(syncDeckRenderState).not.toHaveBeenCalled()
      } finally {
        recovery.dispose()
      }
    }
  )

  it('只收到每 250ms 一次的同相位快照时，按累计输出时长区分播放与卡住', async () => {
    const state = createPlayingSnapshot(1)
    Object.assign(state.top, {
      loopActive: true,
      loopStartSec: 1,
      loopEndSec: 1.125,
      renderedPlaybackSec: 0
    })
    const setPlaying = vi.fn(async () => undefined)
    const recovery = createHorizontalBrowsePlaybackStallRecovery({
      nativeTransport: {
        preparePlayhead: vi.fn(async () => undefined),
        setPlaying,
        snapshot: async () => state
      },
      syncDeckRenderState: vi.fn(),
      resolveDeckSong: (deck) => (deck === 'top' ? loadedSong : null),
      resolveDeckPlaying: (deck) => state[deck].playing,
      resolveDeckPendingPlay: () => false,
      resolveTransportDeckSnapshot: (deck) => state[deck]
    })
    try {
      for (let i = 1; i <= 40; i++) {
        state.top.renderedPlaybackSec = 0.25 * i
        await vi.advanceTimersByTimeAsync(250)
      }
      expect(setPlaying).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1000)
      expect(setPlaying).toHaveBeenCalledExactlyOnceWith('top', true)
    } finally {
      recovery.dispose()
    }
  })

  it('新鲜原生快照仍在前进时不重启播放', async () => {
    let currentSnapshot = createPlayingSnapshot(1)
    const freshSnapshot = createPlayingSnapshot(4)
    const preparePlayhead = vi.fn(async () => undefined)
    const setPlaying = vi.fn(async () => undefined)
    const snapshot = vi.fn(async () => {
      currentSnapshot = freshSnapshot
      return freshSnapshot
    })
    const recovery = createHorizontalBrowsePlaybackStallRecovery({
      nativeTransport: { preparePlayhead, setPlaying, snapshot },
      syncDeckRenderState: vi.fn(),
      resolveDeckSong: (deck) => (deck === 'top' ? loadedSong : null),
      resolveDeckPlaying: (deck) => deck === 'top',
      resolveDeckPendingPlay: () => false,
      resolveTransportDeckSnapshot: (deck) =>
        deck === 'top' ? currentSnapshot.top : currentSnapshot.bottom
    })

    await vi.advanceTimersByTimeAsync(3250)

    expect(snapshot).toHaveBeenCalledTimes(1)
    expect(preparePlayhead).not.toHaveBeenCalled()
    expect(setPlaying).not.toHaveBeenCalled()
    recovery.dispose()
  })

  it('新鲜原生快照也没有前进时保留恢复动作', async () => {
    const currentSnapshot = createPlayingSnapshot(1)
    const preparePlayhead = vi.fn(async () => undefined)
    const setPlaying = vi.fn(async () => undefined)
    const snapshot = vi.fn(async () => currentSnapshot)
    const syncDeckRenderState = vi.fn()
    const recovery = createHorizontalBrowsePlaybackStallRecovery({
      nativeTransport: { preparePlayhead, setPlaying, snapshot },
      syncDeckRenderState,
      resolveDeckSong: (deck) => (deck === 'top' ? loadedSong : null),
      resolveDeckPlaying: (deck) => deck === 'top',
      resolveDeckPendingPlay: () => false,
      resolveTransportDeckSnapshot: (deck) =>
        deck === 'top' ? currentSnapshot.top : currentSnapshot.bottom
    })

    await vi.advanceTimersByTimeAsync(3250)

    expect(snapshot).toHaveBeenCalledTimes(2)
    expect(preparePlayhead).toHaveBeenCalledOnce()
    expect(setPlaying).toHaveBeenCalledWith('top', true)
    expect(syncDeckRenderState).toHaveBeenCalledWith({ force: 'top', forceRevision: true })
    recovery.dispose()
  })

  it.each([false, true])('曲尾保持播放时不触发卡顿恢复，原生快照确认=%s', async (freshOnly) => {
    const currentSnapshot = createPlayingSnapshot(2.5)
    currentSnapshot.top.durationSec = 3
    currentSnapshot.top.effectiveDurationSec = freshOnly ? 3 : 2.5
    const freshSnapshot = {
      ...currentSnapshot,
      top: { ...currentSnapshot.top, effectiveDurationSec: 2.5, playingAudible: false }
    }
    const preparePlayhead = vi.fn(async () => undefined)
    const setPlaying = vi.fn(async () => undefined)
    const snapshot = vi.fn(async () => freshSnapshot)
    const recovery = createHorizontalBrowsePlaybackStallRecovery({
      nativeTransport: { preparePlayhead, setPlaying, snapshot },
      syncDeckRenderState: vi.fn(),
      resolveDeckSong: (deck) => (deck === 'top' ? loadedSong : null),
      resolveDeckPlaying: (deck) => deck === 'top',
      resolveDeckPendingPlay: () => false,
      resolveTransportDeckSnapshot: (deck) => currentSnapshot[deck]
    })

    await vi.advanceTimersByTimeAsync(10_000)

    expect(preparePlayhead).not.toHaveBeenCalled()
    expect(setPlaying).not.toHaveBeenCalled()
    if (!freshOnly) expect(snapshot).not.toHaveBeenCalled()
    recovery.dispose()
  })
})
