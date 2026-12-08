import { describe, expect, it, vi } from 'vitest'
import type { createHorizontalBrowseDetailLiveCanvasBufferManager } from './horizontalBrowseDetailLiveCanvasBuffers'
import type { HorizontalBrowseDetailLiveCanvasRenderRequest } from './horizontalBrowseDetailLiveCanvas.types'
import { createHorizontalBrowseDetailLiveCanvasCommittedOverlays } from './horizontalBrowseDetailLiveCanvasOverlayState'

const buildRequest = (
  overrides: Partial<HorizontalBrowseDetailLiveCanvasRenderRequest> = {}
): HorizontalBrowseDetailLiveCanvasRenderRequest => ({
  renderToken: 1,
  width: 1200,
  height: 72,
  pixelRatio: 1,
  bpm: 128,
  firstBeatMs: 0,
  downbeatBeatOffset: 0,
  timeBasisOffsetMs: 0,
  rangeStartSec: 10,
  rangeDurationSec: 16,
  maxSamplesPerPixel: 256,
  showDetailHighlights: false,
  showCenterLine: false,
  showBackground: false,
  showBeatGrid: true,
  allowScrollReuse: true,
  phaseAwareScrollReuse: false,
  waveformLayout: 'top-half',
  waveformRenderStyle: 'raw-curve',
  preferRawPeaksOnly: false,
  showTimelinePlaceholder: false,
  themeVariant: 'dark',
  rawSlot: 'live',
  direction: 'up',
  cueSeconds: 0,
  hotCues: [],
  memoryCues: [],
  loopRange: null,
  cueAccentColor: '#d98921',
  playbackActive: true,
  playbackSeconds: 18,
  playbackSyncRevision: 1,
  playbackRate: 1,
  playbackDurationSec: 240,
  waveformGain: 1,
  ...overrides
})

describe('createHorizontalBrowseDetailLiveCanvasCommittedOverlays', () => {
  it('re-renders committed buffer overlays in-place and patches in-flight render state without touching waveform tiles', () => {
    const overlays = createHorizontalBrowseDetailLiveCanvasCommittedOverlays()
    const renderBuffer0 = vi.fn(() => true)
    const renderBuffer1 = vi.fn(() => true)
    const fakeBufferManager = {
      resolve: (index?: number) =>
        index === 1
          ? { overlayRenderer: { render: renderBuffer1 } }
          : { overlayRenderer: { render: renderBuffer0 } }
    } as unknown as ReturnType<typeof createHorizontalBrowseDetailLiveCanvasBufferManager>

    const baseRequest = buildRequest({ renderTargetIndex: 0 })
    overlays.record(0, baseRequest, 12, 16)

    let pendingRender: HorizontalBrowseDetailLiveCanvasRenderRequest | null = buildRequest({
      renderTargetIndex: 1
    })
    const playbackAnimation = {
      token: 1,
      request: buildRequest(),
      baseSeconds: 18,
      startedAtMs: 100,
      lastRenderedAtMs: 100,
      scrollReuseSuppressedFrames: 0
    }
    const deferredTileWork = {
      request: buildRequest()
    }

    const rendered = overlays.handleWorkerOverlayUpdate({
      patch: {
        cueSeconds: 4,
        hotCues: [{ slot: 0, sec: 16.5, label: 'A' }],
        memoryCues: [{ sec: 8 }],
        loopRange: { startSec: 16, endSec: 20 },
        cueAccentColor: '#d98921'
      },
      bufferManager: fakeBufferManager,
      getPendingRender: () => pendingRender,
      setPendingRender: (next) => {
        pendingRender = next
      },
      playbackAnimation,
      deferredTileWork
    })

    expect(rendered).toBe(true)
    expect(renderBuffer0).toHaveBeenCalledTimes(1)
    expect(renderBuffer0).toHaveBeenCalledWith(
      expect.objectContaining({
        cueSeconds: 4,
        hotCues: [{ slot: 0, sec: 16.5, label: 'A' }],
        memoryCues: [{ sec: 8 }],
        loopRange: { startSec: 16, endSec: 20 }
      }),
      12,
      16,
      null
    )
    expect(renderBuffer1).not.toHaveBeenCalled()
    expect(pendingRender?.hotCues).toEqual([{ slot: 0, sec: 16.5, label: 'A' }])
    expect(playbackAnimation.request.hotCues).toEqual([{ slot: 0, sec: 16.5, label: 'A' }])
    expect(deferredTileWork.request.hotCues).toEqual([{ slot: 0, sec: 16.5, label: 'A' }])
  })
})
