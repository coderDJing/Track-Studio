import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  computeAutoScrollVelocity,
  createLockedDragAutoScroll,
  resolveAdaptiveEdgeZonePx,
  resolveStickyHeaderHeight
} from './dragAutoScroll'

describe('dragAutoScroll', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('computes adaptive edge zone while preserving calm center space', () => {
    expect(resolveAdaptiveEdgeZonePx(600, 116, 54)).toBe(116)
    expect(resolveAdaptiveEdgeZonePx(300, 116, 54)).toBeCloseTo(72, 1)
    expect(resolveAdaptiveEdgeZonePx(120, 116, 54)).toBeCloseTo(42, 1)
    expect(resolveAdaptiveEdgeZonePx(0)).toBe(0)
  })

  it('excludes sticky SongListHeader height from top scroll boundary', () => {
    const header = {
      getBoundingClientRect: () => ({ top: 100, bottom: 130, height: 30 })
    }
    const host = {
      getBoundingClientRect: () => ({ top: 100, bottom: 700, height: 600 }),
      querySelector: (sel: string) => (sel === '.songListHeader' ? header : null)
    } as unknown as HTMLElement

    expect(resolveStickyHeaderHeight(host)).toBe(30)
  })

  it('ramps velocity progressively by spatial depth and hold duration, and decelerates on pullback', () => {
    const common = {
      effectiveTop: 130,
      effectiveBottom: 700,
      edgeZonePx: 116,
      allowOvershoot: true
    }

    // 中间安全区不滚动
    expect(
      computeAutoScrollVelocity({ ...common, pointerY: 400, holdDurationMs: 2000 }).velocityPxPerSec
    ).toBe(0)

    // 刚进入顶部 116px 触发带外沿：低速微调
    const gentle = computeAutoScrollVelocity({
      ...common,
      pointerY: 130 + 100,
      holdDurationMs: 0
    })
    expect(gentle.direction).toBe(-1)
    expect(Math.abs(gentle.velocityPxPerSec)).toBeLessThan(200)

    // 贴近吸顶表头下沿（y = 132）：高速上滚
    const nearEdge = computeAutoScrollVelocity({
      ...common,
      pointerY: 132,
      holdDurationMs: 0
    })
    expect(Math.abs(nearEdge.velocityPxPerSec)).toBeGreaterThan(1500)

    // 拉到吸顶表头之上并持续按住 1.2s：进入巡航高倍速（> 4200 px/s，100 行 < 1 秒滚完）
    const turboOnHeader = computeAutoScrollVelocity({
      ...common,
      pointerY: 112,
      holdDurationMs: 1200
    })
    expect(turboOnHeader.direction).toBe(-1)
    expect(Math.abs(turboOnHeader.velocityPxPerSec)).toBeGreaterThan(4200)

    // 往列表内回撤到浅区（penetration < 0.45）时立即解除巡航倍速，便于精准停在目标行
    const pullback = computeAutoScrollVelocity({
      ...common,
      pointerY: 130 + 85,
      holdDurationMs: 1200
    })
    expect(Math.abs(pullback.velocityPxPerSec)).toBeLessThan(400)
  })

  it('continuously scrolls stationary pointer on rAF frames including when hovering sticky header', () => {
    let rafCallback = null as ((now: number) => void) | null
    vi.stubGlobal('requestAnimationFrame', (cb: (now: number) => void) => {
      rafCallback = cb
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())

    const onScroll = vi.fn()
    const header = {
      getBoundingClientRect: () => ({ top: 100, bottom: 130, height: 30 })
    }
    const host = {
      scrollTop: 3000,
      scrollHeight: 6000,
      clientHeight: 600,
      getBoundingClientRect: () => ({
        left: 200,
        right: 1000,
        top: 100,
        bottom: 700,
        width: 800,
        height: 600
      }),
      querySelector: (sel: string) => (sel === '.songListHeader' ? header : null)
    } as unknown as HTMLElement

    const scroller = createLockedDragAutoScroll({
      resolveHost: () => host,
      onScroll
    })

    // 指针停在吸顶表头区域（y = 115，静止不动）
    scroller.start({ x: 500, y: 115 })
    for (let frame = 1; frame <= 60; frame += 1) {
      rafCallback?.(frame * 16.67)
    }

    // 1 秒（60 帧）静止按住即可向上滚动超过 3000px（> 100 首曲目）到达顶部 0
    expect(host.scrollTop).toBe(0)
    expect(onScroll).toHaveBeenCalled()

    scroller.stop()
  })
})
