import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createHorizontalBrowseStableInteractionHandoff } from './horizontalBrowseStableInteractionHandoff'

afterEach(() => vi.unstubAllGlobals())

const setup = (preserved: boolean) => {
  const frames = new Map<number, FrameRequestCallback>()
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    frames.set(++id, fn)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key))
  const step = () => {
    const callbacks = Array.from(frames.values())
    frames.clear()
    callbacks.forEach((callback) => callback(performance.now()))
  }
  const previewStartSec = ref(0)
  const draws: number[] = []
  const handoff = createHorizontalBrowseStableInteractionHandoff({
    previewStartSec,
    compactVisualWaveformActive: ref(true),
    normalizeSeconds: (seconds) => seconds,
    clampPreviewStart: (seconds) => seconds,
    resolvePlaybackAlignedStart: (seconds) => seconds - 6,
    resolveVisibleDurationSec: () => 12,
    resolveRenderedCanvasViewportStartSec: () => null,
    suppressStablePlaybackReanchor: vi.fn(),
    stopStableCanvasPlayback: vi.fn(),
    hideStableCanvasPresentation: () => preserved,
    drawWaveformNow: () => draws.push(previewStartSec.value + 6),
    scheduleDraw: vi.fn(),
    playheadRatio: 0.5
  })
  return { handoff, draws, step }
}

describe('大波形远距离跳转的绘制调度', () => {
  it('保留旧画面时同一轮只提交最新目标，无需等待浏览器绘制', async () => {
    const { handoff, draws, step } = setup(true)
    handoff.forceRenderStableSeekTarget(75)
    handoff.forceRenderStableSeekTarget(90)
    await Promise.resolve()
    expect(draws).toEqual([90])
    step()
    step()
    expect(draws).toEqual([90])
  })

  it('需要先隐藏旧画面时仍保留原来的绘制间隔', async () => {
    const { handoff, draws, step } = setup(false)
    handoff.forceRenderStableSeekTarget(75)
    await Promise.resolve()
    step()
    expect(draws).toEqual([])
    step()
    expect(draws).toEqual([75])
  })

  it.each([true, false])('画面保留状态 %s 下取消后不再绘制', async (preserved) => {
    const { handoff, draws, step } = setup(preserved)
    handoff.forceRenderStableSeekTarget(75)
    handoff.clearStableSeekRenderRaf()
    await Promise.resolve()
    step()
    step()
    expect(draws).toEqual([])
  })
})
