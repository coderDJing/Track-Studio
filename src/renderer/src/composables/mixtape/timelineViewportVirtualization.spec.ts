import { describe, expect, it } from 'vitest'
import {
  isTimelineSpanInViewport,
  shouldMountTrackOverlays,
  TIMELINE_OVERLAY_OVERSCAN_PX
} from './timelineViewportVirtualization'

describe('timelineViewportVirtualization', () => {
  it('mounts everything when viewport width is not yet measured', () => {
    expect(isTimelineSpanInViewport(5000, 300, 0, 0)).toBe(true)
    expect(isTimelineSpanInViewport(5000, 300, 0, -10)).toBe(true)
  })

  it('culls off-screen spans outside overscan while keeping visible and near-edge spans', () => {
    const scrollLeft = 2000
    const viewportWidth = 1000
    // Inside viewport
    expect(isTimelineSpanInViewport(2200, 400, scrollLeft, viewportWidth)).toBe(true)
    // Inside left overscan buffer [1520, 2000)
    expect(
      isTimelineSpanInViewport(
        scrollLeft - TIMELINE_OVERLAY_OVERSCAN_PX + 20,
        100,
        scrollLeft,
        viewportWidth
      )
    ).toBe(true)
    // Inside right overscan buffer (3000, 3480]
    expect(
      isTimelineSpanInViewport(
        scrollLeft + viewportWidth + TIMELINE_OVERLAY_OVERSCAN_PX - 20,
        100,
        scrollLeft,
        viewportWidth
      )
    ).toBe(true)
    // Far left of overscan
    expect(isTimelineSpanInViewport(0, 400, scrollLeft, viewportWidth)).toBe(false)
    // Far right of overscan
    expect(isTimelineSpanInViewport(5000, 400, scrollLeft, viewportWidth)).toBe(false)
  })

  it('always keeps active/selected/editing tracks mounted even when off-screen', () => {
    const keepMountedTrackIds = new Set(['track-active'])
    expect(
      shouldMountTrackOverlays({
        trackId: 'track-active',
        startX: 9000,
        width: 300,
        scrollLeft: 0,
        viewportWidth: 1000,
        keepMountedTrackIds
      })
    ).toBe(true)
    expect(
      shouldMountTrackOverlays({
        trackId: 'track-far',
        startX: 9000,
        width: 300,
        scrollLeft: 0,
        viewportWidth: 1000,
        keepMountedTrackIds
      })
    ).toBe(false)
  })
})
