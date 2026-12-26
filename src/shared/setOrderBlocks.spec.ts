// Run: pnpm exec vitest run src/shared/setOrderBlocks.spec.ts
import { describe, expect, it } from 'vitest'
import {
  applySetOrderBlockEdit,
  expandBlockMemberIds,
  normalizeSetOrderBlocks,
  setOrderBlockActionForOrderedIds,
  setOrderBlockMenuAction,
  snapBlockInsertIndex
} from './setOrderBlocks'

const ids = ['a', 'b', 'c', 'd', 'e']

describe('set order blocks', () => {
  it('keeps only contiguous, non-overlapping runs of tracks that are still in the set', () => {
    expect(
      normalizeSetOrderBlocks(ids, [
        { id: 'one', itemIds: ['c', 'b'] },
        { id: 'gap', itemIds: ['a', 'c'] },
        { id: 'late', itemIds: ['d', 'gone', 'e'] },
        { id: 'overlap', itemIds: ['b', 'c', 'd'] },
        { itemIds: ['a'] }
      ])
    ).toEqual([
      { id: 'one', itemIds: ['b', 'c'] },
      { id: 'late', itemIds: ['d', 'e'] }
    ])
  })

  it('locks a contiguous run, replaces blocks it overlaps, and unlocks only the picked tracks', () => {
    const locked = applySetOrderBlockEdit(ids, [], 'lock', ['d', 'b', 'c'])
    expect(locked).toEqual([{ id: expect.stringMatching(/\S/), itemIds: ['b', 'c', 'd'] }])
    expect(applySetOrderBlockEdit(ids, locked || [], 'lock', ['a', 'e'])).toBeNull()
    const replaced = applySetOrderBlockEdit(ids, locked || [], 'lock', ['c', 'd', 'e'])
    expect(replaced).toEqual([{ id: expect.stringMatching(/\S/), itemIds: ['c', 'd', 'e'] }])
    // 解除边上的一首，剩下的仍成块。
    expect(applySetOrderBlockEdit(ids, replaced || [], 'unlock', ['c'])).toEqual([
      { id: replaced?.[0].id, itemIds: ['d', 'e'] }
    ])
    // 解除中间的一首会把剩下的隔开，这块只能散掉。
    expect(applySetOrderBlockEdit(ids, replaced || [], 'unlock', ['d'])).toEqual([])
    // 剩下的不足两首也散掉。
    expect(
      applySetOrderBlockEdit(ids, [{ id: 'pair', itemIds: ['b', 'c'] }], 'unlock', ['b'])
    ).toEqual([])
  })

  it('can drag and unlock a new preview block before saving, even after locking its old slot', () => {
    const first = applySetOrderBlockEdit(ids, [], 'lock', ['b', 'c'])!
    expect(setOrderBlockActionForOrderedIds(ids, ['c'], first)).toBe('unlock')
    const moved = ['a', 'd', 'e', 'b', 'c']
    const next = applySetOrderBlockEdit(moved, first, 'lock', ['d', 'e'])!
    expect(next[0]).toEqual(first[0])
    expect(next[1].id).not.toBe(first[0].id)
    const rows = moved.map((id) => ({ id, blockId: next.find((b) => b.itemIds.includes(id))?.id }))
    expect(expandBlockMemberIds(rows, ['b'])).toEqual(['b', 'c'])
    expect(expandBlockMemberIds(rows, ['e'])).toEqual(['e', 'd'])
    expect(snapBlockInsertIndex(rows, ['a'], 2)).toBe(1)
  })

  it('chooses lock or unlock from the current selection', () => {
    const row = (setItemId: string, playlistTrackNumber: number, orderBlockId?: string) => ({
      setItemId,
      playlistTrackNumber,
      orderBlockId
    })
    expect(setOrderBlockMenuAction([row('b', 2, 'one'), row('c', 3, 'one')])).toBe('unlock')
    expect(setOrderBlockMenuAction([row('a', 1), row('b', 2, 'one'), row('c', 3, 'one')])).toBe(
      'lock'
    )
    expect(setOrderBlockMenuAction([row('c', 3, 'one'), row('b', 2, 'one'), row('a', 1)])).toBe(
      'lock'
    )
    expect(setOrderBlockMenuAction([row('b', 2), row('c', 3), row('d', 4)])).toBe('lock')
    expect(setOrderBlockMenuAction([row('b', 2), row('d', 4)])).toBeNull()
    expect(setOrderBlockMenuAction([row('b', 2)])).toBeNull()
  })

  it('locks by the order currently on screen, not the original SET numbers', () => {
    const blocks = [{ id: 'one', itemIds: ['b', 'c'] }]
    expect(setOrderBlockActionForOrderedIds(['a', 'd', 'b', 'c', 'e'], ['b', 'c'], blocks)).toBe(
      'unlock'
    )
    expect(setOrderBlockActionForOrderedIds(['a', 'd', 'b', 'c', 'e'], ['d', 'b'], [])).toBe('lock')
    expect(setOrderBlockActionForOrderedIds(['a', 'd', 'b', 'c', 'e'], ['a', 'b'], [])).toBeNull()
    expect(setOrderBlockActionForOrderedIds(['a', 'd', 'b', 'c', 'e'], ['d'], [])).toBeNull()
  })

  it('drags a whole block and will not drop another track inside a different block', () => {
    const songs = [
      { id: 'a' },
      { id: 'b', blockId: 'one' },
      { id: 'c', blockId: 'one' },
      { id: 'd', blockId: 'one' },
      { id: 'e', blockId: 'two' },
      { id: 'f', blockId: 'two' }
    ]
    expect(expandBlockMemberIds(songs, ['c', 'e'])).toEqual(['c', 'e', 'b', 'd', 'f'])
    expect(snapBlockInsertIndex(songs, ['a'], 2)).toBe(1)
    expect(snapBlockInsertIndex(songs, ['a'], 3)).toBe(4)
    expect(snapBlockInsertIndex(songs, ['c'], 2)).toBe(2)
    expect(snapBlockInsertIndex(songs, ['a'], 5)).toBe(4)
  })
})
