import { nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { watchHorizontalBrowseDetailPlaybackPosition } from './horizontalBrowseDetailPlaybackPositionWatch'
import { createHorizontalBrowsePlaybackDiscontinuityDetector } from './horizontalBrowseRawWaveformDetailMath'

const setupWatch = (linked: boolean) => {
  const seconds = ref(238)
  const playing = ref(true)
  const seekRevision = ref(0)
  const forceRenderStableSeekTarget = vi.fn(() => true)
  const applyStableCanvasPresentation = vi.fn(() => ({ applied: true }))
  const applyPreviewPlaybackPosition = vi.fn()
  const stop = watchHorizontalBrowseDetailPlaybackPosition({
    direction: () => 'up',
    currentSeconds: () => seconds.value,
    playbackActive: () => playing.value,
    songKey: () => 'tail.wav',
    playbackSyncRevision: () => 1,
    seekRevision: () => seekRevision.value,
    seekTargetSeconds: () => 60,
    playbackRate: () => 1,
    linkedGridActive: () => linked,
    linkedGridVisualPending: () => false,
    linkedGridVisualTransactionCommitted: () => false,
    setLinkedGridVisualTransactionCommitted: vi.fn(),
    dragging: ref(false),
    compactVisualWaveformActive: ref(true),
    dragPresentationReleaseActive: ref(false),
    syncDragPresentationReleaseViewportStart: vi.fn(),
    consumeDragPresentationReleaseRequiresFreshFrame: () => false,
    normalizePreviewTimelineSeconds: (sec) => sec,
    resolveEffectiveTimelineEndSec: () => 238.15,
    playbackDiscontinuityDetector: createHorizontalBrowsePlaybackDiscontinuityDetector(),
    applyPreviewPlaybackPosition,
    dragReleaseHandoff: { consume: () => false, matches: () => false },
    applyStablePresentationSeekTarget: () => false,
    startStableSeekSyncHandoff: vi.fn(),
    isStableSeekSyncHandoffActive: () => seekRevision.value > 0,
    forceRenderStableSeekTarget,
    isStablePlaybackToggleRenderHeld: () => true,
    stopStableCanvasPlayback: vi.fn(),
    consumeDragReleaseStablePresentationOffsetLimit: () => undefined,
    measureStableCanvasPresentation: () => ({
      frame: null,
      offsetCssPx: 42,
      presentable: true,
      reanchorNeeded: false
    }),
    adoptStableCanvasRenderRevision: () => true,
    hideStableCanvasPresentation: vi.fn(),
    applyStableCanvasPresentation,
    reanchorStableCanvasPlayback: vi.fn(),
    resolveWaveformPlaybackRate: () => 1,
    maybeContinueWaveformSource: vi.fn(),
    stablePlaybackReanchorCanReanchor: () => false
  })
  return {
    seconds,
    playing,
    seekRevision,
    forceRenderStableSeekTarget,
    applyStableCanvasPresentation,
    applyPreviewPlaybackPosition,
    stop
  }
}

describe('双轨详细波形定位', () => {
  it('立即绘制后正常播放不会再次触发定位，真实的时钟跳跃仍会重画', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const { seconds, seekRevision, forceRenderStableSeekTarget, stop } = setupWatch(false)
    try {
      seconds.value = 238.01
      await nextTick()
      seekRevision.value++
      seconds.value = 60
      await nextTick()
      clock.mockReturnValue(1016)
      seconds.value = 60.016
      await nextTick()
      expect(forceRenderStableSeekTarget).toHaveBeenCalledExactlyOnceWith(60)
      clock.mockReturnValue(1032)
      seconds.value = 60.5
      await nextTick()
      expect(forceRenderStableSeekTarget).toHaveBeenCalledTimes(2)
      expect(forceRenderStableSeekTarget).toHaveBeenLastCalledWith(60.5)
    } finally {
      stop()
      clock.mockRestore()
    }
  })

  it.each([true, false])('暂停保留画面，曲尾必须推进到最后一帧，联结=%s', async (linked) => {
    const { seconds, playing, applyStableCanvasPresentation, applyPreviewPlaybackPosition, stop } =
      setupWatch(linked)
    try {
      playing.value = false
      await nextTick()
      expect(applyStableCanvasPresentation).not.toHaveBeenCalled()
      seconds.value = 238.15
      await nextTick()
      expect(applyStableCanvasPresentation).toHaveBeenCalledWith(238.15)
      expect(applyPreviewPlaybackPosition).toHaveBeenCalledWith(238.15, false)
    } finally {
      stop()
    }
  })
})
