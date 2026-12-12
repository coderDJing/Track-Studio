import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import { createEmptyHorizontalBrowseTransportSnapshot } from '@shared/horizontalBrowseTransport'
import { useHorizontalBrowseDeckCueController } from './useHorizontalBrowseDeckCueController'
import { resolveHorizontalBrowseDeckSyncUiEnabled } from './horizontalBrowseShellState'

const flushCue = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

const pendingPause = () => {
  let resume!: () => void
  const promise = new Promise<void>((resolve) => {
    resume = resolve
  })
  return { promise, resume }
}

const createHarness = () => {
  const state = createEmptyHorizontalBrowseTransportSnapshot()
  const cue = { top: ref(4), bottom: ref(8) }
  const visible = { top: 4, bottom: 8 }
  const song = { filePath: 'cue.wav' } as ISongInfo
  type Deck = 'top' | 'bottom'
  for (const deck of ['top', 'bottom'] as const) {
    Object.assign(state[deck], { currentSec: visible[deck], syncEnabled: true, syncLock: 'full' })
  }
  const nativeTransport = {
    setPlaying: vi.fn(async (deck: Deck, playing: boolean) => {
      state[deck].playing = playing
    }),
    seek: vi.fn(async (deck: Deck, sec: number) => {
      state[deck].currentSec = sec
    }),
    setSyncEnabled: vi.fn(async (deck: Deck, enabled: boolean) => {
      state[deck].syncEnabled = enabled
    })
  }
  const params = {
    nativeTransport,
    touchDeckInteraction: vi.fn(),
    notifyDeckSeekIntent: (deck: Deck, sec: number) => {
      visible[deck] = sec
    },
    syncDeckRenderState: vi.fn(),
    resolveDeckSong: () => song,
    resolveDeckLoaded: () => true,
    resolveDeckPlaying: (deck: Deck) => state[deck].playing,
    resolveDeckCurrentSeconds: (deck: Deck) => state[deck].currentSec,
    resolveDeckRenderCurrentSeconds: (deck: Deck) => visible[deck],
    resolveTransportDeckSnapshot: (deck: Deck) => state[deck],
    resolveDeckCuePointRef: (deck: Deck) => cue[deck],
    resolveDeckCuePlacementSec: (deck: Deck, anchor?: number | null) =>
      Math.round((anchor ?? state[deck].currentSec) * 2) / 2,
    resolveDeckWaveformDragAnchorSec: (): number | null => null,
    commitDeckWaveformDragCuePlacement: vi.fn()
  }
  const controller = useHorizontalBrowseDeckCueController(params)
  return { controller, state, nativeTransport, cue, visible, params }
}

describe('双轨 Cue 交接', () => {
  it('从按住 Cue 到松手回跳结束，Sync 按钮保持原来的显示状态', async () => {
    const h = createHarness()
    const runtime = h.controller.resolveDeckCuePreviewRuntimeState('top')
    const syncVisible = () =>
      resolveHorizontalBrowseDeckSyncUiEnabled(
        true,
        h.state.top.syncEnabled,
        runtime.syncEnabledBefore
      )
    const pause = pendingPause()
    h.controller.handleDeckCueHotkeyDown('top')
    await flushCue()
    expect(h.state.top.syncEnabled).toBe(false)
    expect(syncVisible()).toBe(true)
    h.nativeTransport.setPlaying.mockImplementationOnce(() => pause.promise)
    h.controller.handleDeckCueHotkeyUp('top')
    expect(runtime.active).toBe(false)
    expect(syncVisible()).toBe(true)
    pause.resume()
    await flushCue()
    expect(runtime.syncEnabledBefore).toBe(false)
    expect(syncVisible()).toBe(true)
    h.state.top.syncEnabled = false
    expect(syncVisible()).toBe(false)
  })

  it('原来没有开启 Sync 且恰好在 Cue 时不多发 seek 或 Sync 指令', async () => {
    const h = createHarness()
    h.state.top.syncEnabled = false
    h.state.top.syncLock = 'off'
    h.controller.handleDeckCueHotkeyDown('top')
    await flushCue()
    expect(h.nativeTransport.seek).not.toHaveBeenCalled()
    expect(h.state.top.playing).toBe(true)
    h.controller.handleDeckCueHotkeyUp('top')
    await flushCue()
    expect(h.nativeTransport.seek).toHaveBeenCalledExactlyOnceWith('top', 4)
    expect(h.nativeTransport.setSyncEnabled).not.toHaveBeenCalled()
  })

  it('播放中按 Cue 仍然只回到原点并暂停，不改写 Cue', async () => {
    const h = createHarness()
    h.state.top.playing = true
    h.visible.top = h.state.top.currentSec = 20
    expect(h.controller.handleDeckCueHotkeyDown('top')).toBe(false)
    await flushCue()
    expect(h.nativeTransport.setPlaying).toHaveBeenCalledExactlyOnceWith('top', false)
    expect(h.nativeTransport.seek).toHaveBeenCalledExactlyOnceWith('top', 4)
    expect(h.cue.top.value).toBe(4)
  })

  it('拖动中标记 Cue 后继续拖动并松手，迟到的设点操作不能把播放头拉回', async () => {
    const h = createHarness()
    h.params.resolveDeckWaveformDragAnchorSec = () => 7.513
    const pause = pendingPause()
    h.nativeTransport.setPlaying.mockImplementationOnce(() => pause.promise)
    const task = h.controller.handleDeckSetCueFromCurrentPosition('top')
    h.params.resolveDeckWaveformDragAnchorSec = () => null
    h.visible.top = h.state.top.currentSec = 7.91
    pause.resume()
    await task
    expect(h.cue.top.value).toBe(7.5)
    expect(h.visible.top).toBe(7.91)
    expect(h.nativeTransport.seek).not.toHaveBeenCalled()
  })

  it.each(['top', 'bottom'] as const)('%s 暂停后立即设 Cue 按已经显示的落点吸附', async (deck) => {
    const h = createHarness()
    h.visible[deck] = 10.251
    h.state[deck].currentSec = 10.249
    expect(h.controller.handleDeckCueHotkeyDown(deck)).toBe(false)
    await flushCue()
    expect(h.cue[deck].value).toBe(10.5)
    expect(h.nativeTransport.seek).toHaveBeenCalledWith(deck, 10.5)
  })

  it('停在 Cue 附近仍触发试听，但从精确的 Cue 起播', async () => {
    const h = createHarness()
    h.visible.top = h.state.top.currentSec = 4.019
    expect(h.controller.handleDeckCueHotkeyDown('top')).toBe(true)
    await flushCue()
    expect(h.state.top.playing).toBe(true)
    expect(h.state.top.currentSec).toBe(4)
    expect(h.cue.top.value).toBe(4)
    expect(h.nativeTransport.seek.mock.invocationCallOrder[0]).toBeLessThan(
      h.nativeTransport.setPlaying.mock.invocationCallOrder[0]
    )
  })

  it('松开后在暂停回执前再次按下，不吃键、不让旧回跳打断试听，松开恢复原 Sync', async () => {
    const h = createHarness()
    const { controller, nativeTransport, state } = h
    controller.handleDeckCueHotkeyDown('top')
    await flushCue()
    state.top.currentSec = 4.12
    const pause = pendingPause()
    nativeTransport.setPlaying.mockImplementationOnce(async () => {
      await pause.promise
      state.top.playing = false
    })
    controller.handleDeckCueHotkeyUp('top')
    expect(controller.handleDeckCueHotkeyDown('top')).toBe(true)
    pause.resume()
    await flushCue()
    expect(state.top.playing).toBe(true)
    expect(state.top.syncEnabled).toBe(false)
    expect(state.top.currentSec).toBe(4)
    expect(nativeTransport.seek).toHaveBeenCalledTimes(1)
    controller.handleDeckCueHotkeyUp('top')
    await flushCue()
    expect(state.top.playing).toBe(false)
    expect(state.top.syncEnabled).toBe(true)
    expect(state.bottom.syncEnabled).toBe(true)
  })

  it('试听松开后立即换曲，不让旧回跳或旧 Sync 覆盖新曲', async () => {
    const h = createHarness()
    h.controller.handleDeckCueHotkeyDown('bottom')
    await flushCue()
    const pause = pendingPause()
    h.nativeTransport.setPlaying.mockImplementationOnce(() => pause.promise)
    h.controller.handleDeckCueHotkeyUp('bottom')
    h.controller.resetDeckCueInteractionState('bottom')
    pause.resume()
    await flushCue()
    expect(h.nativeTransport.seek).not.toHaveBeenCalled()
    expect(h.nativeTransport.setSyncEnabled).not.toHaveBeenCalledWith('bottom', true)
  })

  it('鼠标试听期间按下并松开键盘 Cue，不会抢走鼠标的试听会话', async () => {
    const h = createHarness()
    h.controller.handleDeckCuePointerDown('top', {
      button: 0,
      pointerId: 8,
      preventDefault: vi.fn()
    } as unknown as PointerEvent)
    await flushCue()
    h.controller.handleDeckCueHotkeyDown('top')
    h.controller.handleDeckCueHotkeyUp('top')
    await flushCue()
    expect(h.state.top.playing).toBe(true)
    expect(h.nativeTransport.seek).not.toHaveBeenCalled()
    h.controller.stopAllDeckCuePreview()
    await flushCue()
    expect(h.state.top.playing).toBe(false)
    expect(h.state.top.syncEnabled).toBe(true)
  })
})
