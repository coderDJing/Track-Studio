import { expect, it } from 'vitest'
import { compareUsbLists } from './usbConflictDiff'
const items = (...ids: number[]) => ids.map((id) => ({ id, title: 'Same title' }))
it('keeps both original orders and aligns unaffected tracks after insertions', () => {
  const diff = compareUsbLists(items(1, 2, 3, 4), items(9, 1, 3, 4))
  expect(diff).toMatchObject({ moved: 0, leftOnly: 1, rightOnly: 1 })
  expect(diff.rows.filter((row) => row.different)).toHaveLength(2)
  expect(diff.rows[1].left?.item.id).toBe(1)
  expect(diff.rows[1].right?.item.id).toBe(1)
})
it('compares occurrences and reports the opposite position on both sides of a move', () => {
  const a = items(1, 2, 1, 3),
    b = items(1, 1, 2, 3)
  const diff = compareUsbLists(a, b)
  expect(diff).toMatchObject({ moved: 1, leftOnly: 0, rightOnly: 0 })
  const moved = diff.rows.find((row) => row.left?.status === 'moved')!.left!
  expect(moved.peer).toBe(3)
  expect(diff.rows.find((row) => row.right?.status === 'moved')?.right?.peer).toBe(2)
  expect(diff.rows.some((row) => row.right?.repeated && row.right.occurrence === 2)).toBe(true)
  expect(diff.rows.flatMap((row) => (row.left ? [row.left.item] : []))).toEqual(a)
  expect(diff.rows.flatMap((row) => (row.right ? [row.right.item] : []))).toEqual(b)
})
it('compares slot and metadata changes and empty or long playlists', () => {
  const list = Array.from({ length: 50000 }, (_, i) => ({ id: i, title: 'Test' }))
  expect(compareUsbLists(list, []).leftOnly).toBe(50000)
  expect(compareUsbLists([{ ...list[0], slot: 1 }], [{ ...list[0], slot: 2 }]).changed).toBe(1)
  expect(compareUsbLists([], []).rows).toEqual([])
})

it('does not invent a move when the first of two occurrences disappeared', () => {
  const diff = compareUsbLists(items(1, 2, 1), items(2, 1))
  expect(diff.moved).toBe(0)
  expect(diff.rows[0].left).toMatchObject({ status: 'only', occurrence: 1 })
  expect(diff.rows[2].left).toMatchObject({ status: 'same', occurrence: 2, peer: 2 })
})
