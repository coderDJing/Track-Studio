import { effectScope, nextTick, reactive, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { createEmptyHorizontalBrowseTransportSnapshot } from '@shared/horizontalBrowseTransport'
import type { ISongInfo } from 'src/types/globals'
import { useHorizontalBrowseFaderControls } from './useHorizontalBrowseFaderControls'
import { useHorizontalBrowseDeckPlaybackController } from './useHorizontalBrowseDeckPlaybackController'
import { useHorizontalBrowseWaveformPresentationCoordinator } from './horizontalBrowseWaveformPresentationCoordinator'
import { createHorizontalBrowseWaveformPresentationShellBridge } from './horizontalBrowseWaveformPresentationShellBridge'

const song: ISongInfo = {
  filePath: 'track.wav',
  fileName: 'track.wav',
  fileFormat: 'wav',
  cover: null,
  title: undefined,
  artist: undefined,
  album: undefined,
  duration: '3:00',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined
}

describe('双轨联结 sync 状态恢复与拖拽中途开启/关闭', () => {
  it.each([
    ['leader', 'eject'],
    ['prepare', 'eject'],
    ['leader', 'replace'],
    ['prepare', 'replace'],
    ['leader', 'dispose']
  ] as const)('联结等待 %s 时一轨发生 %s，旧请求不会重新同步或起播', async (stage, action) => {
    const snapshot = createEmptyHorizontalBrowseTransportSnapshot()
    snapshot.top.playing = true
    const bottom = ref<ISongInfo | null>(song)
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const setLeader = vi.fn(async () => {
      if (stage === 'leader') await gate
    })
    const preparePlayhead = vi.fn(async () => {
      if (stage === 'prepare') await gate
    })
    const setPlaying = vi.fn()
    const setSyncEnabled = vi.fn(async (deck: 'top' | 'bottom', enabled: boolean) => {
      snapshot[deck].syncEnabled = enabled
    })
    const cancel = vi.fn()
    const scope = effectScope()
    const controls = scope.run(() =>
      useHorizontalBrowseFaderControls({
        topDeckSong: ref(song),
        bottomDeckSong: bottom,
        setting: { horizontalBrowseFaderControlsExpanded: true },
        deckSyncState: { leaderDeck: 'top' },
        nativeTransport: {
          setBandState: vi.fn(),
          setCueMonitorEnabled: vi.fn(),
          setLeader,
          setSyncEnabled,
          alignToLeader: vi.fn(),
          setPlaying,
          preparePlayhead
        },
        beginLinkedGridVisualTransaction: vi.fn(),
        cancelLinkedGridVisualTransaction: cancel,
        commitDeckStatesToNative: vi.fn(),
        syncDeckRenderState: vi.fn(),
        resolveDeckSong: (deck) => (deck === 'top' ? song : bottom.value),
        resolveDeckPlaying: (deck) => snapshot[deck].playing,
        resolveDeckCurrentSeconds: () => 0,
        resolveDeckDurationSeconds: () => 180,
        resolveTransportDeckSnapshot: (deck) => snapshot[deck]
      })
    )!
    try {
      const activation = controls.activateDualTransportSync()
      await vi.waitFor(() =>
        expect(stage === 'leader' ? setLeader : preparePlayhead).toHaveBeenCalled()
      )
      if (action === 'dispose') scope.stop()
      else bottom.value = action === 'eject' ? null : { ...song, filePath: 'replaced.wav' }
      await nextTick()
      release()
      const result = await activation
      await vi.waitFor(() => expect(controls.dualTransportSyncDeactivating.value).toBe(false))
      expect(setPlaying).not.toHaveBeenCalled()
      expect(snapshot.top.syncEnabled).toBe(false)
      expect(snapshot.bottom.syncEnabled).toBe(false)
      expect(controls.dualTransportSyncEnabled.value).toBe(false)
      expect(cancel).toHaveBeenCalledOnce()
      expect(result).toBe(false)
    } finally {
      release()
      scope.stop()
    }
  })

  it.each(['top', 'bottom'] as const)(
    '%s 曲尾 Loop 在最后 80ms 仍保持联结，实际 PCM 提前结束时自动解除',
    async (deck) => {
      const snapshot = reactive(createEmptyHorizontalBrowseTransportSnapshot())
      for (const target of [snapshot.top, snapshot.bottom]) {
        Object.assign(target, {
          playing: true,
          playingAudible: true,
          syncEnabled: true,
          syncLock: 'full',
          durationSec: 180,
          effectiveDurationSec: 180,
          currentSec: 170
        })
      }
      const scope = effectScope()
      const controls = scope.run(() =>
        useHorizontalBrowseFaderControls({
          topDeckSong: ref(song),
          bottomDeckSong: ref(song),
          setting: { horizontalBrowseFaderControlsExpanded: true },
          deckSyncState: { leaderDeck: deck },
          nativeTransport: {
            setBandState: vi.fn(),
            setCueMonitorEnabled: vi.fn(),
            setLeader: vi.fn(),
            setSyncEnabled: vi.fn(),
            alignToLeader: vi.fn(),
            setPlaying: vi.fn()
          },
          commitDeckStatesToNative: vi.fn(),
          syncDeckRenderState: vi.fn(),
          resolveDeckSong: () => song,
          resolveDeckPlaying: (key) => snapshot[key].playing,
          resolveDeckCurrentSeconds: (key) => snapshot[key].currentSec,
          resolveDeckDurationSeconds: (key) => snapshot[key].durationSec,
          resolveTransportDeckSnapshot: (key) => snapshot[key]
        })
      )!
      try {
        await controls.activateDualTransportSync()
        const target = snapshot[deck]
        Object.assign(target, {
          loopActive: true,
          loopStartSec: 179.5,
          loopEndSec: 180,
          currentSec: 179.98
        })
        await nextTick()
        expect(controls.dualTransportSyncEnabled.value).toBe(true)
        Object.assign(target, { loopActive: false, currentSec: 179.5, playingAudible: false })
        await nextTick()
        expect(controls.dualTransportSyncEnabled.value).toBe(true)
        // 解码完成，只修正有效时长，曲目信息和播放位置保持不变。
        target.effectiveDurationSec = 179.5
        await nextTick()
        expect(controls.dualTransportSyncEnabled.value).toBe(false)
      } finally {
        scope.stop()
      }
    }
  )

  it.each(['top', 'bottom'] as const)(
    '开启联结前两轨均未开 sync，%s 为主轨时，关闭联结先解除从轨再解除主轨',
    async (leader) => {
      const follower = leader === 'top' ? 'bottom' : 'top'
      const snapshot = createEmptyHorizontalBrowseTransportSnapshot()
      for (const deck of [snapshot.top, snapshot.bottom]) {
        deck.playing = true
        deck.syncEnabled = false
        deck.syncLock = 'off'
      }
      let finishFollowerUnlock = () => {}
      const followerUnlock = new Promise<void>((resolve) => {
        finishFollowerUnlock = resolve
      })
      const setSyncEnabled = vi.fn(async (deck: 'top' | 'bottom', enabled: boolean) => {
        snapshot[deck].syncEnabled = enabled
        snapshot[deck].syncLock = enabled ? 'full' : 'off'
      })
      const clearLinkedPresentation = vi.fn()
      const scope = effectScope()
      const controls = scope.run(() =>
        useHorizontalBrowseFaderControls({
          topDeckSong: ref(song),
          bottomDeckSong: ref(song),
          setting: { horizontalBrowseFaderControlsExpanded: true },
          deckSyncState: { leaderDeck: leader },
          nativeTransport: {
            setBandState: vi.fn(),
            setCueMonitorEnabled: vi.fn(),
            setLeader: vi.fn().mockResolvedValue(undefined),
            setSyncEnabled,
            alignToLeader: vi.fn().mockResolvedValue(undefined),
            setPlaying: vi.fn().mockResolvedValue(undefined)
          },
          commitDeckStatesToNative: vi.fn().mockResolvedValue(undefined),
          syncDeckRenderState: vi.fn(),
          clearLinkedPresentation,
          resolveDeckSong: () => song,
          resolveDeckPlaying: () => true,
          resolveDeckCurrentSeconds: () => 0,
          resolveDeckDurationSeconds: () => 180,
          resolveTransportDeckSnapshot: (deck) => snapshot[deck]
        })
      )!
      try {
        await controls.activateDualTransportSync()
        setSyncEnabled.mockClear()
        setSyncEnabled.mockReturnValueOnce(followerUnlock)

        controls.deactivateDualTransportSync()
        controls.deactivateDualTransportSync()
        expect(setSyncEnabled.mock.calls).toEqual([[follower, false]])
        expect(clearLinkedPresentation).not.toHaveBeenCalled()

        finishFollowerUnlock()
        await vi.waitFor(() => expect(controls.dualTransportSyncDeactivating.value).toBe(false))
        expect(setSyncEnabled.mock.calls).toEqual([
          [follower, false],
          [leader, false]
        ])
        expect(clearLinkedPresentation).toHaveBeenCalledOnce()
      } finally {
        scope.stop()
      }
    }
  )

  it('开启联结前两轨已开启 sync 时，关闭联结保留两轨 sync 开启状态', async () => {
    const snapshot = createEmptyHorizontalBrowseTransportSnapshot()
    for (const deck of [snapshot.top, snapshot.bottom]) {
      deck.playing = true
      deck.playingAudible = true
      deck.syncEnabled = true
      deck.syncLock = 'full'
    }
    const setSyncEnabled = vi.fn().mockResolvedValue(undefined)
    const clearLinkedPresentation = vi.fn()
    const scope = effectScope()
    const controls = scope.run(() =>
      useHorizontalBrowseFaderControls({
        topDeckSong: ref(song),
        bottomDeckSong: ref(song),
        setting: { horizontalBrowseFaderControlsExpanded: true },
        deckSyncState: { leaderDeck: 'top' },
        nativeTransport: {
          setBandState: vi.fn(),
          setCueMonitorEnabled: vi.fn(),
          setLeader: vi.fn().mockResolvedValue(undefined),
          setSyncEnabled,
          alignToLeader: vi.fn().mockResolvedValue(undefined),
          setPlaying: vi.fn().mockResolvedValue(undefined)
        },
        commitDeckStatesToNative: vi.fn().mockResolvedValue(undefined),
        syncDeckRenderState: vi.fn(),
        clearLinkedPresentation,
        resolveDeckSong: () => song,
        resolveDeckPlaying: () => true,
        resolveDeckCurrentSeconds: () => 12,
        resolveDeckDurationSeconds: () => 180,
        resolveTransportDeckSnapshot: (deck) => snapshot[deck]
      })
    )!
    try {
      await controls.activateDualTransportSync()
      controls.deactivateDualTransportSync()
      await vi.waitFor(() => expect(controls.dualTransportSyncDeactivating.value).toBe(false))
      expect(setSyncEnabled).not.toHaveBeenCalledWith('top', false)
      expect(setSyncEnabled).not.toHaveBeenCalledWith('bottom', false)
      expect(clearLinkedPresentation).toHaveBeenCalledOnce()
    } finally {
      scope.stop()
    }
  })

  it('开启联结前仅单轨开启 Beat Sync 时，关闭联结精确恢复单轨 sync 与原 Master', async () => {
    const snapshot = createEmptyHorizontalBrowseTransportSnapshot()
    snapshot.top.playing = true
    snapshot.top.syncEnabled = false
    snapshot.top.leader = true
    snapshot.bottom.playing = false
    snapshot.bottom.syncEnabled = true
    snapshot.bottom.syncLock = 'full'

    const deckSyncState = { leaderDeck: 'top' as string }
    const setLeader = vi.fn(async (deck?: 'top' | 'bottom' | null) => {
      deckSyncState.leaderDeck = deck ?? ''
      snapshot.top.leader = deck === 'top'
      snapshot.bottom.leader = deck === 'bottom'
    })
    const setSyncEnabled = vi.fn(async (deck: 'top' | 'bottom', enabled: boolean) => {
      snapshot[deck].syncEnabled = enabled
      snapshot[deck].syncLock = enabled ? 'full' : 'off'
    })
    const scope = effectScope()
    const controls = scope.run(() =>
      useHorizontalBrowseFaderControls({
        topDeckSong: ref(song),
        bottomDeckSong: ref(song),
        setting: { horizontalBrowseFaderControlsExpanded: true },
        deckSyncState,
        nativeTransport: {
          setBandState: vi.fn(),
          setCueMonitorEnabled: vi.fn(),
          setLeader,
          setSyncEnabled,
          alignToLeader: vi.fn().mockResolvedValue(undefined),
          setPlaying: vi.fn().mockResolvedValue(undefined)
        },
        commitDeckStatesToNative: vi.fn().mockResolvedValue(undefined),
        syncDeckRenderState: vi.fn(),
        resolveDeckSong: () => song,
        resolveDeckPlaying: (deck) => snapshot[deck].playing,
        resolveDeckCurrentSeconds: (deck) => snapshot[deck].currentSec,
        resolveDeckDurationSeconds: () => 180,
        resolveTransportDeckSnapshot: (deck) => snapshot[deck]
      })
    )!
    try {
      await controls.activateDualTransportSync()
      expect(snapshot.top.syncEnabled).toBe(true)
      expect(snapshot.bottom.syncEnabled).toBe(true)

      // Simulate leader temporarily changing during linked boundary handling
      deckSyncState.leaderDeck = 'bottom'
      setSyncEnabled.mockClear()
      setLeader.mockClear()

      controls.deactivateDualTransportSync()
      await vi.waitFor(() => expect(controls.dualTransportSyncDeactivating.value).toBe(false))

      expect(setSyncEnabled).toHaveBeenCalledExactlyOnceWith('top', false)
      expect(setLeader).toHaveBeenCalledExactlyOnceWith('top')
      expect(snapshot.top.syncEnabled).toBe(false)
      expect(snapshot.bottom.syncEnabled).toBe(true)
    } finally {
      scope.stop()
    }
  })

  it('一轨正在播放、另一轨拖拽到起点前且未松手时按 X 开启联结：不跳回开头、无缝升级为联结拖拽并在松手后同步起播', async () => {
    vi.stubGlobal('window', { setInterval: vi.fn(() => 1), clearInterval: vi.fn() })
    const scope = effectScope()
    const snapshot = createEmptyHorizontalBrowseTransportSnapshot()
    Object.assign(snapshot.top, {
      loaded: true,
      playheadLoaded: true,
      playing: true,
      playingAudible: true,
      durationSec: 180,
      effectiveDurationSec: 180,
      currentSec: 32.5,
      renderCurrentSec: 32.5,
      playbackRate: 1,
      leader: true,
      syncEnabled: false
    })
    Object.assign(snapshot.bottom, {
      loaded: true,
      playheadLoaded: true,
      playing: false,
      playingAudible: false,
      durationSec: 180,
      effectiveDurationSec: 180,
      currentSec: 0,
      renderCurrentSec: 0,
      playbackRate: 1,
      leader: false,
      syncEnabled: false
    })
    const renderSec = { top: 32.5, bottom: 0 }
    const deckSyncState = { leaderDeck: 'top' }

    const commitDeckStatesToNative = vi.fn(async (overrides) => {
      for (const deck of ['top', 'bottom'] as const) {
        const override = overrides?.[deck]
        if (!override) continue
        if (typeof override.currentSec === 'number') {
          snapshot[deck].currentSec = override.currentSec
          snapshot[deck].renderCurrentSec = override.currentSec
          renderSec[deck] = override.currentSec
        }
        if (typeof override.playing === 'boolean') {
          snapshot[deck].playing = override.playing
          snapshot[deck].playingAudible = override.playing && snapshot[deck].currentSec >= 0
        }
      }
    })
    const alignToLeader = vi.fn(async (deck: 'top' | 'bottom', targetSec?: number) => {
      // Simulate beat-grid snap in negative region (-3.2 -> -3.12) and tempo rate match
      const aligned = (targetSec ?? 0) + 0.08
      snapshot[deck].currentSec = aligned
      snapshot[deck].renderCurrentSec = aligned
      snapshot[deck].playbackRate = 1.05
      snapshot[deck].playheadLoaded = aligned >= 0
      renderSec[deck] = aligned
    })
    const setSyncEnabled = vi.fn(async (deck: 'top' | 'bottom', enabled: boolean) => {
      snapshot[deck].syncEnabled = enabled
      snapshot[deck].syncLock = enabled ? 'full' : 'off'
    })
    const setPlaying = vi.fn(async (deck: 'top' | 'bottom', playing: boolean) => {
      snapshot[deck].playing = playing
      snapshot[deck].playingAudible = playing && snapshot[deck].currentSec >= 0
    })
    const preparePlayhead = vi.fn(async () => {})
    const reanchorDeckActiveDrag = vi.fn(() => true)

    const presentation = useHorizontalBrowseWaveformPresentationCoordinator()
    const fader = scope.run(() =>
      useHorizontalBrowseFaderControls({
        topDeckSong: ref(song),
        bottomDeckSong: ref(song),
        setting: { horizontalBrowseFaderControlsExpanded: true },
        deckSyncState,
        nativeTransport: {
          setBandState: vi.fn(),
          setCueMonitorEnabled: vi.fn(),
          setLeader: vi.fn().mockResolvedValue(undefined),
          setSyncEnabled,
          alignToLeader,
          setPlaying,
          preparePlayhead
        },
        commitDeckStatesToNative,
        syncDeckRenderState: vi.fn(),
        clearLinkedPresentation: presentation.clearLinkedPresentation,
        resolveDeckSong: () => song,
        resolveDeckPlaying: (deck) => snapshot[deck].playing,
        resolveDeckCurrentSeconds: (deck) => snapshot[deck].currentSec,
        resolveDeckRenderCurrentSeconds: (deck) => renderSec[deck],
        resolveDeckDurationSeconds: () => 180,
        resolveTransportDeckSnapshot: (deck) => snapshot[deck]
      })
    )!

    const playback = scope.run(() =>
      useHorizontalBrowseDeckPlaybackController({
        touchDeckInteraction: vi.fn(),
        notifyDeckSeekIntent: (deck, seconds) => {
          presentation.markSeek(deck, seconds)
          renderSec[deck] = seconds
        },
        holdDeckRenderCurrentSeconds: (deck, seconds) => {
          renderSec[deck] = seconds
        },
        startDeckRenderPlaybackClock: (deck, seconds) => {
          renderSec[deck] = seconds
        },
        nativeTransport: {
          setPlaying,
          setLeader: vi.fn().mockResolvedValue(undefined),
          preparePlayhead,
          seek: vi.fn().mockResolvedValue(undefined),
          setScrubPreview: vi.fn().mockResolvedValue(undefined),
          beatsync: vi.fn().mockResolvedValue(undefined),
          alignToLeader,
          setSyncEnabled,
          snapshot: vi.fn(async () => snapshot)
        },
        syncDeckRenderState: vi.fn(),
        commitDeckStatesToNative,
        resolveDeckSong: () => song,
        resolveDeckGridBpm: () => 128,
        resolveDeckDurationSeconds: () => 180,
        resolveDeckCurrentSeconds: (deck) => snapshot[deck].currentSec,
        resolveDeckRenderCurrentSeconds: (deck) => renderSec[deck],
        resolveDeckPlaying: (deck) => snapshot[deck].playing,
        resolveDeckLoaded: () => true,
        resolveTransportDeckSnapshot: (deck) => snapshot[deck],
        isDeckLoopActive: () => false,
        syncDeckIntoLoopRangeBeforePlay: async () => {},
        applyDeckStoredCueDefinition: async () => null,
        resolveDualTransportSyncEnabled: () => fader.dualTransportSyncEnabled.value
      })
    )!

    const bridge = createHorizontalBrowseWaveformPresentationShellBridge({
      presentation,
      resolveLinkedDragActive: () => fader.dualTransportSyncEnabled.value,
      resolveZoomLinked: () => true,
      resolveDeckRenderCurrentSeconds: (deck) => renderSec[deck],
      resolveDeckWaveformDragAnchorSec: playback.resolveDeckWaveformDragAnchorSec,
      startDeckRawWaveformDrag: playback.handleDeckRawWaveformDragStart,
      previewDeckRawWaveformScrub: playback.handleDeckRawWaveformScrubPreview,
      endDeckRawWaveformDrag: playback.handleDeckRawWaveformDragEnd,
      resolveDeckSyncEnabled: (deck) => snapshot[deck].syncEnabled,
      resolveTransportDeckSnapshot: (deck) => snapshot[deck],
      reanchorDeckActiveDrag,
      resolveActiveWaveformDragSession: playback.resolveActiveWaveformDragSession,
      cancelPendingWaveformDragReleases: playback.cancelPendingWaveformDragReleases,
      promoteActiveWaveformDragToLinked: playback.promoteActiveWaveformDragToLinked,
      demoteLinkedWaveformDragToSingle: playback.demoteLinkedWaveformDragToSingle,
      bindFaderWaveformDragBridge: fader.bindWaveformDragBridge
    })

    try {
      // 1. User drags bottom deck to -3.2s (before track start) and DOES NOT release
      bridge.handleDeckRawWaveformDragStart('bottom')
      bridge.handleDeckRawWaveformScrubPreview('bottom', {
        anchorSec: -3.2,
        playbackRate: -1
      })
      expect(playback.isDeckWaveformDragging('bottom')).toBe(true)
      expect(playback.isDeckWaveformDragging('top')).toBe(false)
      expect(playback.resolveDeckWaveformDragAnchorSec('bottom')).toBe(-3.2)

      // 2. While holding mouse down, user presses X (activateDualTransportSync)
      await fader.activateDualTransportSync()

      // Top deck must NEVER jump to 0: stays anchored at 32.5s and enters linked-drag
      expect(alignToLeader).toHaveBeenCalledExactlyOnceWith('bottom', -3.2, false)
      expect(setPlaying).not.toHaveBeenCalledWith('bottom', true)
      expect(playback.isDeckWaveformDragging('top')).toBe(true)
      expect(playback.isDeckWaveformDragging('bottom')).toBe(true)
      expect(playback.resolveDeckWaveformDragAnchorSec('top')).toBeCloseTo(32.5, 6)
      expect(playback.resolveDeckWaveformDragAnchorSec('bottom')).toBeCloseTo(-3.12, 6)
      expect(reanchorDeckActiveDrag).toHaveBeenCalledExactlyOnceWith(
        'bottom',
        expect.closeTo(-3.12, 6)
      )
      expect(presentation.state.top.owner).toBe('linked-drag')
      expect(presentation.state.top.anchorSec).toBeCloseTo(32.5, 6)
      expect(presentation.state.bottom.owner).toBe('linked-drag')
      expect(presentation.state.bottom.anchorSec).toBeCloseTo(-3.12, 6)

      // 3. Continuing to move mouse moves both linked waveforms together without jumping to 0
      bridge.handleDeckRawWaveformScrubPreview('bottom', {
        anchorSec: -2.07, // +1.05s on bottom (rate 1.05) => +1.0s on top (rate 1.0)
        playbackRate: 1
      })
      expect(presentation.state.top.anchorSec).toBeCloseTo(33.5, 6)
      expect(presentation.state.bottom.anchorSec).toBeCloseTo(-2.07, 6)

      // 4. Releasing mouse commits both positions, prepares negative lead-in playhead, and resumes both
      bridge.handleDeckRawWaveformDragEnd('bottom', {
        anchorSec: -2.07,
        committed: true
      })
      await vi.waitFor(() => expect(snapshot.top.playing).toBe(true))
      expect(snapshot.bottom.playing).toBe(true)
      expect(snapshot.top.currentSec).toBeCloseTo(33.5, 6)
      expect(snapshot.bottom.currentSec).toBeCloseTo(-2.07, 6)
      expect(preparePlayhead).toHaveBeenCalledWith('bottom')

      // 5. Start a linked drag while both are playing, then press X mid-drag to cancel link:
      // passive top deck immediately exits drag, restores pre-link sync (false), and resumes playing,
      // while bottom deck remains in single-deck drag until released.
      bridge.handleDeckRawWaveformDragStart('bottom')
      bridge.handleDeckRawWaveformScrubPreview('bottom', {
        anchorSec: -1.02, // +1.05s on bottom => +1.0s on top (34.5s)
        playbackRate: 1
      })
      expect(playback.isDeckWaveformDragging('top')).toBe(true)
      expect(playback.isDeckWaveformDragging('bottom')).toBe(true)

      fader.deactivateDualTransportSync()
      await vi.waitFor(() => expect(fader.dualTransportSyncDeactivating.value).toBe(false))

      expect(snapshot.top.syncEnabled).toBe(false)
      expect(snapshot.bottom.syncEnabled).toBe(false)
      expect(playback.isDeckWaveformDragging('top')).toBe(false)
      expect(playback.isDeckWaveformDragging('bottom')).toBe(true)
      expect(snapshot.top.playing).toBe(true)
      expect(presentation.state.bottom.owner).toBe('drag')
      expect(presentation.state.bottom.linked).toBe(false)
      expect(presentation.state.top.owner).toBe('playback')
      expect(presentation.state.top.linked).toBe(false)
    } finally {
      scope.stop()
      vi.unstubAllGlobals()
    }
  })
})
