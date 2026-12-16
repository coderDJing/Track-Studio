import { describe, expect, it } from 'vitest'
import { SET_AUTO_ORDER_MODES } from '@shared/setAutoOrder'
import {
  buildReorderedSetPreviewIds,
  rangeSetPreviewIdsBetween,
  stepSetAutoOrderMode,
  stepSetPreviewOrder,
  stepSetPreviewSelection
} from './setAutoOrderInteraction'

describe('setAutoOrderInteraction', () => {
  const ordered = ['t1', 't2', 't3', 't4', 't5']
  const blocks = new Map<string, string>([
    ['t2', 'b1'],
    ['t3', 'b1']
  ])

  it('computes inclusive range between two preview ids regardless of direction', () => {
    expect(rangeSetPreviewIdsBetween(ordered, 't4', 't2')).toEqual(['t2', 't3', 't4'])
    expect(rangeSetPreviewIdsBetween(ordered, 't1', 'missing')).toEqual([])
  })

  it('expands locked block members when reordering to target index', () => {
    const moved = buildReorderedSetPreviewIds(ordered, blocks, ['t2'], 5)
    expect(moved?.next).toEqual(['t1', 't4', 't5', 't2', 't3'])
    expect(buildReorderedSetPreviewIds(ordered, blocks, ['t2'], 1)).toBeNull()
  })

  it('steps single tracks and locked blocks cleanly over adjacent locked blocks', () => {
    // Single track t4 moving up leaps cleanly over locked block [t2, t3]
    const leapUp = stepSetPreviewOrder(ordered, blocks, ['t4'], -1)
    expect(leapUp?.next).toEqual(['t1', 't4', 't2', 't3', 't5'])

    // Single track t1 moving down leaps cleanly past locked block [t2, t3]
    const leapDown = stepSetPreviewOrder(ordered, blocks, ['t1'], 1)
    expect(leapDown?.next).toEqual(['t2', 't3', 't1', 't4', 't5'])

    // Locked block member t3 moving up moves the entire block [t2, t3] before t1
    const moveBlockUp = stepSetPreviewOrder(ordered, blocks, ['t3'], -1)
    expect(moveBlockUp?.next).toEqual(['t2', 't3', 't1', 't4', 't5'])

    // Non-contiguous multi-selection refuses ambiguous step
    expect(stepSetPreviewOrder(ordered, blocks, ['t1', 't5'], 1)).toBeNull()
  })

  it('clamps energy mode stepping within SET_AUTO_ORDER_MODES bounds', () => {
    const first = SET_AUTO_ORDER_MODES[0]!
    const second = SET_AUTO_ORDER_MODES[1]!
    const last = SET_AUTO_ORDER_MODES[SET_AUTO_ORDER_MODES.length - 1]!
    expect(stepSetAutoOrderMode(first, -1)).toBe(first)
    expect(stepSetAutoOrderMode(first, 1)).toBe(second)
    expect(stepSetAutoOrderMode(last, 1)).toBe(last)
  })

  it('steps single and shift-extended row selections across preview order', () => {
    const first = stepSetPreviewSelection(ordered, [], -1, 'ArrowDown', false)
    expect(first).toEqual({ selectedIds: ['t1'], anchorIndex: 0, focusIndex: 0 })
    const extended = stepSetPreviewSelection(ordered, ['t2'], 1, 'End', true)
    expect(extended).toEqual({
      selectedIds: ['t2', 't3', 't4', 't5'],
      anchorIndex: 1,
      focusIndex: 4
    })
  })
})
