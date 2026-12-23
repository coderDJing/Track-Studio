import { effectScope, nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { createHorizontalBrowseWaveformPointerInteraction } from './horizontalBrowseWaveformPointerInteraction'

const createHarness = (linkedRelease = true) => {
  const dragging = ref(false)
  const linkedDragActive = ref(false)
  const linkedDragAnchorSec = ref<number | null>(null)
  const linkedReleaseActive = ref(linkedRelease)
  const hasSong = ref(true)
  const playing = ref(false)
  const dragPlayback = ref<boolean | null>(null)
  const previewStartSec = ref(5)
  const callOrder: string[] = []
  const beginDragReleaseHandoff = vi.fn(() => callOrder.push('handoff'))
  const clearDragReleaseHandoff = vi.fn(() => callOrder.push('clear-handoff'))
  const updateDragCanvasPresentation = vi.fn()
  const endDragCanvasPresentation = vi.fn(() => {
    callOrder.push('end-presentation')
    return { requiresRender: true }
  })
  const drawWaveformNow = vi.fn()
  const scrubReanchor = vi.fn()
  const scrubStop = vi.fn()
  const emitDragSessionEnd = vi.fn()
  const windowListeners = new Map<string, EventListener>()
  vi.stubGlobal('window', {
    addEventListener: vi.fn((type: string, listener: EventListener) => {
      windowListeners.set(type, listener)
    }),
    removeEventListener: vi.fn((type: string) => {
      windowListeners.delete(type)
    })
  })
  let api!: ReturnType<typeof createHorizontalBrowseWaveformPointerInteraction>

  const scope = effectScope()
  scope.run(() => {
    api = createHorizontalBrowseWaveformPointerInteraction({
      wrapRef: ref({ clientWidth: 700 } as HTMLDivElement),
      dragging,
      previewStartSec,
      previewZoom: ref(1),
      previewMaxZoom: ref(8),
      direction: () => 'down',
      hasSong: () => hasSong.value,
      resolvePreviewDurationSec: () => 100,
      resolveVisibleDurationSec: () => 10,
      resolvePreviewAnchorSec: () => previewStartSec.value + 5,
      resolveWaveformCurrentSeconds: () => previewStartSec.value + 5,
      clampPreviewStart: (seconds) => seconds,
      beginDragCanvasPresentation: () => ({ viewportStartSec: previewStartSec.value }),
      updateDragCanvasPresentation,
      endDragCanvasPresentation,
      clearDragReleaseHandoff,
      beginDragReleaseHandoff,
      scrubPreview: {
        start: vi.fn(),
        update: vi.fn(),
        reanchor: scrubReanchor,
        stop: scrubStop
      },
      handlePreviewMouseDownForGridTargetSelect: () => false,
      emitToolbarState: vi.fn(),
      schedulePersistGridDefinition: vi.fn(),
      emitDragSessionStart: vi.fn(),
      emitDragSessionEnd,
      emitZoomChange: vi.fn(),
      linkedDragActive: () => linkedDragActive.value,
      linkedDragAnchorSec: () => linkedDragAnchorSec.value,
      linkedReleaseActive: () => linkedReleaseActive.value,
      resolvePlaybackActive: () => playing.value,
      resolveDragResumeOnRelease: () => playing.value,
      resolveDragPlayback: () => dragPlayback.value,
      maybeContinueWaveformSource: vi.fn(),
      drawWaveformNow,
      scheduleDraw: vi.fn(),
      zoomStepFactor: 1.25,
      minZoom: 1,
      clampNumber: (value, min, max) => Math.max(min, Math.min(max, value))
    })
  })

  return {
    scope,
    api,
    dragging,
    linkedDragActive,
    linkedDragAnchorSec,
    linkedReleaseActive,
    hasSong,
    previewStartSec,
    callOrder,
    beginDragReleaseHandoff,
    clearDragReleaseHandoff,
    updateDragCanvasPresentation,
    endDragCanvasPresentation,
    drawWaveformNow,
    scrubReanchor,
    scrubStop,
    emitDragSessionEnd,
    playing,
    dragPlayback,
    windowListeners
  }
}

describe('createHorizontalBrowseWaveformPointerInteraction', () => {
  it('窗口失焦按取消拖动收尾，迟到的 pointerup 不会提交遗留位置', () => {
    const h = createHarness()
    h.api.handlePointerDown({
      button: 0,
      pointerId: 4,
      clientX: 100,
      pointerType: 'mouse',
      preventDefault: vi.fn()
    } as unknown as PointerEvent)
    const lateUp = h.windowListeners.get('pointerup')
    h.windowListeners.get('blur')?.(new Event('blur'))
    expect(h.dragging.value).toBe(false)
    expect(h.scrubStop).toHaveBeenCalledExactlyOnceWith({ flushPending: false })
    expect(h.emitDragSessionEnd).toHaveBeenCalledExactlyOnceWith({
      anchorSec: 10,
      committed: false
    })
    expect(h.windowListeners.size).toBe(0)
    lateUp?.({ pointerId: 4, clientX: 20 } as PointerEvent)
    expect(h.emitDragSessionEnd).toHaveBeenCalledOnce()
    h.scope.stop()
  })

  it('联结被动轨正常松手时先建立交接再结束拖动呈现', async () => {
    const harness = createHarness()
    harness.linkedDragAnchorSec.value = 20
    harness.linkedDragActive.value = true
    await nextTick()

    expect(harness.previewStartSec.value).toBe(15)

    harness.linkedDragActive.value = false
    await nextTick()

    expect(harness.beginDragReleaseHandoff).toHaveBeenCalledWith(20)
    expect(harness.clearDragReleaseHandoff).not.toHaveBeenCalled()
    expect(harness.callOrder).toEqual(['handoff', 'end-presentation'])
    expect(harness.endDragCanvasPresentation).toHaveBeenCalledWith(15, true)
    expect(harness.drawWaveformNow).not.toHaveBeenCalled()
    harness.scope.stop()
  })

  it('联结被动轨因歌曲卸载而结束时清除交接', async () => {
    const harness = createHarness()
    harness.linkedDragAnchorSec.value = 20
    harness.linkedDragActive.value = true
    await nextTick()

    harness.hasSong.value = false
    await nextTick()

    expect(harness.beginDragReleaseHandoff).not.toHaveBeenCalled()
    expect(harness.clearDragReleaseHandoff).toHaveBeenCalledOnce()
    expect(harness.callOrder).toEqual(['clear-handoff', 'end-presentation'])
    harness.scope.stop()
  })

  it('联结被动轨锚点为 null 时不会误转为 0 秒回到开头', async () => {
    const harness = createHarness()
    harness.previewStartSec.value = 25
    harness.linkedDragAnchorSec.value = null
    harness.linkedDragActive.value = true
    await nextTick()

    expect(harness.previewStartSec.value).toBe(25)
    expect(harness.updateDragCanvasPresentation).not.toHaveBeenCalled()
    harness.scope.stop()
  })

  it('拖拽中途取消联结时，被动轨立即重绘退出拖动呈现而不卡在配对屏障', async () => {
    const harness = createHarness(false)
    harness.linkedDragAnchorSec.value = 20
    harness.linkedDragActive.value = true
    await nextTick()

    harness.linkedDragActive.value = false
    await nextTick()

    expect(harness.endDragCanvasPresentation).toHaveBeenCalledWith(15, false)
    expect(harness.drawWaveformNow).toHaveBeenCalledWith({ preferPreviewStart: true })
    harness.scope.stop()
  })

  it('主动轨拖拽中途开启联结重锚时更新起点并重置 scrub 预览基准', () => {
    const harness = createHarness()
    harness.dragging.value = true

    const reanchored = harness.api.reanchorActiveDrag(-3.12)

    expect(reanchored).toBe(true)
    expect(harness.previewStartSec.value).toBeCloseTo(-8.12, 6)
    expect(harness.scrubReanchor).toHaveBeenCalledExactlyOnceWith(-3.12)
    expect(harness.updateDragCanvasPresentation).toHaveBeenCalledOnce()
    harness.scope.stop()
  })

  it.each([true, false])('曲头拖动时切换播放意图，松手按照最新选择定位（原播放=%s）', (playing) => {
    const h = createHarness()
    try {
      h.playing.value = playing
      h.previewStartSec.value = -5
      h.api.handlePointerDown({
        button: 0,
        pointerId: 1,
        clientX: 100,
        pointerType: 'mouse',
        preventDefault: vi.fn()
      } as unknown as PointerEvent)
      h.playing.value = false
      h.dragPlayback.value = !playing
      h.windowListeners.get('pointerup')?.({
        pointerId: 1,
        clientX: 310,
        pointerType: 'mouse'
      } as unknown as PointerEvent)
      const anchorSec = playing ? 0 : -3
      expect(h.beginDragReleaseHandoff).toHaveBeenCalledExactlyOnceWith(anchorSec)
      expect(h.emitDragSessionEnd).toHaveBeenCalledExactlyOnceWith({ anchorSec, committed: true })
    } finally {
      h.scope.stop()
    }
  })

  it('暂停态单轨拖到负时间松手时回弹并归零到歌曲开头 0 秒', () => {
    const harness = createHarness()
    harness.playing.value = false
    harness.previewStartSec.value = -5 // anchor = 0s

    harness.api.handlePointerDown({
      button: 0,
      pointerId: 1,
      clientX: 100,
      pointerType: 'mouse',
      preventDefault: vi.fn()
    } as unknown as PointerEvent)

    // 向右拖动 210px（3 秒），进入 -3s 负时间区间
    harness.windowListeners.get('pointerup')?.({
      pointerId: 1,
      clientX: 310,
      pointerType: 'mouse'
    } as unknown as PointerEvent)

    expect(harness.previewStartSec.value).toBe(-5)
    expect(harness.beginDragReleaseHandoff).toHaveBeenCalledExactlyOnceWith(0)
    expect(harness.endDragCanvasPresentation).toHaveBeenCalledExactlyOnceWith(-5, false)
    expect(harness.scrubStop).toHaveBeenCalledExactlyOnceWith({ flushPending: false })
    expect(harness.emitDragSessionEnd).toHaveBeenCalledExactlyOnceWith({
      anchorSec: 0,
      committed: true
    })
    harness.scope.stop()
  })

  it('播放态单轨拖到负时间松手时不回弹，保留负时间锚点继续播放', () => {
    const harness = createHarness()
    harness.playing.value = true
    harness.previewStartSec.value = -5 // anchor = 0s

    harness.api.handlePointerDown({
      button: 0,
      pointerId: 2,
      clientX: 100,
      pointerType: 'mouse',
      preventDefault: vi.fn()
    } as unknown as PointerEvent)
    // 拖拽期间底层会先暂停，松手判断仍以起拖前播放态为准
    harness.playing.value = false

    harness.windowListeners.get('pointerup')?.({
      pointerId: 2,
      clientX: 310,
      pointerType: 'mouse'
    } as unknown as PointerEvent)

    expect(harness.previewStartSec.value).toBeCloseTo(-8, 6)
    expect(harness.beginDragReleaseHandoff).toHaveBeenCalledExactlyOnceWith(-3)
    expect(harness.endDragCanvasPresentation).toHaveBeenCalledExactlyOnceWith(-8, false)
    expect(harness.scrubStop).toHaveBeenCalledExactlyOnceWith({ flushPending: true })
    expect(harness.emitDragSessionEnd).toHaveBeenCalledExactlyOnceWith({
      anchorSec: -3,
      committed: true
    })
    harness.scope.stop()
  })
})
