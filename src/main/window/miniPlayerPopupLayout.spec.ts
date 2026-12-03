import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  screen: {
    getDisplayNearestPoint: () => ({
      workArea: { x: -320, y: 24, width: 320, height: 260 }
    })
  }
}))

import { resolveAnchoredPopupBounds } from './miniPlayerPopupLayout'

describe('mini player menu positioning', () => {
  const anchor = { x: -38, y: 225, width: 26, height: 26 }

  it('keeps oversized menus inside the work area of the anchored display', () => {
    expect(
      resolveAnchoredPopupBounds(anchor, { width: 400, height: 372 }, 2, { fitToWorkArea: true })
    ).toEqual({ x: -320, y: 24, width: 320, height: 260 })
  })

  it('keeps the natural size and opens above the anchor if there is room', () => {
    expect(
      resolveAnchoredPopupBounds(anchor, { width: 280, height: 120 }, 2, { fitToWorkArea: true })
    ).toEqual({ x: -280, y: 103, width: 280, height: 120 })
  })
})
