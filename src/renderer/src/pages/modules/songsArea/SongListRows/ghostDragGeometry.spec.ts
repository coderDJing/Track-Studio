import { describe, expect, it } from 'vitest'
import {
  hitTestGhostInsertIndex,
  isGhostGapNoop,
  resolveDraggedIndexes,
  resolveGhostGapHeight,
  resolveGhostRowShift
} from './ghostDragGeometry'

const base = {
  rowsTop: 100,
  rowHeight: 30,
  rowCount: 10,
  draggedIndexes: [2]
}

describe('hitTestGhostInsertIndex', () => {
  it('inserts before the row when the pointer is in its upper half', () => {
    expect(hitTestGhostInsertIndex({ ...base, pointerY: 100 + 30 * 4 + 5 })).toEqual({
      hoverIndex: 4,
      insertIndex: 4
    })
  })

  it('inserts after the row when the pointer is in its lower half', () => {
    expect(hitTestGhostInsertIndex({ ...base, pointerY: 100 + 30 * 4 + 25 })).toEqual({
      hoverIndex: 4,
      insertIndex: 5
    })
  })

  it('refuses to open a gap on the dragged row itself', () => {
    expect(hitTestGhostInsertIndex({ ...base, pointerY: 100 + 30 * 2 + 12 })).toEqual({
      hoverIndex: 2,
      insertIndex: null
    })
  })

  it('clamps above the first row and below the last row', () => {
    expect(hitTestGhostInsertIndex({ ...base, pointerY: 20 }).insertIndex).toBe(0)
    expect(hitTestGhostInsertIndex({ ...base, pointerY: 5000 }).insertIndex).toBe(10)
  })

  it('stays usable when the list is scrolled', () => {
    // rowsTop 已经随滚动上移，命中只依赖当前 clientY 与 rowsTop 的差值
    expect(
      hitTestGhostInsertIndex({ ...base, rowsTop: -290, pointerY: -290 + 30 * 6 + 2 })
    ).toEqual({ hoverIndex: 6, insertIndex: 6 })
  })

  it('returns an empty hit without a usable row height or rows', () => {
    expect(hitTestGhostInsertIndex({ ...base, rowHeight: 0, pointerY: 120 })).toEqual({
      hoverIndex: null,
      insertIndex: null
    })
    expect(hitTestGhostInsertIndex({ ...base, rowCount: 0, pointerY: 120 })).toEqual({
      hoverIndex: null,
      insertIndex: null
    })
  })
})

describe('isGhostGapNoop', () => {
  it('treats dropping a contiguous block back into place as a no-op', () => {
    expect(isGhostGapNoop([2, 3], 2)).toBe(true)
    expect(isGhostGapNoop([2, 3], 4)).toBe(true)
  })

  it('opens a gap once the block really moves', () => {
    expect(isGhostGapNoop([2, 3], 1)).toBe(false)
    expect(isGhostGapNoop([2, 3], 5)).toBe(false)
  })

  it('always moves a scattered selection', () => {
    expect(isGhostGapNoop([2, 5], 3)).toBe(false)
  })

  it('never moves a full-list drag', () => {
    expect(isGhostGapNoop([0, 1, 2], 2)).toBe(true)
  })

  it('treats an empty drag as a no-op', () => {
    expect(isGhostGapNoop([], 3)).toBe(true)
  })
})

describe('resolveGhostGapHeight', () => {
  it('reserves one row per dragged track', () => {
    expect(resolveGhostGapHeight(3, 30)).toBe(90)
  })

  it('reserves nothing without rows or row height', () => {
    expect(resolveGhostGapHeight(0, 30)).toBe(0)
    expect(resolveGhostGapHeight(3, 0)).toBe(0)
  })
})

describe('resolveGhostRowShift', () => {
  it('pushes rows at and after the insert point down', () => {
    expect(resolveGhostRowShift({ index: 4, insertIndex: 4, gapHeight: 60 })).toBe(60)
    expect(resolveGhostRowShift({ index: 9, insertIndex: 4, gapHeight: 60 })).toBe(60)
  })

  it('keeps rows above the insert point in place', () => {
    expect(resolveGhostRowShift({ index: 3, insertIndex: 4, gapHeight: 60 })).toBe(0)
  })

  it('keeps every row in place when there is no gap', () => {
    expect(resolveGhostRowShift({ index: 6, insertIndex: null, gapHeight: 60 })).toBe(0)
    expect(resolveGhostRowShift({ index: 6, insertIndex: 4, gapHeight: 0 })).toBe(0)
  })
})

describe('resolveDraggedIndexes', () => {
  it('maps dragged ids to ascending row indexes', () => {
    expect(resolveDraggedIndexes(['a', 'b', 'c', 'd'], ['c', 'a'])).toEqual([0, 2])
  })

  it('ignores ids that are not in the list', () => {
    expect(resolveDraggedIndexes(['a', 'b'], ['zz'])).toEqual([])
  })
})
