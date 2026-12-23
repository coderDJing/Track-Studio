import { ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  HorizontalBrowseDetailLiveCanvasRenderRequest,
  HorizontalBrowseDetailLiveCanvasWorkerIncoming
} from '@renderer/workers/horizontalBrowseDetailLiveCanvas.types'
import { useHorizontalBrowseRawWaveformCanvas } from './useHorizontalBrowseRawWaveformCanvas'
import { resolveAudioEditOverlayViewport } from './audioEditDetailSelectionOverlay'

vi.mock('@renderer/composables/useWaveformThemeRedraw', () => ({ useWaveformThemeRedraw: vi.fn() }))

afterEach(() => {
  vi.unstubAllGlobals()
})

const setupCanvas = (theme: 'light' | 'dark', stable: boolean, tiled: boolean) => {
  const events = new EventTarget()
  let request: HorizontalBrowseDetailLiveCanvasRenderRequest
  vi.stubGlobal(
    'Worker',
    class {
      addEventListener = events.addEventListener.bind(events)
      removeEventListener = events.removeEventListener.bind(events)
      terminate = vi.fn()
      postMessage(message: HorizontalBrowseDetailLiveCanvasWorkerIncoming) {
        if (message.type === 'render') request = message.payload
      }
    }
  )
  vi.stubGlobal('window', { devicePixelRatio: 1 })
  vi.stubGlobal('document', {
    documentElement: { classList: { contains: (name: string) => name === 'theme-' + theme } }
  })
  vi.stubGlobal('getComputedStyle', () => ({
    width: '1200px',
    height: '100px',
    getPropertyValue: () => ''
  }))
  const element = () => ({
    style: {
      setProperty(name: string, value: string) {
        Object.assign(this, { [name]: value })
      },
      removeProperty(name: string) {
        Reflect.deleteProperty(this, name)
      }
    },
    clientWidth: 1200,
    getBoundingClientRect: () => ({ left: 0 }),
    transferControlToOffscreen: vi.fn()
  })
  const dragging = ref(false)
  const previewStartSec = ref(54)
  const samples = new Float32Array(120)
  const canvas = useHorizontalBrowseRawWaveformCanvas({
    song: () => null,
    direction: () => 'up',
    cueSeconds: () => 0,
    hotCues: () => [],
    memoryCues: () => [],
    loopRange: () => null,
    currentSeconds: () => 60,
    playbackRate: () => 1,
    visualTimeScale: () => 1,
    playing: ref(false),
    playbackSyncRevision: ref(0),
    rawData: ref({
      duration: 120,
      frames: 120,
      rate: 1,
      sampleRate: 44100,
      minLeft: samples,
      maxLeft: samples,
      minRight: samples,
      maxRight: samples
    }),
    mixxxData: ref(null),
    previewStartSec,
    previewZoom: ref(20),
    previewBpm: ref(120),
    previewFirstBeatMs: ref(0),
    previewDownbeatBeatOffset: ref(0),
    previewTimeBasisOffsetMs: ref(0),
    dragging,
    previewLoading: ref(false),
    allowNegativeTimeline: () => true,
    waveformLayout: () => 'top-half',
    waveformRenderStyle: () => 'columns',
    stableWaveformSource: () => stable
  })
  canvas.wrapRef.value = element() as unknown as HTMLDivElement
  if (tiled) {
    for (const target of canvas.waveformTileContainerRefs) {
      target.value = element() as unknown as HTMLDivElement
    }
  }
  for (const target of [
    canvas.waveformCanvasRef,
    canvas.waveformCanvasBackRef,
    canvas.overlayCanvasRef,
    canvas.overlayCanvasBackRef
  ]) {
    target.value = element() as unknown as HTMLCanvasElement
  }
  const render = (ready = true) => {
    expect(request.themeVariant).toBe(theme)
    const payload = {
      ...request,
      ready,
      renderedTileSlotIndexes: request.tilePlan?.visibleSlotIndexes
    }
    events.dispatchEvent(new MessageEvent('message', { data: { type: 'rendered', payload } }))
  }
  const checkPosition = (seconds: number) => {
    const viewport = resolveAudioEditOverlayViewport({
      dragging: dragging.value,
      displayViewportStartSec: canvas.displayViewportStartSec.value,
      displayViewportDurationSec: canvas.displayViewportDurationSec.value,
      previewStartSec: previewStartSec.value,
      visibleDurationSec: canvas.resolveVisibleDurationSec()
    })
    expect(viewport.startSec).toBeCloseTo(canvas.resolveRenderedCanvasViewportStartSec()!, 7)
    expect(viewport.startSec + viewport.durationSec / 2).toBeCloseTo(seconds, 7)
  }
  return { canvas, dragging, previewStartSec, render, checkPosition }
}

describe('暂停轨越过曲头松手时段落和大波形的同步', () => {
  it.each([
    { theme: 'light', stable: true, tiled: true, anchor: -2 },
    { theme: 'dark', stable: true, tiled: true, anchor: -8 },
    { theme: 'light', stable: false, tiled: true, anchor: -8 },
    { theme: 'dark', stable: false, tiled: true, anchor: -2 },
    { theme: 'light', stable: false, tiled: false, anchor: -2 },
    { theme: 'dark', stable: false, tiled: false, anchor: -8 }
  ] as const)(
    '$theme, stable=$stable, tiled=$tiled, anchor=$anchor',
    ({ theme, stable, tiled, anchor }) => {
      const { canvas, dragging, previewStartSec, render, checkPosition } = setupCanvas(
        theme,
        stable,
        tiled
      )
      try {
        canvas.drawWaveformNow()
        render()
        checkPosition(60)
        dragging.value = true
        canvas.beginDragCanvasPresentation()
        previewStartSec.value = canvas.resolvePlaybackAlignedStart(anchor)
        canvas.updateDragCanvasPresentation()
        render()
        checkPosition(anchor)
        previewStartSec.value = canvas.resolvePlaybackAlignedStart(0)
        canvas.endDragCanvasPresentation(previewStartSec.value)
        dragging.value = false
        // 拖动帧两侧各多覆盖半屏（6 秒）。超出时两层一起等，覆盖时两层立即归位。
        const heldPosition = anchor < -6 ? anchor : 0
        checkPosition(heldPosition)
        canvas.syncDragPresentationReleaseViewportStart(0)
        checkPosition(heldPosition)
        render(false)
        checkPosition(heldPosition)
        render()
        checkPosition(0)
        expect(canvas.dragPresentationReleaseActive.value).toBe(false)
      } finally {
        canvas.dispose()
      }
    }
  )
})
