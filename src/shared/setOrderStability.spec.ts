// Run: pnpm exec vitest run src/shared/setOrderStability.spec.ts
import { describe, expect, it } from 'vitest'
import { buildSetAutoOrder, SET_AUTO_ORDER_MODES } from './setAutoOrder'
import { searchUnitOrder, type UnitOrderCosts } from './setOrderBlocks'

const sequence = (n: number) => Array.from({ length: n }, (_, index) => index)

describe('automatic ordering with locked tracks', () => {
  it.each(SET_AUTO_ORDER_MODES)(
    'leaves an applied %s order unchanged on the second run',
    (mode) => {
      const songs = [123, 142, 121, 124, 133, 132, 123, 138, 133, 142, 113, 116, 123, 140, 135].map(
        (bpm, index) => {
          const setItemId = String.fromCharCode(65 + index)
          return {
            setItemId,
            title: setItemId,
            artist: undefined,
            genre: undefined,
            key: '8A',
            bpm
          }
        }
      )
      const blocks = [{ id: 'lock', itemIds: ['B', 'C'] }]
      const order = buildSetAutoOrder(songs, mode, blocks, { keepFirst: true })
      const byId = new Map(songs.map((song) => [song.setItemId, song]))
      expect(order[0]).toBe('A')
      expect(order.indexOf('C')).toBe(order.indexOf('B') + 1)
      expect(order).not.toEqual([...byId.keys()])
      expect(
        buildSetAutoOrder(
          order.map((id) => byId.get(id)!),
          mode,
          blocks,
          { keepFirst: true }
        )
      ).toEqual(order)
    }
  )

  it('can relocate a unit all the way to the last slot during local search', () => {
    const costs: UnitOrderCosts = {
      fits: () => true,
      edge: () => 0,
      movement: (unit, start) => Number(unit !== start),
      position: (unit, start) => {
        if (unit === 0) return 0
        if (unit === 1) return start === 1 || start === 13 ? 0 : 100
        if (start === unit - 1) return 0
        return start === unit ? 1 : 100
      }
    }
    const units = sequence(14)
    expect(
      searchUnitOrder(
        units.map(() => 1),
        costs,
        [],
        true
      )
    ).toEqual([0, ...units.slice(2), 1])
  })

  it('passes the destination slot to exact search and scoring across unequal block widths', () => {
    const costs: UnitOrderCosts = {
      fits: () => true,
      position: () => 0,
      movement: () => 0,
      edge: (from, to, start) => {
        if (from === 0 && to === 2 && start === 2) return 0
        if (from === 2 && to === 1 && start === 5) return 0
        return 1
      }
    }
    expect(searchUnitOrder([2, 1, 3], costs, [], true)).toEqual([0, 2, 1])
  })

  it('prioritizes a cheaper transition even if every free track must move', () => {
    const costs: UnitOrderCosts = {
      fits: () => true,
      position: () => 0,
      movement: (unit, start) => Number(unit !== start),
      edge: (from) => (from === 0 ? 1 : 0)
    }
    expect(searchUnitOrder([1, 1], costs, [], false)).toEqual([1, 0])
    expect(searchUnitOrder([1, 1], { ...costs, edge: () => 0 }, [], false)).toEqual([0, 1])
  })

  it.each([true, false])('settles against full rescoring with gaps and pinFirst=%s', (pinFirst) => {
    const widths = [1, 2, 1, 3, 1, 2, 1, 1, 3, 1, 2, 1, 1, 2, 1]
    const original = sequence(widths.length)
    const starts = original.map((unit) => widths.slice(0, unit).reduce((a, b) => a + b, 0))
    const fixedBefore = [starts[4], starts[10]]
    const costs: UnitOrderCosts = {
      fits: (start, width) => !fixedBefore.some((gap) => start < gap && start + width > gap),
      edge: (a, b, start) => (fixedBefore.includes(start) ? 0 : (a * 37 + b * 19 + start * 9) % 23),
      position: (unit, start) => (unit * 13 + start * 31) % 17,
      movement: (unit, start) => (starts[unit] === start ? 0 : widths[unit])
    }
    const score = (order: number[]) => {
      let start = 0
      let total = 0
      for (const [index, unit] of order.entries()) {
        if (!costs.fits(start, widths[unit])) return Infinity
        if (index) total += costs.edge(order[index - 1], unit, start)
        total += costs.position(unit, start)
        start += widths[unit]
      }
      return total
    }
    const order = searchUnitOrder(widths, costs, [original], pinFirst)
    expect([...order].sort((a, b) => a - b)).toEqual(original)
    if (pinFirst) expect(order[0]).toBe(0)
    expect(score(order)).toBeLessThan(score(original))
    const first = pinFirst ? 1 : 0
    for (let from = first; from < order.length; from++) {
      for (let to = first; to < order.length; to++) {
        const candidate = order.slice()
        candidate.splice(from, 1)
        candidate.splice(to, 0, order[from])
        expect(score(candidate)).toBeGreaterThanOrEqual(score(order))
      }
    }
  })
})
