// Run: pnpm exec vitest run src/renderer/src/components/songCart/useSongCartPosition.spec.ts
import { describe, expect, it } from 'vitest'
import {
  applyAnchorOnResize,
  applyMagneticEdgeSnap,
  EDGE_MARGIN,
  getBallBounds,
  SNAP_THRESHOLD,
  TOP_SAFE
} from './useSongCartPosition'

describe('useSongCartPosition magnetic edge snap & resize anchor', () => {
  const bounds = getBallBounds(1280, 760)

  it('keeps free placement untouched when away from all edges', () => {
    const result = applyMagneticEdgeSnap(520, 340, bounds)
    expect(result).toEqual({
      x: 520,
      y: 340,
      anchor: { x: null, y: null }
    })
  })

  it('snaps gently to left/right/top/bottom safe margins within threshold', () => {
    expect(applyMagneticEdgeSnap(EDGE_MARGIN + SNAP_THRESHOLD, 300, bounds)).toEqual({
      x: bounds.minX,
      y: 300,
      anchor: { x: 'left', y: null }
    })

    expect(applyMagneticEdgeSnap(bounds.maxX - SNAP_THRESHOLD, 300, bounds)).toEqual({
      x: bounds.maxX,
      y: 300,
      anchor: { x: 'right', y: null }
    })

    expect(applyMagneticEdgeSnap(bounds.maxX - 5, bounds.maxY - 12, bounds)).toEqual({
      x: bounds.maxX,
      y: bounds.maxY,
      anchor: { x: 'right', y: 'bottom' }
    })

    expect(applyMagneticEdgeSnap(400, TOP_SAFE + 8, bounds)).toEqual({
      x: 400,
      y: bounds.minY,
      anchor: { x: null, y: 'top' }
    })
  })

  it('clamps out-of-bounds coordinates and snaps them to the corresponding safe margin', () => {
    expect(applyMagneticEdgeSnap(-100, 9999, bounds)).toEqual({
      x: bounds.minX,
      y: bounds.maxY,
      anchor: { x: 'left', y: 'bottom' }
    })
  })

  it('does not snap when just outside the threshold', () => {
    const result = applyMagneticEdgeSnap(
      bounds.maxX - SNAP_THRESHOLD - 1,
      bounds.minY + SNAP_THRESHOLD + 1,
      bounds
    )
    expect(result).toEqual({
      x: bounds.maxX - SNAP_THRESHOLD - 1,
      y: bounds.minY + SNAP_THRESHOLD + 1,
      anchor: { x: null, y: null }
    })
  })

  it('follows anchored right/bottom edges on window resize while keeping free positions free', () => {
    const largerBounds = getBallBounds(1600, 900)
    const smallerBounds = getBallBounds(800, 500)

    // 贴右边 + 底边：窗口放大时跟着贴右/底安全边
    expect(
      applyAnchorOnResize(bounds.maxX, bounds.maxY, { x: 'right', y: 'bottom' }, largerBounds)
    ).toEqual({
      x: largerBounds.maxX,
      y: largerBounds.maxY
    })

    // 中间自由位置：窗口放大保持原地，窗口缩小仅防出界
    expect(applyAnchorOnResize(700, 460, { x: null, y: null }, largerBounds)).toEqual({
      x: 700,
      y: 460
    })
    expect(applyAnchorOnResize(790, 480, { x: null, y: null }, smallerBounds)).toEqual({
      x: smallerBounds.maxX,
      y: smallerBounds.maxY
    })
  })
})
