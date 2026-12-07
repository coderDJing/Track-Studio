import { describe, expect, it } from 'vitest'
import {
  clickMetadataFillRow,
  emptyMetadataFillSelection,
  moveMetadataFillSelection,
  selectAllMetadataFillRows,
  toggleMetadataFillActive
} from './metadataFillSelection'

const ids = ['a', 'b', 'c', 'd']

describe('metadata fill confirmation selection', () => {
  it('selects one row, toggles with ctrl, and extends with shift', () => {
    const first = clickMetadataFillRow(ids, emptyMetadataFillSelection(), 'b', {
      shift: false,
      toggle: false
    })
    expect(first.selectedIds).toEqual(['b'])
    const toggled = clickMetadataFillRow(ids, first, 'd', { shift: false, toggle: true })
    expect(toggled.selectedIds).toEqual(['b', 'd'])
    const ranged = clickMetadataFillRow(ids, first, 'd', { shift: true, toggle: false })
    expect(ranged.selectedIds).toEqual(['b', 'c', 'd'])
    expect(ranged.anchorId).toBe('b')
    expect(ranged.activeId).toBe('d')
  })

  it('moves with the keyboard and can select every pending row', () => {
    const moved = moveMetadataFillSelection(ids, emptyMetadataFillSelection(), 1, false)
    expect(moved.selectedIds).toEqual(['a'])
    const extended = moveMetadataFillSelection(ids, moved, 1, true)
    expect(extended.selectedIds).toEqual(['a', 'b'])
    const all = selectAllMetadataFillRows(ids, extended)
    expect(all.selectedIds).toEqual(ids)
    const toggled = toggleMetadataFillActive(ids, { ...all, activeId: 'c' })
    expect(toggled.selectedIds).toEqual(['a', 'b', 'd'])
  })
})
