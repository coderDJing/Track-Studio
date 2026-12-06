import { expect, it } from 'vitest'
import { collectTransitionReviews, readReviewMemberships } from './mixtapeTransitionReviews'
it('recovers the directed transition from its memberships after item IDs and list order change', () => {
  const members = (slot: number) => readReviewMemberships([{ token: 'review', size: 3, slot }])
  const rows = [
    { id: 'new-c', memberships: members(2) },
    { id: 'new-a', memberships: members(0) },
    { id: 'new-b', memberships: members(1) }
  ]
  expect([...collectTransitionReviews(rows).values()]).toEqual([['new-a', 'new-b', 'new-c']])
  expect(collectTransitionReviews(rows.slice(1)).size).toBe(0)
  expect(collectTransitionReviews([...rows, { id: 'copy', memberships: members(0) }]).size).toBe(0)
})
it('keeps unrelated reviews independent when they share the same track', () => {
  const rows = [
    {
      id: 'a',
      memberships: [
        { token: 'ab', size: 2, slot: 0 },
        { token: 'ba', size: 2, slot: 1 }
      ]
    },
    {
      id: 'b',
      memberships: [
        { token: 'ab', size: 2, slot: 1 },
        { token: 'ba', size: 2, slot: 0 }
      ]
    }
  ]
  expect([...collectTransitionReviews(rows).values()]).toEqual([
    ['a', 'b'],
    ['b', 'a']
  ])
  expect(readReviewMemberships([null, {}, { token: 'broken', slot: 2, size: 2 }])).toEqual([])
})
