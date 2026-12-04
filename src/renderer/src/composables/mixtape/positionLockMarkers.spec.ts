import { afterEach, describe, expect, it, vi } from 'vitest'
import { listPositionLocks } from '@shared/mixtapePositionLocks'
import { createTimelineTransportTrackDragModule } from './timelineTransportTrackDrag'
import { positionLockMarkers } from './positionLockMarkers'
import type { MixtapeTrack } from './types'

function track(
  id: string,
  startSec: number,
  laneIndex: number,
  positionLockIds: string[]
): MixtapeTrack {
  return {
    id,
    title: id,
    artist: '',
    duration: '00:12',
    filePath: '',
    originPath: '',
    mixOrder: 1,
    startSec,
    laneIndex,
    positionLockIds
  }
}
function layout(track: MixtapeTrack) {
  return {
    track,
    startSec: track.startSec!,
    startX: track.startSec! * 10,
    width: 120,
    laneIndex: track.laneIndex!
  }
}
afterEach(() => vi.unstubAllGlobals())
describe('position locks', () => {
  it('offers an overlap to lock and preserves an unlock control if the clips move apart', () => {
    const a = track('a', 0, 0, []),
      b = track('b', 8, 1, [])
    expect(positionLockMarkers([layout(a), layout(b)])).toMatchObject([
      { left: 100, locked: false }
    ])
    a.positionLockIds = ['ab']
    b.positionLockIds = ['ab']
    b.startSec = 20
    expect(positionLockMarkers([layout(a), layout(b)])).toMatchObject([{ locked: true }])
    expect(listPositionLocks([a])).toEqual([])
  })
  it('keeps the buttons for simultaneous overlaps independently reachable', () => {
    const markers = positionLockMarkers(
      [0, 1, 2, 3].map((lane) => layout(track(String(lane), 0, lane, [])))
    )
    expect(markers).toHaveLength(6)
    expect(new Set(markers.map((m) => [m.left, m.lane, m.stack].join('/'))).size).toBe(6)
  })
  it.each(['a', 'b'])(
    'drags from %s, keeps C fixed and restores C when Shift is released',
    (id) => {
      const tracks = {
        value: [track('a', 0, 0, ['ab']), track('b', 8, 1, ['ab']), track('c', 40, 0, [])]
      }
      const events = new EventTarget()
      vi.stubGlobal('window', events)
      vi.stubGlobal('HTMLElement', class {})
      const save = vi.fn(async () => {})
      const drag = createTimelineTransportTrackDragModule({
        tracks,
        normalizedRenderZoom: { value: 10 },
        resolveRenderPxPerSec: () => 10,
        resolveTrackDurationSeconds: () => 12,
        resolveTrackSourceDurationSeconds: () => 12,
        resolveTrackFirstBeatSeconds: () => 0,
        resolveTimelineSecByX: (x) => x / 10,
        stopTransportForTrackChange: () => {},
        scheduleFullPreRender: () => {},
        scheduleWorkerPreRender: () => {},
        persistTrackStartSec: save,
        normalizeStartSec: (v) => Number(v),
        clampNumber: (v, min, max) => Math.max(min, Math.min(max, v)),
        normalizeBeatOffset: () => 0
      })
      function mouse(type: string, x: number, shiftKey = false) {
        return Object.assign(new Event(type), {
          button: 0,
          clientX: x,
          clientY: 10,
          shiftKey
        }) as MouseEvent
      }
      drag.handleTrackDragStart(
        layout(tracks.value.find((t) => t.id === id)!),
        mouse('mousedown', 100)
      )
      events.dispatchEvent(mouse('mousemove', 140, true))
      expect(tracks.value.map((t) => t.startSec)).toEqual([4, 12, 44])
      events.dispatchEvent(mouse('mousemove', 140))
      expect(tracks.value.map((t) => t.startSec)).toEqual([4, 12, 40])
      events.dispatchEvent(mouse('mouseup', 140))
      expect(save).toHaveBeenCalledWith([
        { itemId: 'a', startSec: 4 },
        { itemId: 'b', startSec: 12 }
      ])
      drag.cleanupTrackDrag()
    }
  )
})
