import { computed, reactive } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { createEmptyHorizontalBrowseTransportSnapshot } from '@shared/horizontalBrowseTransport'
import type { ISongInfo } from 'src/types/globals'
import { resolveHorizontalBrowseDeckToolbarBpmInputValue } from './horizontalBrowseModeShellPresentationResolvers'
import { createDefaultDeckToolbarState } from './horizontalBrowseModeShellTypes'
import { useHorizontalBrowseDeckTempoControls } from './useHorizontalBrowseDeckTempoControls'

vi.mock('vue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue')>()
  return {
    ...actual,
    onUnmounted: vi.fn()
  }
})

const createSong = (filePath: string, bpm: number): ISongInfo => ({
  filePath,
  fileName: filePath,
  fileFormat: 'mp3',
  cover: null,
  title: filePath,
  artist: undefined,
  album: undefined,
  duration: '03:00',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined,
  bpm
})

const setup = () => {
  const songs = reactive({
    top: createSong('top.mp3', 120),
    bottom: createSong('bottom.mp3', 136)
  })
  const snapshots = {
    top: {
      playbackRate: 1,
      effectiveBpm: 120,
      syncEnabled: true,
      syncLock: 'full',
      leader: true
    },
    bottom: {
      playbackRate: 120 / 136,
      effectiveBpm: 120,
      syncEnabled: true,
      syncLock: 'full',
      leader: false
    }
  }
  const nativeTransport = {
    setSyncEnabled: vi.fn(async () => undefined),
    setPlaybackRate: vi.fn(async () => undefined),
    setPlaybackRateLive: vi.fn(),
    setLiveClockPlaybackRate: vi.fn()
  }
  const onLiveVisualPlaybackRate = vi.fn()
  const controls = useHorizontalBrowseDeckTempoControls({
    resolveDeckSong: (deck) => songs[deck],
    resolveDeckGridBpm: (deck) => songs[deck].bpm || 0,
    resolveTransportDeckSnapshot: (deck) => snapshots[deck],
    nativeTransport,
    onLiveVisualPlaybackRate
  })

  return { songs, snapshots, controls, nativeTransport, onLiveVisualPlaybackRate }
}

describe('useHorizontalBrowseDeckTempoControls', () => {
  it.each(['top', 'bottom'] as const)('拖动 %s 时另一轨的 BPM 在松手前逐次更新', async (deck) => {
    const { controls, songs, snapshots } = setup()
    const other = deck === 'top' ? 'bottom' : 'top'
    const transport = createEmptyHorizontalBrowseTransportSnapshot()
    transport[other].effectiveBpm = snapshots[other].effectiveBpm
    const display = computed(() =>
      resolveHorizontalBrowseDeckToolbarBpmInputValue({
        deck: other,
        toolbarState: createDefaultDeckToolbarState(),
        deckTempoInputDirty: { top: deck === 'top', bottom: deck === 'bottom' },
        livePreviewBpm: controls.livePreviewBpm[other],
        editMode: false,
        resolveDeckSong: (key) => songs[key],
        resolveDeckGridBpm: (key) => songs[key].bpm || 0,
        resolveTransportDeckSnapshot: (key) => transport[key]
      })
    )
    expect(display.value).toBe('120.00')
    controls.scheduleDeckLiveTargetBpm(deck, 130.01)
    expect(display.value).toBe('130.01')
    controls.scheduleDeckLiveTargetBpm(deck, 129.99)
    expect(display.value).toBe('129.99')
    const commit = controls.commitDeckTargetBpm(deck, 129.99)
    expect(display.value).toBe('129.99')
    transport[other].effectiveBpm = 129.99
    await commit
    expect(controls.livePreviewBpm[other]).toBeNull()
    expect(display.value).toBe('129.99')
  })

  it('取消预览或关闭同步后另一轨不保留拖动值', () => {
    const { controls, snapshots } = setup()
    controls.scheduleDeckLiveTargetBpm('top', 130)
    controls.cancelDeckLiveTargetBpm('top')
    expect(controls.livePreviewBpm.bottom).toBeNull()
    snapshots.bottom.syncEnabled = false
    controls.scheduleDeckLiveTargetBpm('top', 131)
    expect(controls.livePreviewBpm.bottom).toBeNull()
    controls.cancelDeckLiveTargetBpm('top')
  })

  it('拖回原始 BPM 松手也要覆盖已发出的中间速度', async () => {
    const { controls, nativeTransport } = setup()
    controls.scheduleDeckLiveTargetBpm('bottom', 132)
    controls.scheduleDeckLiveTargetBpm('bottom', 120)
    await controls.commitDeckTargetBpm('bottom', 120)
    expect(nativeTransport.setPlaybackRate).toHaveBeenCalledWith('top', 1)
  })

  it('旧提交返回不能清理接着开始的第二次调速', async () => {
    const { controls, nativeTransport, onLiveVisualPlaybackRate } = setup()
    let release!: () => void
    nativeTransport.setPlaybackRate.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          release = () => resolve(undefined)
        })
    )
    controls.scheduleDeckLiveTargetBpm('bottom', 132)
    const first = controls.commitDeckTargetBpm('bottom', 132)
    controls.scheduleDeckLiveTargetBpm('bottom', 140)
    release()
    await first
    expect(controls.livePreviewBpm.top).toBeCloseTo(140)
    expect(onLiveVisualPlaybackRate).toHaveBeenLastCalledWith(
      'bottom',
      expect.closeTo(140 / 136, 8)
    )
    await controls.commitDeckTargetBpm('bottom', 140)
    expect(nativeTransport.setLiveClockPlaybackRate).toHaveBeenLastCalledWith('bottom', null)
  })

  it('从轨调速过程中更换主轨曲目，旧定时器不能修改新曲速度', async () => {
    vi.useFakeTimers()
    try {
      await vi.advanceTimersByTimeAsync(100)
      const { controls, songs, nativeTransport } = setup()
      controls.scheduleDeckLiveTargetBpm('bottom', 132)
      controls.scheduleDeckLiveTargetBpm('bottom', 140)
      expect(nativeTransport.setPlaybackRateLive).toHaveBeenCalledTimes(1)
      songs.top = createSong('next.mp3', 128)
      await vi.advanceTimersByTimeAsync(100)
      expect(controls.livePreviewBpm).toEqual({ top: null, bottom: null })
      expect(nativeTransport.setPlaybackRateLive).toHaveBeenCalledTimes(1)
      expect(nativeTransport.setLiveClockPlaybackRate).toHaveBeenCalledWith('bottom', null)
    } finally {
      vi.useRealTimers()
    }
  })

  it('BeatSync 中拖动从轨 BPM 保持同步并把速度命令发给主轨', async () => {
    const { controls, nativeTransport, onLiveVisualPlaybackRate } = setup()
    controls.scheduleDeckLiveTargetBpm('bottom', 132)

    expect(nativeTransport.setSyncEnabled).not.toHaveBeenCalled()
    expect(nativeTransport.setPlaybackRateLive).toHaveBeenCalledWith('top', 1.1)
    expect(nativeTransport.setLiveClockPlaybackRate).toHaveBeenCalledWith('top', 1.1)
    expect(nativeTransport.setLiveClockPlaybackRate).toHaveBeenCalledWith(
      'bottom',
      expect.closeTo(132 / 136, 8)
    )

    await controls.commitDeckTargetBpm('bottom', 132)

    expect(nativeTransport.setSyncEnabled).not.toHaveBeenCalled()
    expect(nativeTransport.setPlaybackRate).toHaveBeenCalledWith('top', 1.1)
    expect(onLiveVisualPlaybackRate).toHaveBeenCalledWith('top', null)
    expect(onLiveVisualPlaybackRate).toHaveBeenCalledWith('bottom', null)
  })
})
