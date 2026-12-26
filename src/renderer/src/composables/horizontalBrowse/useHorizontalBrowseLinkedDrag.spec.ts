import { effectScope, ref } from 'vue'
import { useHorizontalBrowseDeckTransportInteractions } from './useHorizontalBrowseDeckTransportInteractions'
import { pauseOtherAppPlayback } from '@renderer/utils/exclusivePlayback'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import {
  createEmptyHorizontalBrowseTransportSnapshot,
  type HorizontalBrowseDeckKey
} from '@shared/horizontalBrowseTransport'
import { useHorizontalBrowseDeckPlaybackController } from './useHorizontalBrowseDeckPlaybackController'
import { useHorizontalBrowseRenderSync } from './useHorizontalBrowseRenderSync'
import type { UseHorizontalBrowseDeckPlaybackControllerParams } from './useHorizontalBrowseDeckPlaybackControllerTypes'

const createHarness = (playing = true) => {
  vi.stubGlobal('window', {
    setInterval: vi.fn(() => 1),
    clearInterval: vi.fn(),
    setTimeout,
    clearTimeout,
    electron: { ipcRenderer: { send: vi.fn() } }
  })
  const scope = effectScope()
  const snapshot = createEmptyHorizontalBrowseTransportSnapshot()
  Object.assign(snapshot.top, {
    currentSec: 10,
    renderCurrentSec: 10,
    playbackRate: 1.2,
    leader: true
  })
  Object.assign(snapshot.bottom, { currentSec: 4, renderCurrentSec: 4, playbackRate: 0.8 })
  for (const deck of ['top', 'bottom'] as const)
    Object.assign(snapshot[deck], {
      durationSec: 180,
      effectiveDurationSec: 180,
      loaded: true,
      playheadLoaded: true,
      playing,
      playingAudible: playing,
      syncEnabled: true,
      syncLock: 'full'
    })
  const visible = { top: 10.024, bottom: 4.016 }
  const song = { filePath: 'linked.wav', bpm: 120 } as ISongInfo
  const params: UseHorizontalBrowseDeckPlaybackControllerParams = {
    touchDeckInteraction: vi.fn(),
    notifyDeckSeekIntent: vi.fn(),
    holdDeckRenderCurrentSeconds: vi.fn(),
    startDeckRenderPlaybackClock: vi.fn(),
    nativeTransport: {
      setPlaying: vi.fn(async () => {}),
      setLeader: vi.fn(async () => {}),
      preparePlayhead: vi.fn(async () => {}),
      seek: vi.fn(async () => {}),
      setScrubPreview: vi.fn(async () => {}),
      beatsync: vi.fn(async () => {}),
      alignToLeader: vi.fn(async () => {}),
      setSyncEnabled: vi.fn(async () => {}),
      snapshot: vi.fn(async () => snapshot)
    },
    syncDeckRenderState: vi.fn(),
    commitDeckStatesToNative: vi.fn(async () => {}),
    resolveDeckSong: () => song,
    resolveDeckGridBpm: () => 120,
    resolveDeckDurationSeconds: () => 180,
    resolveDeckCurrentSeconds: (deck) => snapshot[deck].currentSec,
    resolveDeckRenderCurrentSeconds: vi.fn((deck: HorizontalBrowseDeckKey) => visible[deck]),
    resolveDeckPlaying: (deck) => snapshot[deck].playing,
    resolveDeckLoaded: () => true,
    resolveTransportDeckSnapshot: (deck) => snapshot[deck],
    isDeckLoopActive: () => false,
    applyDeckStoredCueDefinition: async () => null,
    resolveDualTransportSyncEnabled: () => true
  }
  const controller = scope.run(() => useHorizontalBrowseDeckPlaybackController(params))!
  return { controller, params, snapshot, visible, scope, stop: () => scope.stop() }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const flushCommands = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const gate = () => {
  let release!: () => void
  const task = new Promise<void>((resolve) => {
    release = resolve
  })
  return { task, release }
}

describe('播放、跳转与后续操作交错', () => {
  it.each([
    ['Space', 'top', 'bottom'],
    ['Shift+Space', 'bottom', 'top']
  ] as const)(
    '%s 排队 50 毫秒跨过半拍时，按键按下时的主轨位置仍用于起播',
    async (_, deck, master) => {
      const h = createHarness(false)
      try {
        h.params.resolveDualTransportSyncEnabled = () => false
        Object.assign(h.snapshot[master], {
          playing: true,
          playingAudible: true,
          leader: true,
          currentSec: 10,
          renderCurrentSec: 10,
          playbackRate: 1,
          bpm: 120
        })
        Object.assign(h.snapshot[deck], {
          leader: false,
          currentSec: 0,
          renderCurrentSec: 0,
          bpm: 120
        })
        const clock = useHorizontalBrowseRenderSync(h.params)
        clock.syncDeckRenderState(1000)
        h.params.resolveDeckRenderCurrentSeconds = clock.resolveDeckRenderCurrentSeconds
        vi.spyOn(performance, 'now').mockReturnValue(1290)
        expect(clock.resolveDeckRenderCurrentSeconds(master)).toBeCloseTo(10.29)
        h.controller.handleDeckPlayPauseToggle(deck, 1240)
        expect(h.params.nativeTransport.setPlaying).toHaveBeenCalledExactlyOnceWith(
          deck,
          true,
          10.24
        )
        await flushCommands()
      } finally {
        h.stop()
      }
    }
  )

  it.each([0, -0.00001, -0.18])('整曲解码中从 %s 秒按下播放，直接按主轨画面选拍', async (cue) => {
    const h = createHarness(false)
    try {
      h.params.resolveDualTransportSyncEnabled = () => false
      Object.assign(h.snapshot.top, { playing: true, playingAudible: true, syncEnabled: false })
      Object.assign(h.snapshot.bottom, {
        currentSec: cue,
        renderCurrentSec: cue,
        playheadLoaded: cue >= 0,
        loadedSegmentStartSec: 0,
        loadedSegmentEndSec: 10,
        decoding: true,
        fullDecoding: true,
        fullyDecoded: false
      })
      const native = h.params.nativeTransport
      h.controller.handleDeckPlayPauseToggle('bottom')
      expect(native.setPlaying).toHaveBeenCalledExactlyOnceWith('bottom', true, h.visible.top)
      expect(native.beatsync).not.toHaveBeenCalled()
      expect(native.preparePlayhead).not.toHaveBeenCalled()
      expect(h.params.commitDeckStatesToNative).not.toHaveBeenCalled()
      expect(h.controller.deckPendingPlayOnLoad.bottom).toBe(false)
      await flushCommands()
    } finally {
      h.stop()
    }
  })

  it.each([false, true])(
    '等待首段音频和默认 Sync 时只在主轨跳转后重新选拍，跳转=%s',
    async (seek) => {
      const h = createHarness(false)
      try {
        const sync = gate()
        h.params.prepareBeatSyncForPlay = () => sync.task
        h.params.resolveDualTransportSyncEnabled = () => false
        Object.assign(h.snapshot.top, { playing: true, playingAudible: true })
        Object.assign(h.snapshot.bottom, {
          loaded: false,
          playheadLoaded: false,
          decoding: true,
          syncEnabled: false
        })
        h.visible.top = 10.24
        const native = h.params.nativeTransport
        h.controller.handleDeckPlayPauseToggle('bottom')
        await flushCommands()
        expect(native.setPlaying).not.toHaveBeenCalled()
        expect(native.preparePlayhead).toHaveBeenCalledExactlyOnceWith('bottom')
        expect(h.params.commitDeckStatesToNative).not.toHaveBeenCalled()
        h.visible.top = 10.29
        Object.assign(h.snapshot.bottom, { loaded: true, playheadLoaded: true, fullDecoding: true })
        h.controller.maybeResumePendingPlay('bottom', true)
        await flushCommands()
        expect(native.setPlaying).not.toHaveBeenCalled()
        if (seek) {
          h.controller.cancelDeckPlaybackWork('top')
          h.visible.top = 72.1
        }
        h.snapshot.bottom.syncEnabled = true
        sync.release()
        await flushCommands()
        expect(native.setPlaying).toHaveBeenCalledExactlyOnceWith(
          'bottom',
          true,
          seek ? 72.1 : 10.24
        )
      } finally {
        h.stop()
      }
    }
  )

  it.each(['single', 'sync', 'linked'] as const)(
    '%s 音频就绪时不重交两轨资料，等播放成功再发分析请求',
    async (mode) => {
      const h = createHarness(false)
      const wait = gate()
      try {
        h.params.resolveDualTransportSyncEnabled = () => mode === 'linked'
        h.snapshot.top.syncEnabled = mode !== 'single'
        const native = h.params.nativeTransport
        const send = vi.mocked(window.electron.ipcRenderer.send)
        vi.mocked(native.setPlaying).mockImplementation(async (deck) => {
          if (mode !== 'linked' || deck === 'bottom') await wait.task
        })
        h.controller.handleDeckPlayPauseToggle('top')
        if (mode === 'single') expect(native.setPlaying).toHaveBeenCalledWith('top', true)
        if (mode === 'sync') expect(native.beatsync).toHaveBeenCalledWith('top')
        await flushCommands()
        expect(h.params.commitDeckStatesToNative).not.toHaveBeenCalled()
        expect(native.preparePlayhead).not.toHaveBeenCalled()
        expect(native.snapshot).not.toHaveBeenCalled()
        expect(native.setPlaying).toHaveBeenCalledTimes(mode === 'linked' ? 2 : 1)
        expect(send).not.toHaveBeenCalled()
        wait.release()
        await flushCommands()
        expect(send).toHaveBeenCalledTimes(mode === 'linked' ? 2 : 1)
        expect(send).toHaveBeenCalledWith(
          'key-analysis:queue-playing',
          expect.objectContaining({ focusSlot: 'horizontal-browse-top' })
        )
      } finally {
        wait.release()
        h.stop()
      }
    }
  )

  it('同步跳转到起点前的拍点时保留负时间，零秒音频就绪后恢复播放', async () => {
    const h = createHarness()
    try {
      h.params.resolveDualTransportSyncEnabled = () => false
      h.params.resolveDeckSong = (deck) =>
        ({
          filePath: deck + '.wav',
          beatGridMap: createSongBeatGridMapV2FromFixedGrid({
            bpm: 120,
            firstBeatMs: deck === 'top' ? 0 : -200,
            downbeatBeatOffset: 0
          })
        }) as ISongInfo
      const native = h.params.nativeTransport
      vi.mocked(native.alignToLeader).mockImplementationOnce(async () => {
        Object.assign(h.snapshot.bottom, {
          currentSec: -0.2,
          renderCurrentSec: -0.2,
          playheadLoaded: false,
          playingAudible: false,
          loadedSegmentStartSec: 0,
          loadedSegmentEndSec: 10
        })
      })
      h.controller.handleDeckPlayheadSeek('bottom', 0)
      await flushCommands()
      expect(native.alignToLeader).toHaveBeenCalledExactlyOnceWith('bottom', 0)
      expect(h.params.notifyDeckSeekIntent).toHaveBeenCalledWith('bottom', -0.2)
      expect(vi.mocked(native.setPlaying).mock.calls).toEqual([
        ['bottom', false],
        ['bottom', true]
      ])
    } finally {
      h.stop()
    }
  })

  it('两轨先后就绪时保留原起播意图，按主从顺序各播放一次', async () => {
    const h = createHarness(false)
    try {
      h.snapshot.top.playheadLoaded = h.snapshot.bottom.playheadLoaded = false
      h.controller.handleDeckPlayPauseToggle('bottom')
      await flushCommands()
      h.snapshot.top.playheadLoaded = true
      h.controller.maybeResumePendingPlay('top', true)
      expect(h.params.nativeTransport.setPlaying).not.toHaveBeenCalled()
      h.snapshot.bottom.playheadLoaded = true
      h.controller.maybeResumePendingPlay('bottom', true)
      h.controller.maybeResumePendingPlay('top', true)
      await flushCommands()
      expect(vi.mocked(h.params.nativeTransport.setPlaying).mock.calls).toEqual([
        ['top', true],
        ['bottom', true]
      ])
      expect(h.controller.deckPendingPlayOnLoad).toEqual({ top: false, bottom: false })
    } finally {
      h.stop()
    }
  })

  it('独立起播时上轨被取消，不干扰等加载的下轨', async () => {
    const h = createHarness(false)
    try {
      h.params.resolveDualTransportSyncEnabled = () => false
      h.snapshot.top.playheadLoaded = h.snapshot.bottom.playheadLoaded = false
      h.controller.handleDeckPlayPauseToggle('top')
      h.controller.handleDeckPlayPauseToggle('bottom')
      await flushCommands()
      h.controller.handleDeckRawWaveformDragStart('top')
      h.snapshot.top.playheadLoaded = h.snapshot.bottom.playheadLoaded = true
      h.controller.maybeResumePendingPlay('top', true)
      h.controller.maybeResumePendingPlay('bottom', true)
      await flushCommands()
      expect(h.params.nativeTransport.setPlaying).toHaveBeenCalledExactlyOnceWith('bottom', true)
    } finally {
      h.stop()
    }
  })

  it.each([
    { playing: true, presses: 1, sync: false, resume: false },
    { playing: true, presses: 1, sync: true, resume: false },
    { playing: false, presses: 1, sync: false, resume: true },
    { playing: false, presses: 1, sync: true, resume: true },
    { playing: true, presses: 2, sync: true, resume: true },
    { playing: false, presses: 2, sync: false, resume: false }
  ])(
    '单轨拖动中播放=$playing、SYNC=$sync，按 $presses 次只切换松手后的播放状态',
    async ({ playing, presses, sync, resume }) => {
      const h = createHarness(playing)
      const native = h.params.nativeTransport
      h.params.resolveDualTransportSyncEnabled = () => false
      h.snapshot.bottom.syncEnabled = sync
      h.snapshot.top.playing = true
      h.snapshot.top.playingAudible = true
      try {
        h.controller.handleDeckRawWaveformDragStart('bottom')
        h.snapshot.bottom.playing = h.snapshot.bottom.playingAudible = false
        for (let i = 0; i < presses; i++) h.controller.handleDeckPlayPauseToggle('bottom')
        await flushCommands()
        expect(h.controller.resolveDeckDragPlayback('bottom')).toBe(resume)
        expect(h.controller.resolveDeckDragPlayback('top')).toBeNull()
        expect(native.setPlaying).toHaveBeenCalledTimes(playing ? 1 : 0)
        expect(native.alignToLeader).not.toHaveBeenCalled()
        expect(native.beatsync).not.toHaveBeenCalled()
        h.controller.handleDeckRawWaveformScrubPreview('bottom', { anchorSec: 6, playbackRate: 1 })
        expect(native.setScrubPreview).toHaveBeenCalledWith('bottom', true, 6, 1)
        h.controller.handleDeckRawWaveformDragEnd('bottom', { anchorSec: 6.137, committed: true })
        await flushCommands()
        expect(h.controller.resolveDeckDragPlayback('bottom')).toBeNull()
        if (resume && sync) {
          expect(native.alignToLeader).toHaveBeenCalledExactlyOnceWith('bottom', 6.137, false)
        } else {
          expect(native.seek).toHaveBeenCalledExactlyOnceWith('bottom', 6.137)
          expect(native.alignToLeader).not.toHaveBeenCalled()
        }
        expect(vi.mocked(native.setPlaying).mock.calls).toEqual([
          ...(playing ? [['bottom', false]] : []),
          ...(resume ? [['bottom', true]] : [])
        ])
      } finally {
        h.stop()
      }
    }
  )

  it.each([true, false])(
    '联结拖动时从另一轨切换播放，两轨松手后一起切换（原播放=%s）',
    async (playing) => {
      const h = createHarness(playing)
      const wait = gate()
      const commit = vi.mocked(h.params.commitDeckStatesToNative)
      if (playing) commit.mockReturnValueOnce(wait.task)
      try {
        h.controller.handleDeckRawWaveformDragStart('bottom')
        h.controller.handleDeckPlayPauseToggle('top')
        expect(h.controller.resolveDeckDragPlayback('top')).toBe(!playing)
        expect(h.controller.resolveDeckDragPlayback('bottom')).toBe(!playing)
        await flushCommands()
        expect(commit).toHaveBeenCalledTimes(playing ? 1 : 0)
        h.controller.handleDeckRawWaveformDragEnd('bottom', { anchorSec: 5, committed: true })
        wait.release()
        await flushCommands()
        const finalState = commit.mock.calls.at(-1)?.[0]
        expect(finalState?.top?.playing).toBe(!playing)
        expect(finalState?.bottom?.playing).toBe(!playing)
        expect(finalState?.bottom?.currentSec).toBeCloseTo(5)
        expect(h.params.nativeTransport.setPlaying).not.toHaveBeenCalled()
      } finally {
        wait.release()
        h.stop()
      }
    }
  )

  it('未联结时拖动下轨不影响上轨的正常播放控制', async () => {
    const h = createHarness()
    h.params.resolveDualTransportSyncEnabled = () => false
    try {
      h.controller.handleDeckRawWaveformDragStart('bottom')
      h.controller.handleDeckPlayPauseToggle('top')
      expect(h.params.nativeTransport.setPlaying).toHaveBeenCalledWith('top', false)
      expect(h.controller.resolveDeckDragPlayback('bottom')).toBe(true)
      h.controller.handleDeckRawWaveformDragEnd('bottom', { anchorSec: 5, committed: true })
      await flushCommands()
      expect(h.params.nativeTransport.setPlaying).toHaveBeenLastCalledWith('bottom', true)
    } finally {
      h.stop()
    }
  })

  it('联结拖动中收到全局暂停，松手提交目标但不再恢复播放', async () => {
    const h = createHarness()
    try {
      h.controller.handleDeckRawWaveformDragStart('top')
      h.controller.pauseAllDeckPlayback()
      h.controller.handleDeckRawWaveformDragEnd('top', { anchorSec: 11, committed: true })
      await flushCommands()
      const overrides = vi.mocked(h.params.commitDeckStatesToNative).mock.calls.at(-1)?.[0]
      expect(overrides?.top?.currentSec).toBeCloseTo(11)
      expect(overrides?.top?.playing).toBe(false)
      expect(overrides?.bottom?.playing).toBe(false)
    } finally {
      h.stop()
    }
  })

  it.each(['hot', 'memory'] as const)(
    '旧 %s Cue 等待 Loop 清理时点了新 Cue，旧点位和播放状态不能覆盖新操作',
    async (kind) => {
      const h = createHarness(false)
      try {
        const wait = gate()
        h.params.applyDeckStoredCueDefinition = vi
          .fn(async () => null)
          .mockImplementationOnce(async () => {
            await wait.task
            return null
          })
        const first =
          kind === 'hot'
            ? h.controller.handleDeckHotCueRecall('top', { sec: 3 })
            : h.controller.handleDeckMemoryCueRecall('top', { sec: 3 })
        await h.controller.handleDeckHotCueRecall('top', { sec: 9 })
        wait.release()
        await first
        expect(h.params.nativeTransport.seek).toHaveBeenCalledExactlyOnceWith('top', 9)
        expect(h.params.nativeTransport.setPlaying).toHaveBeenCalledExactlyOnceWith('top', true)
      } finally {
        h.stop()
      }
    }
  )

  it('另一轨超出实际解码时长时解除联结，源轨剩余 40ms 仍能正常起播', async () => {
    const h = createHarness()
    try {
      h.params.deactivateDualTransportSync = vi.fn()
      h.snapshot.bottom.effectiveDurationSec = 117
      h.controller.handleDeckPlayheadSeek('top', 179.96)
      await flushCommands()
      expect(h.params.nativeTransport.seek).toHaveBeenCalledWith('bottom', 117)
      expect(h.params.deactivateDualTransportSync).toHaveBeenCalledOnce()
      expect(h.params.nativeTransport.setPlaying).toHaveBeenCalledWith('top', true)
      expect(h.params.nativeTransport.setPlaying).toHaveBeenCalledWith('bottom', false)
    } finally {
      h.stop()
    }
  })

  it('跳转到越界位置后原生曲尾先触发解联，仍然收尾到正确的播放状态', async () => {
    const h = createHarness()
    try {
      h.snapshot.bottom.effectiveDurationSec = 5
      h.params.deactivateDualTransportSync = vi.fn()
      vi.mocked(h.params.nativeTransport.seek).mockImplementation(async (deck) => {
        if (deck === 'bottom') h.params.resolveDualTransportSyncEnabled = () => false
      })
      h.controller.handleDeckPlayheadSeek('top', 13)
      await flushCommands()
      expect(h.params.nativeTransport.setPlaying).toHaveBeenCalledWith('bottom', false)
      expect(h.params.nativeTransport.setPlaying).toHaveBeenCalledWith('top', true)
      expect(h.params.deactivateDualTransportSync).not.toHaveBeenCalled()
    } finally {
      h.stop()
    }
  })

  it.each([false, true])(
    '联结=%s，快速暂停再播放不会把第二次点击判断成重复暂停',
    async (linked) => {
      const h = createHarness()
      try {
        h.params.resolveDualTransportSyncEnabled = () => linked
        const wait = gate()
        if (linked) vi.mocked(h.params.commitDeckStatesToNative).mockReturnValueOnce(wait.task)
        else vi.mocked(h.params.nativeTransport.setPlaying).mockReturnValueOnce(wait.task)
        h.controller.handleDeckPlayPauseToggle('top')
        h.controller.handleDeckPlayPauseToggle('top')
        await flushCommands()
        expect(
          linked ? h.params.commitDeckStatesToNative : h.params.nativeTransport.setPlaying
        ).toHaveBeenCalledTimes(1)
        h.snapshot.top.playing = h.snapshot.bottom.playing = false
        wait.release()
        await flushCommands()
        expect(h.params.nativeTransport.setPlaying).toHaveBeenCalledWith('top', true)
        if (linked) expect(h.params.nativeTransport.setPlaying).toHaveBeenCalledWith('bottom', true)
      } finally {
        h.stop()
      }
    }
  )

  it.each([false, true])('联结=%s，准备播放时收到就绪通知，只能起播一次', async (linked) => {
    const h = createHarness(false)
    try {
      h.params.resolveDualTransportSyncEnabled = () => linked
      h.params.ensureDualTransportSync = async () => true
      h.snapshot.top.playheadLoaded = false
      const wait = gate()
      vi.mocked(h.params.nativeTransport.preparePlayhead).mockReturnValueOnce(wait.task)
      h.controller.handleDeckPlayPauseToggle('top')
      await flushCommands()
      expect(h.controller.deckPendingPlayOnLoad.top).toBe(true)
      h.snapshot.top.playheadLoaded = true
      h.controller.maybeResumePendingPlay('top', true)
      wait.release()
      await flushCommands()
      expect(h.params.nativeTransport.setPlaying).toHaveBeenCalledTimes(linked ? 2 : 1)
      expect(h.params.commitDeckStatesToNative).not.toHaveBeenCalled()
      expect(h.params.nativeTransport.snapshot).not.toHaveBeenCalled()
      expect(h.controller.deckPendingPlayOnLoad.top).toBe(false)
    } finally {
      h.stop()
    }
  })

  it.each(['pause', 'replace', 'unlink', 'dispose'] as const)(
    '联结起播等待中发生 %s，旧指令不能继续启动两轨',
    async (action) => {
      const h = createHarness(false)
      try {
        const wait = gate()
        h.params.ensureDualTransportSync = async () => {
          await wait.task
          return true
        }
        h.controller.handleDeckPlayPauseToggle('top')
        await flushCommands()
        if (action === 'pause') h.controller.pauseAllDeckPlayback()
        if (action === 'unlink') h.params.resolveDualTransportSyncEnabled = () => false
        if (action === 'replace')
          h.params.resolveDeckSong = () => ({ filePath: 'new.wav' }) as ISongInfo
        if (action === 'dispose') h.stop()
        wait.release()
        await flushCommands()
        expect(h.params.startDeckRenderPlaybackClock).not.toHaveBeenCalled()
        expect(h.params.nativeTransport.setPlaying).not.toHaveBeenCalled()
        expect(window.electron.ipcRenderer.send).not.toHaveBeenCalled()
      } finally {
        h.stop()
      }
    }
  )

  it('同步准备期间明确暂停，两轨不会被之前的单轨指令重新启动', async () => {
    const h = createHarness(false)
    try {
      h.params.resolveDualTransportSyncEnabled = () => false
      const wait = gate()
      vi.mocked(h.params.nativeTransport.beatsync).mockReturnValueOnce(wait.task)
      h.controller.handleDeckPlayPauseToggle('top')
      await flushCommands()
      h.controller.pauseAllDeckPlayback()
      wait.release()
      await flushCommands()
      expect(h.params.nativeTransport.setPlaying).not.toHaveBeenCalledWith('top', true)
    } finally {
      h.stop()
    }
  })

  it('联结跳转在准备音频时被下一次跳转取代，旧位置不再起播', async () => {
    const h = createHarness()
    try {
      h.snapshot.top.playheadLoaded = false
      h.snapshot.top.playingAudible = false
      const wait = gate()
      vi.mocked(h.params.nativeTransport.preparePlayhead).mockReturnValueOnce(wait.task)
      h.controller.handleDeckPlayheadSeek('top', 11)
      await flushCommands()
      h.controller.handleDeckPlayheadSeek('bottom', 5)
      await flushCommands()
      wait.release()
      await flushCommands()
      expect(h.params.nativeTransport.setPlaying).toHaveBeenCalledTimes(2)
    } finally {
      h.stop()
    }
  })
})

const createInteractionHarness = () => {
  const h = createHarness(false)
  const cue = { top: ref(10), bottom: ref(4) }
  const native = {
    ...h.params.nativeTransport,
    toggleLoop: vi.fn(async () => {}),
    stepLoopBeats: vi.fn(async () => {}),
    setLoopFromRange: vi.fn(async () => {}),
    clearLoop: vi.fn(async () => {})
  }
  vi.mocked(native.setPlaying).mockImplementation(async (deck, playing) => {
    h.snapshot[deck].playing = playing
  })
  vi.mocked(native.setSyncEnabled).mockImplementation(async (deck, enabled) => {
    h.snapshot[deck].syncEnabled = enabled
  })
  const actions = h.scope.run(() =>
    useHorizontalBrowseDeckTransportInteractions({
      ...h.params,
      nativeTransport: native,
      resolveDualTransportSyncEnabled: () => false,
      resolveDeckCuePointRef: (deck) => cue[deck],
      resolveDeckQuantizeEnabled: () => false,
      resolveDeckCuePlacementSec: (deck) => h.visible[deck]
    })
  )!
  return { ...h, actions, native, cue }
}

describe('Cue 与播放键交接', () => {
  it.each(['up', 'down'] as const)(
    'Loop %s 改变长度期间调用 Memory Cue，旧起点不会覆盖新 Cue',
    async (direction) => {
      const h = createInteractionHarness()
      try {
        h.native.setLoopFromRange.mockImplementationOnce(async () => {
          Object.assign(h.snapshot.top, {
            loopActive: true,
            loopBeatValue: 8,
            loopStartBeatIndex: 20,
            loopStartSec: 10,
            loopEndSec: 14
          })
        })
        h.actions.handleDeckLoopToggle('top')
        await flushCommands()
        const wait = gate()
        h.native.setLoopFromRange.mockReturnValueOnce(wait.task)
        const pending =
          direction === 'down'
            ? h.actions.handleDeckLoopStepDown('top')
            : h.actions.handleDeckLoopStepUp('top')
        expect(h.native.setLoopFromRange).toHaveBeenCalledTimes(2)
        await h.actions.handleDeckMemoryCueRecall('top', { sec: 27 })
        expect(h.cue.top.value).toBe(27)
        wait.release()
        await pending
        expect(h.cue.top.value).toBe(27)
      } finally {
        h.stop()
      }
    }
  )

  it.each(['preview', 'back'] as const)(
    '%s 回跳暂停尚未完成时点击新位置，保持暂停和 Sync，不能被旧 Cue 拉回',
    async (kind) => {
      const h = createInteractionHarness()
      try {
        if (kind === 'preview') {
          h.actions.handleDeckCueHotkeyDown('top')
          await flushCommands()
        } else h.snapshot.top.playing = true
        const wait = gate()
        vi.mocked(h.native.setPlaying)
          .mockClear()
          .mockImplementationOnce(async () => {
            await wait.task
            h.snapshot.top.playing = false
          })
        if (kind === 'preview') h.actions.handleDeckCueHotkeyUp('top')
        else h.actions.handleDeckCueHotkeyDown('top')
        h.actions.handleDeckPlayheadSeek('top', 21)
        wait.release()
        await flushCommands()
        expect(h.native.seek).toHaveBeenCalledExactlyOnceWith('top', 21)
        expect(h.native.setPlaying).not.toHaveBeenCalledWith('top', true)
        expect(h.snapshot.top.syncEnabled).toBe(true)
      } finally {
        h.stop()
      }
    }
  )

  it.each(['normal', 'pause', 'memory'] as const)(
    '开启 Loop 时发生 %s，只有原操作仍有效才自动播放',
    async (action) => {
      const h = createInteractionHarness()
      try {
        const wait = gate()
        h.native.setLoopFromRange.mockImplementationOnce(async () => {
          await wait.task
          Object.assign(h.snapshot.top, {
            loopActive: true,
            loopStartBeatIndex: 20,
            loopStartSec: 10,
            loopEndSec: 14
          })
        })
        h.actions.handleDeckLoopToggle('top')
        expect(h.native.setLoopFromRange).toHaveBeenCalledOnce()
        if (action === 'pause') pauseOtherAppPlayback('main-player')
        if (action === 'memory') await h.actions.handleDeckMemoryCueRecall('top', { sec: 27 })
        wait.release()
        await flushCommands()
        expect(h.snapshot.top.playing).toBe(action === 'normal')
        expect(h.cue.top.value).toBe(action === 'memory' ? 27 : 10)
      } finally {
        h.stop()
      }
    }
  )

  it.each(['preview', 'back'] as const)('%s 回跳结束前按播放，等回到 Cue 再起播', async (kind) => {
    const h = createInteractionHarness()
    try {
      if (kind === 'preview') {
        h.actions.handleDeckCueHotkeyDown('top')
        await flushCommands()
      } else h.snapshot.top.playing = true
      const wait = gate()
      vi.mocked(h.native.setPlaying)
        .mockClear()
        .mockImplementationOnce(async () => {
          await wait.task
          h.snapshot.top.playing = false
        })
      if (kind === 'preview') h.actions.handleDeckCueHotkeyUp('top')
      else h.actions.handleDeckCueHotkeyDown('top')
      h.actions.handleDeckPlayPauseToggle('top')
      await flushCommands()
      expect(h.native.setPlaying).toHaveBeenCalledExactlyOnceWith('top', false)
      wait.release()
      await flushCommands()
      expect(h.native.seek).toHaveBeenCalledWith('top', 10)
      expect(h.native.beatsync).toHaveBeenCalledTimes(1)
      expect(h.snapshot.top.playing).toBe(true)
      expect(h.snapshot.top.syncEnabled).toBe(true)
    } finally {
      h.stop()
    }
  })

  it('准备起播时按下 Cue，试听松手之后旧播放不能再起播', async () => {
    const h = createInteractionHarness()
    try {
      const wait = gate()
      vi.mocked(h.native.beatsync).mockReturnValueOnce(wait.task)
      h.actions.handleDeckPlayPauseToggle('top')
      await flushCommands()
      h.actions.handleDeckCueHotkeyDown('top')
      await flushCommands()
      h.actions.handleDeckCueHotkeyUp('top')
      await flushCommands()
      wait.release()
      await flushCommands()
      expect(h.snapshot.top.playing).toBe(false)
      expect(h.snapshot.top.syncEnabled).toBe(true)
    } finally {
      h.stop()
    }
  })
})

describe('linked drag and pause handoff', () => {
  it.each(['top', 'bottom'] as const)(
    'dragging %s takes over the visible pair and pauses both atomically',
    async (source) => {
      const h = createHarness()
      try {
        h.controller.handleDeckRawWaveformDragStart(source)
        expect(h.controller.resolveDeckWaveformDragAnchorSec('top')).toBe(h.visible.top)
        expect(h.controller.resolveDeckWaveformDragAnchorSec('bottom')).toBe(h.visible.bottom)
        expect(h.params.nativeTransport.setPlaying).not.toHaveBeenCalled()
        expect(h.params.commitDeckStatesToNative).toHaveBeenCalledExactlyOnceWith(
          {
            top: {
              currentSec: h.visible.top,
              lastObservedAtMs: expect.any(Number),
              playing: false
            },
            bottom: {
              currentSec: h.visible.bottom,
              lastObservedAtMs: expect.any(Number),
              playing: false
            }
          },
          { allowPhaseAlignment: false }
        )
        const delta = h.snapshot[source].playbackRate * 0.5
        h.controller.handleDeckRawWaveformScrubPreview(source, {
          anchorSec: h.visible[source] + delta,
          playbackRate: 1
        })
        expect(h.controller.resolveDeckWaveformDragAnchorSec('top')).toBeCloseTo(
          h.visible.top + 0.6,
          9
        )
        expect(h.controller.resolveDeckWaveformDragAnchorSec('bottom')).toBeCloseTo(
          h.visible.bottom + 0.4,
          9
        )
        await Promise.resolve()
      } finally {
        h.stop()
      }
    }
  )

  it('linked pause submits the same visible phase for both decks in one command', async () => {
    const h = createHarness()
    try {
      h.controller.handleDeckPlayPauseToggle('bottom')
      expect(h.params.nativeTransport.setPlaying).not.toHaveBeenCalled()
      expect(h.params.commitDeckStatesToNative).toHaveBeenCalledTimes(1)
      const call = vi.mocked(h.params.commitDeckStatesToNative).mock.calls[0]
      expect(call[0]?.top?.currentSec).toBe(h.visible.top)
      expect(call[0]?.bottom?.currentSec).toBe(h.visible.bottom)
      expect(call[0]?.top?.lastObservedAtMs).toBe(call[0]?.bottom?.lastObservedAtMs)
      await Promise.resolve()
    } finally {
      h.stop()
    }
  })

  it('pause-all also uses one paired command while linked', async () => {
    const h = createHarness()
    try {
      h.controller.pauseAllDeckPlayback()
      expect(h.params.commitDeckStatesToNative).toHaveBeenCalledTimes(1)
      expect(h.params.nativeTransport.setPlaying).not.toHaveBeenCalled()
      await Promise.resolve()
    } finally {
      h.stop()
    }
  })

  it.each(['top', 'bottom'] as const)(
    'paused %s drag and quick reversal commit the final pair without resuming',
    async (source) => {
      const h = createHarness(false)
      try {
        h.controller.handleDeckRawWaveformDragStart(source)
        for (const delta of [2, -1, 0.25]) {
          h.controller.handleDeckRawWaveformScrubPreview(source, {
            anchorSec: h.visible[source] + delta * h.snapshot[source].playbackRate,
            playbackRate: Math.sign(delta)
          })
        }
        const finalTop = h.visible.top + 0.3
        const finalBottom = h.visible.bottom + 0.2
        h.controller.handleDeckRawWaveformDragEnd(source, {
          anchorSec: source === 'top' ? finalTop : finalBottom,
          committed: true
        })
        await vi.waitFor(() => expect(h.params.commitDeckStatesToNative).toHaveBeenCalledTimes(1))
        const overrides = vi.mocked(h.params.commitDeckStatesToNative).mock.calls[0][0]
        expect(overrides?.top?.currentSec).toBeCloseTo(finalTop, 9)
        expect(overrides?.bottom?.currentSec).toBeCloseTo(finalBottom, 9)
        expect(overrides?.top?.playing).toBe(false)
        expect(overrides?.bottom?.playing).toBe(false)
        expect(h.params.startDeckRenderPlaybackClock).not.toHaveBeenCalled()
        expect(h.params.nativeTransport.setPlaying).not.toHaveBeenCalled()
      } finally {
        h.stop()
      }
    }
  )

  it('release waits for an in-flight paired pause and resumes only the latest drag targets', async () => {
    const h = createHarness()
    let finishPause = () => {}
    vi.mocked(h.params.commitDeckStatesToNative).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishPause = resolve
        })
    )
    try {
      h.controller.handleDeckRawWaveformDragStart('bottom')
      h.controller.handleDeckRawWaveformScrubPreview('bottom', {
        anchorSec: h.visible.bottom + 0.8,
        playbackRate: 1
      })
      h.controller.handleDeckRawWaveformDragEnd('bottom', {
        anchorSec: h.visible.bottom + 0.4,
        committed: true
      })
      expect(h.params.commitDeckStatesToNative).toHaveBeenCalledTimes(1)
      finishPause()
      await vi.waitFor(() => expect(h.params.commitDeckStatesToNative).toHaveBeenCalledTimes(3))
      const overrides = vi.mocked(h.params.commitDeckStatesToNative).mock.calls[2][0]
      expect(overrides?.top?.currentSec).toBeCloseTo(h.visible.top + 0.6, 9)
      expect(overrides?.bottom?.currentSec).toBeCloseTo(h.visible.bottom + 0.4, 9)
      expect(overrides?.top?.playing).toBe(true)
      expect(overrides?.bottom?.playing).toBe(true)
      expect(overrides?.top?.lastObservedAtMs).toBe(overrides?.bottom?.lastObservedAtMs)
      expect(h.params.nativeTransport.setPlaying).not.toHaveBeenCalled()
    } finally {
      h.stop()
    }
  })

  it('unlinked drag still pauses only the dragged deck', async () => {
    const h = createHarness()
    h.params.resolveDualTransportSyncEnabled = () => false
    try {
      h.controller.handleDeckRawWaveformDragStart('bottom')
      expect(h.params.nativeTransport.setPlaying).toHaveBeenCalledExactlyOnceWith('bottom', false)
      expect(h.params.commitDeckStatesToNative).not.toHaveBeenCalled()
      expect(h.controller.isDeckWaveformDragging('top')).toBe(false)
      await Promise.resolve()
    } finally {
      h.stop()
    }
  })

  it.each([
    { leader: 'bottom', otherPlaying: true, anchorSec: 10.137, targetSec: 10.137 },
    { leader: 'top', otherPlaying: true, anchorSec: 10.137, targetSec: 10.137 },
    { leader: 'bottom', otherPlaying: false, anchorSec: 9.873, targetSec: 9.873 },
    { leader: 'top', otherPlaying: false, anchorSec: -2.8, targetSec: 0 },
    { leader: 'bottom', otherPlaying: true, anchorSec: -0.01, targetSec: 0 }
  ])(
    '未联结的暂停轨保持 SYNC 并精确落在 $targetSec 秒（Master=$leader，下轨播放=$otherPlaying）',
    async ({ leader, otherPlaying, anchorSec, targetSec }) => {
      const h = createHarness(false)
      h.params.resolveDualTransportSyncEnabled = () => false
      h.snapshot.top.leader = leader === 'top'
      h.snapshot.bottom.leader = leader === 'bottom'
      h.snapshot.bottom.playing = otherPlaying
      h.snapshot.bottom.playingAudible = otherPlaying
      h.params.beginLinkedGridVisualTransaction = vi.fn()
      h.params.commitLinkedGridVisualTransaction = vi.fn(() => true)
      const native = h.params.nativeTransport
      vi.mocked(native.seek).mockImplementation(async (deck, seconds) => {
        h.snapshot[deck].currentSec = seconds
        h.snapshot[deck].renderCurrentSec = seconds
      })
      try {
        h.controller.handleDeckRawWaveformDragStart('top')
        h.controller.handleDeckRawWaveformDragEnd('top', { anchorSec, committed: true })
        await flushCommands()
        expect(h.params.notifyDeckSeekIntent).toHaveBeenCalledExactlyOnceWith('top', targetSec)
        expect(native.seek).toHaveBeenCalledExactlyOnceWith('top', targetSec)
        expect(native.alignToLeader).not.toHaveBeenCalled()
        expect(native.setLeader).not.toHaveBeenCalled()
        expect(native.setSyncEnabled).not.toHaveBeenCalled()
        expect(native.setPlaying).not.toHaveBeenCalled()
        expect(h.params.beginLinkedGridVisualTransaction).not.toHaveBeenCalled()
        expect(h.params.syncDeckRenderState).toHaveBeenCalledExactlyOnceWith({ force: 'top' })
      } finally {
        h.stop()
      }
    }
  )

  it('未联结的播放轨拖动后仍按 SYNC 对拍并恢复播放', async () => {
    const h = createHarness()
    h.params.resolveDualTransportSyncEnabled = () => false
    h.params.beginLinkedGridVisualTransaction = vi.fn()
    h.params.commitLinkedGridVisualTransaction = vi.fn(() => true)
    try {
      h.controller.handleDeckRawWaveformDragStart('bottom')
      h.controller.handleDeckRawWaveformDragEnd('bottom', { anchorSec: 6.137, committed: true })
      await flushCommands()
      const native = h.params.nativeTransport
      expect(native.alignToLeader).toHaveBeenCalledExactlyOnceWith('bottom', 6.137, false)
      expect(native.seek).not.toHaveBeenCalled()
      expect(h.params.commitLinkedGridVisualTransaction).toHaveBeenCalledOnce()
      expect(native.setPlaying).toHaveBeenLastCalledWith('bottom', true)
    } finally {
      h.stop()
    }
  })

  it('unlinked paused drag into negative time clamps seek target back to 0s on release', async () => {
    const h = createHarness(false)
    h.params.resolveDualTransportSyncEnabled = () => false
    Object.assign(h.snapshot.bottom, {
      syncEnabled: false,
      syncLock: 'off',
      currentSec: 0,
      renderCurrentSec: 0
    })
    try {
      h.controller.handleDeckRawWaveformDragStart('bottom')
      h.controller.handleDeckRawWaveformDragEnd('bottom', {
        anchorSec: -2.8,
        committed: true
      })
      expect(h.params.notifyDeckSeekIntent).toHaveBeenCalledExactlyOnceWith('bottom', 0)
      await vi.waitFor(() =>
        expect(h.params.nativeTransport.seek).toHaveBeenCalledExactlyOnceWith('bottom', 0)
      )
      expect(h.params.nativeTransport.setPlaying).not.toHaveBeenCalledWith('bottom', true)
    } finally {
      h.stop()
    }
  })

  it('unlinked playing drag into negative time preserves negative lead-in target and resumes', async () => {
    const h = createHarness(true)
    h.params.resolveDualTransportSyncEnabled = () => false
    Object.assign(h.snapshot.bottom, { syncEnabled: false, syncLock: 'off' })
    vi.mocked(h.params.nativeTransport.seek).mockImplementation(async (deck, sec) => {
      h.snapshot[deck].currentSec = sec
      h.snapshot[deck].renderCurrentSec = sec
    })
    try {
      h.controller.handleDeckRawWaveformDragStart('bottom')
      h.controller.handleDeckRawWaveformDragEnd('bottom', {
        anchorSec: -2.8,
        committed: true
      })
      expect(h.params.notifyDeckSeekIntent).toHaveBeenCalledExactlyOnceWith('bottom', -2.8)
      await vi.waitFor(() =>
        expect(h.params.nativeTransport.setPlaying).toHaveBeenCalledWith('bottom', true)
      )
      expect(h.params.nativeTransport.seek).toHaveBeenCalledExactlyOnceWith('bottom', -2.8)
    } finally {
      h.stop()
    }
  })
})
