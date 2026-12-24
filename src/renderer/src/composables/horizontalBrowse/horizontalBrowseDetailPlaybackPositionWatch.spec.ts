import { nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { watchHorizontalBrowseDetailPlaybackPosition } from './horizontalBrowseDetailPlaybackPositionWatch'

describe('双轨详细波形停止滚动', () => {
  it.each([true, false])('暂停保留画面，曲尾必须推进到最后一帧，联结=%s', async (linked) => {
    const seconds = ref(238)
    const playing = ref(true)
    const applyStableCanvasPresentation = vi.fn(() => ({ applied: true }))
    const applyPreviewPlaybackPosition = vi.fn()
    const stop = watchHorizontalBrowseDetailPlaybackPosition({
      direction: () => 'up',
      currentSeconds: () => seconds.value,
      playbackActive: () => playing.value,
      songKey: () => 'tail.wav',
      playbackSyncRevision: () => 1,
      seekRevision: () => 0,
      seekTargetSeconds: () => 0,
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
      playbackDiscontinuityDetector: { reset: vi.fn(), check: () => false },
      applyPreviewPlaybackPosition,
      dragReleaseHandoff: { consume: () => false, matches: () => false },
      applyStablePresentationSeekTarget: () => false,
      startStableSeekSyncHandoff: vi.fn(),
      isStableSeekSyncHandoffActive: () => false,
      forceRenderStableSeekTarget: vi.fn(),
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
