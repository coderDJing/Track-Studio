import { describe, expect, it, vi } from 'vitest'
import { createEmptyHorizontalBrowseTransportSnapshot } from '@shared/horizontalBrowseTransport'
import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import { useHorizontalBrowseRenderSync } from '../composables/horizontalBrowse/useHorizontalBrowseRenderSync'
import { resolveHorizontalBrowseRawWaveformRenderViewport } from '../composables/horizontalBrowse/horizontalBrowseRawWaveformViewport'
import { resolveHorizontalBrowseStableCanvasOffsetCssPx } from '../composables/horizontalBrowse/horizontalBrowseStableCanvasPresentation'
import {
  resolveHorizontalBrowseStableOverscanCssPx,
  resolvePixelSnappedCssSize
} from '../composables/horizontalBrowse/horizontalBrowseCanvasGeometry'
import { HORIZONTAL_BROWSE_DETAIL_VISIBLE_DURATION_BASE_SEC } from '../composables/horizontalBrowse/horizontalBrowseWaveform.constants'
import { createHorizontalBrowseDetailLiveCanvasOverlayRenderer } from './horizontalBrowseDetailLiveCanvasOverlay'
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

describe('双轨大波形网格的屏幕坐标', () => {
  it.each(['up', 'down'] as const)('%s 视口不动时区分没有 Cue 和 Cue 在零点', (direction) => {
    const ctx = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn()
    }
    const renderer = createHorizontalBrowseDetailLiveCanvasOverlayRenderer()
    renderer.attach({ getContext: () => ctx } as unknown as OffscreenCanvas)
    const draw = (cueSeconds: number | null) =>
      renderer.render(buildRequest({ direction, cueSeconds, showBeatGrid: false }), -1, 2, null)
    draw(null)
    expect(ctx.fill).not.toHaveBeenCalled()
    draw(0)
    expect(ctx.fill).toHaveBeenCalledTimes(2)
    draw(0)
    expect(ctx.fill).toHaveBeenCalledTimes(2)
    ctx.clearRect.mockClear()
    draw(null)
    expect(ctx.clearRect).toHaveBeenCalledOnce()
    expect(ctx.fill).toHaveBeenCalledTimes(2)
  })

  it.each(['light', 'dark'] as const)(
    '%s 下按不同倍率滚动，网格中心误差不超过一个物理像素',
    (themeVariant) => {
      const state = createEmptyHorizontalBrowseTransportSnapshot()
      state.stateRevision = 1
      const firstBeat = { top: 0.023, bottom: 0.067 }
      const anchor = {
        top: firstBeat.top + (20 * 60) / 120,
        bottom: firstBeat.bottom + (18 * 60) / 132
      }
      for (const deck of ['top', 'bottom'] as const) {
        Object.assign(state[deck], {
          loaded: true,
          playing: true,
          playingAudible: true,
          durationSec: 240,
          bpm: deck === 'top' ? 120 : 132,
          playbackRate: deck === 'top' ? 1.1 : 1,
          leader: deck === 'bottom',
          syncEnabled: deck === 'top',
          syncLock: deck === 'top' ? 'full' : 'off',
          renderCurrentSec: anchor[deck]
        })
      }
      const sync = useHorizontalBrowseRenderSync({
        nativeTransport: { state, snapshot: async () => state },
        resolveDeckPlaying: (deck) => state[deck].playing,
        resolveTransportDeckSnapshot: (deck) => state[deck]
      })
      sync.syncDeckRenderState(1000)
      state.stateRevision++
      state.top.renderCurrentSec += 0.242 * 1.1
      state.bottom.renderCurrentSec += 0.242
      sync.syncDeckRenderState({ snapshotAtMs: 1250, nowMs: 1266, force: 'top' })

      for (const pixelRatio of [1, 1.25, 1.5, 1.75, 2]) {
        const width = resolvePixelSnappedCssSize(1200.37, pixelRatio)
        const overscanCssPx = resolveHorizontalBrowseStableOverscanCssPx(width, pixelRatio)
        const renderWidth = width + 2 * overscanCssPx
        for (const zoom of [20, 120, 180]) {
          const visibleSec = HORIZONTAL_BROWSE_DETAIL_VISIBLE_DURATION_BASE_SEC / zoom
          const gridPositions = (['top', 'bottom'] as const).map((deck) => {
            const { bpm, playbackRate } = state[deck]
            const firstBeatMs = firstBeat[deck] * 1000
            const visible = visibleSec * playbackRate
            const duration = (visible * renderWidth) / width
            const viewport = resolveHorizontalBrowseRawWaveformRenderViewport({
              usePreviewStart: false,
              rangeStartSec: 0,
              rangeDurationSec: visible,
              playbackSeconds: anchor[deck],
              playheadCanvasX: overscanCssPx + 1200.37 / 2,
              renderWidth,
              renderRangeDurationSec: duration,
              stableWaveformSource: true,
              stableOverscanCssPx: overscanCssPx,
              viewportLeftCssPx: 12.3,
              pixelRatio
            })
            const frame = {
              renderToken: 1,
              renderRevision: 1,
              playbackActive: true,
              playbackRate,
              rangeStartSec: viewport.renderRangeStartSec,
              rangeDurationSec: duration,
              viewportRangeStartSec: viewport.viewportRangeStartSec,
              anchorSec: anchor[deck],
              anchorStartedAtMs: 1000,
              renderWidth,
              overscanCssPx,
              pixelRatio
            }
            const request = buildRequest({
              width: renderWidth,
              pixelRatio,
              themeVariant,
              bpm,
              firstBeatMs,
              playbackRate,
              direction: deck === 'top' ? 'up' : 'down',
              stableWaveformSource: true,
              cueSeconds: null,
              beatGridMap: createSongBeatGridMapV2FromFixedGrid({
                bpm,
                firstBeatMs,
                downbeatBeatOffset: 0
              })
            })
            // 记录实际网格绘制的矩形中心，再叠加滚动时的画布位移。
            const centers: number[] = []
            const ctx = {
              setTransform: vi.fn(),
              clearRect: vi.fn(),
              fillRect: (x: number, _y: number, w: number) => centers.push(x + w / 2)
            }
            const renderer = createHorizontalBrowseDetailLiveCanvasOverlayRenderer()
            renderer.attach({ getContext: () => ctx } as unknown as OffscreenCanvas)
            renderer.render(request, frame.rangeStartSec, duration, null)
            const beatX = centers.find((x) => Math.abs(x - renderWidth / 2) < 2)
            expect(beatX).toBeDefined()
            return (timeMs: number) => {
              const sec = sync.resolveDeckRenderCurrentSeconds(deck, timeMs)
              const offset = resolveHorizontalBrowseStableCanvasOffsetCssPx(
                frame,
                sec - visible / 2
              )
              return (beatX! - overscanCssPx + offset) * pixelRatio
            }
          })
          for (let time = 1266; time < 1620; time += 1000 / 120) {
            expect(Math.abs(gridPositions[0](time) - gridPositions[1](time))).toBeLessThanOrEqual(
              1.000001
            )
          }
        }
      }
    }
  )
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
