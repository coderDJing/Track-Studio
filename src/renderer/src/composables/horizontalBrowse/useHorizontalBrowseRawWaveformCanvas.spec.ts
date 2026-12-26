import { computed, ref, shallowRef } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { RawWaveformData } from '@renderer/composables/mixtape/types'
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

const setupCanvas = (
  theme: 'light' | 'dark',
  stable: boolean,
  tiled: boolean,
  layout: 'top-half' | 'full' = 'top-half'
) => {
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
  const playing = ref(false)
  const previewBpm = ref(120)
  const rawData = shallowRef<RawWaveformData | null>({
    duration: 120,
    frames: 120,
    rate: 1,
    sampleRate: 44100,
    minLeft: samples,
    maxLeft: samples,
    minRight: samples,
    maxRight: samples
  })
  const song = { filePath: 'song.wav', duration: '02:00' } as ISongInfo
  const canvas = useHorizontalBrowseRawWaveformCanvas({
    song: () => song,
    direction: () => 'up',
    cueSeconds: () => 0,
    hotCues: () => [],
    memoryCues: () => [],
    loopRange: () => null,
    currentSeconds: () => 60,
    playbackRate: () => 1,
    visualTimeScale: () => 1,
    playing,
    playbackSyncRevision: ref(0),
    rawData,
    mixxxData: ref(null),
    previewStartSec,
    previewZoom: ref(20),
    previewBpm,
    previewFirstBeatMs: ref(0),
    previewDownbeatBeatOffset: ref(0),
    previewTimeBasisOffsetMs: ref(0),
    dragging,
    previewLoading: computed(() => !rawData.value),
    allowNegativeTimeline: () => true,
    waveformLayout: () => layout,
    waveformRenderStyle: () => 'columns',
    stableWaveformSource: () => stable && !!rawData.value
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
  const render = (ready = true, response = request) => {
    expect(response.themeVariant).toBe(theme)
    const payload = {
      ...response,
      ready,
      renderedTileSlotIndexes: response.tilePlan?.visibleSlotIndexes
    }
    events.dispatchEvent(new MessageEvent('message', { data: { type: 'rendered', payload } }))
  }
  const checkPosition = (seconds: number) => {
    const viewport = resolveAudioEditOverlayViewport({
      dragging: layout === 'full' && dragging.value,
      displayViewportStartSec: canvas.displayViewportStartSec.value,
      displayViewportDurationSec: canvas.displayViewportDurationSec.value,
      previewStartSec: previewStartSec.value,
      visibleDurationSec: canvas.resolveVisibleDurationSec()
    })
    expect(viewport.startSec).toBeCloseTo(canvas.resolveRenderedCanvasViewportStartSec()!, 7)
    expect(viewport.startSec + viewport.durationSec / 2).toBeCloseTo(seconds, 7)
  }
  return {
    canvas,
    dragging,
    previewStartSec,
    render,
    checkPosition,
    playing,
    previewBpm,
    rawData,
    request: () => request
  }
}

describe.each(['light', 'dark'] as const)('%s 双轨大波形交互', (theme) => {
  it('点远处又点回原画面时，晚到的远处帧不能覆盖最后一次点击', () => {
    const { canvas, previewStartSec, checkPosition, render, request } = setupCanvas(
      theme,
      true,
      true
    )
    try {
      canvas.drawWaveformNow()
      render()
      const original = canvas.resolveActiveCanvasBufferIndex()
      expect(canvas.hideStableCanvasPresentation()).toBe(true)
      previewStartSec.value = canvas.resolvePlaybackAlignedStart(110)
      canvas.drawWaveformNow({ preferPreviewStart: true, viewportOnly: true })
      const distant = request()
      expect(distant.renderTargetIndex).not.toBe(original)
      checkPosition(60)
      expect(canvas.applyStableCanvasSeekTarget(61)).toBe(true)
      checkPosition(61)
      render(true, distant)
      expect(canvas.resolveActiveCanvasBufferIndex()).toBe(original)
      checkPosition(61)
      expect(canvas.displayReady.value).toBe(true)
    } finally {
      canvas.dispose()
    }
  })

  it.each([1, -1])('方向 %i 接近边界提前画，越界才切换并按最新位置展示', (sign) => {
    const { canvas, dragging, previewStartSec, render, checkPosition, request } = setupCanvas(
      theme,
      true,
      true
    )
    try {
      canvas.drawWaveformNow()
      render()
      const original = canvas.resolveActiveCanvasBufferIndex()
      const first = request()
      dragging.value = true
      canvas.beginDragCanvasPresentation()
      const move = (delta: number) => {
        const seconds = 60 + sign * delta
        previewStartSec.value = canvas.resolvePlaybackAlignedStart(seconds)
        canvas.updateDragCanvasPresentation()
        checkPosition(seconds)
      }
      move(12)
      expect(request()).toBe(first)
      move(35)
      const next = request()
      expect(next).not.toBe(first)
      expect(next.renderTargetIndex).not.toBe(original)
      move(35.5)
      render()
      expect(canvas.resolveActiveCanvasBufferIndex()).toBe(original)
      checkPosition(60 + sign * 35.5)
      move(37)
      expect(request()).toBe(next)
      expect(canvas.resolveActiveCanvasBufferIndex()).toBe(next.renderTargetIndex)
    } finally {
      canvas.dispose()
    }
  })

  it('快速越过预绘范围时直接请求最新位置，忽略过时的回报', () => {
    const { canvas, dragging, previewStartSec, render, checkPosition, request } = setupCanvas(
      theme,
      true,
      true
    )
    try {
      canvas.drawWaveformNow()
      render()
      dragging.value = true
      canvas.beginDragCanvasPresentation()
      previewStartSec.value = canvas.resolvePlaybackAlignedStart(95)
      canvas.updateDragCanvasPresentation()
      const prefetch = request()
      previewStartSec.value = canvas.resolvePlaybackAlignedStart(110)
      canvas.updateDragCanvasPresentation()
      const latest = request()
      expect(latest.renderToken).toBeGreaterThan(prefetch.renderToken)
      render(true, prefetch)
      expect(canvas.resolvePreviewAnchorSec()).toBeCloseTo(110)
      checkPosition(96)
      render(true, latest)
      checkPosition(110)
    } finally {
      canvas.dispose()
    }
  })

  it.each([true, false])('反向拖动并松手，预绘完成状态 %s 不改变落点', (ready) => {
    const { canvas, dragging, previewStartSec, render, checkPosition, request } = setupCanvas(
      theme,
      true,
      true
    )
    try {
      canvas.drawWaveformNow()
      render()
      const first = request()
      dragging.value = true
      canvas.beginDragCanvasPresentation()
      previewStartSec.value = canvas.resolvePlaybackAlignedStart(95)
      canvas.updateDragCanvasPresentation()
      const prefetch = request()
      expect(prefetch).not.toBe(first)
      if (ready) render()
      previewStartSec.value = canvas.resolvePlaybackAlignedStart(60)
      canvas.updateDragCanvasPresentation()
      canvas.endDragCanvasPresentation(previewStartSec.value)
      dragging.value = false
      if (!ready) render(true, prefetch)
      expect(canvas.dragPresentationReleaseActive.value).toBe(false)
      expect(canvas.resolveActiveCanvasBufferIndex()).toBe(first.renderTargetIndex)
      checkPosition(60)
    } finally {
      canvas.dispose()
    }
  })

  it('整幅波形沿用原来的跳转和拖拽时机', () => {
    const { canvas, dragging, previewStartSec, render, request } = setupCanvas(
      theme,
      true,
      true,
      'full'
    )
    try {
      canvas.drawWaveformNow()
      render()
      const first = request()
      expect(canvas.hideStableCanvasPresentation()).not.toBe(true)
      dragging.value = true
      canvas.beginDragCanvasPresentation()
      previewStartSec.value = canvas.resolvePlaybackAlignedStart(95)
      canvas.updateDragCanvasPresentation()
      expect(request()).toBe(first)
    } finally {
      canvas.dispose()
    }
  })
})

it.each(['light', 'dark'] as const)('%s 波形未到时先滚动拍网，波形到达后保持播放位置', (theme) => {
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1)
  )
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const { canvas, render, playing, previewBpm, rawData, request, checkPosition } = setupCanvas(
    theme,
    true,
    false
  )
  try {
    const waveform = rawData.value
    rawData.value = null
    playing.value = true
    previewBpm.value = 0
    canvas.drawWaveformNow()
    expect(request()).toMatchObject({ rawSlot: null, showBeatGrid: false })
    render(false)
    previewBpm.value = 120
    canvas.scheduleGridOverlayDraw()
    canvas.drawWaveformNow()
    expect(request()).toMatchObject({ rawSlot: null, playbackActive: true, showBeatGrid: true })
    render(false)
    expect(canvas.placeholderVisible.value).toBe(true)
    canvas.resetWaveformRenderState({ preserveDisplay: true })
    rawData.value = waveform
    canvas.drawWaveformNow()
    expect(request()).toMatchObject({ stableWaveformSource: true, showBeatGrid: true })
    render()
    expect(canvas.placeholderVisible.value).toBe(false)
    checkPosition(60)
  } finally {
    canvas.dispose()
  }
})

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
