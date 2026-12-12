import { defaultMixtapeOrderOptions } from '@shared/mixtapeHarmonicOrder'
import { describe, it, expect } from 'vitest'
import { expandMixtapeGroupDrop, moveMixtapeGroup } from '@shared/mixtapeHarmonicOrder'
import { harmonicTimelinePlan } from './harmonicTimelinePlan'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import { reverseArrangementChange } from './arrangementMove'
import type { TimelineTrackLayout } from './types'

const layout = (keys: string[]) =>
  keys.map((key, i) => ({
    track: {
      id: String(i),
      title: 'Track ' + i,
      key,
      originalBpm: 120,
      mixOrder: i + 1,
      positionLockIds: i === 1 || i === 2 ? ['t'] : []
    },
    laneIndex: i % 2,
    startSec: i * 12
  })) as TimelineTrackLayout[]
const grid = createMixtapeMasterGrid({ points: [], fallbackBpm: 120 })
describe('harmonic timeline ordering', () => {
  it('offers unique alternatives without splitting groups or moving pinned endpoints', () => {
    const input = layout(['8A', '9A', '10A', '2A', '11A', '6A', '4A'])
    const options = { ...defaultMixtapeOrderOptions, keepLast: true, allowPitch: true }
    const run = (offer: boolean) =>
      harmonicTimelinePlan(input, 2, 'steady', grid, () => 16, null, options, offer)
    const plan = run(true)
    expect(plan.rows).toEqual(run(false).rows)
    expect(plan.alternatives.length).toBeGreaterThan(1)
    const ids = [plan, ...plan.alternatives].map((p) => p.rows.map((r) => r.id).join(''))
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^0.*12.*6$/)
    expect(run(false).alternatives).toHaveLength(0)
  })
  it('moves linked library rows together and snaps drops around other locked transitions', () => {
    const rows = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({
      id,
      group: ['ab', 'ab', 'cd', 'cd', 'e'][i]
    }))
    const drop = (ids: string, dragged: string) =>
      expandMixtapeGroupDrop(rows, [...ids], [...dragged])?.join('')
    expect(drop('acbde', 'b')).toBe('cdabe')
    expect(drop('aebcd', 'e')).toBe('eabcd')
    expect(drop('bacde', 'b')).toBe('abcde')
    expect(drop('acdbe', 'be')).toBe('cdabe')
    expect(drop('aacde', 'b')).toBeUndefined()
  })

  it('shows meaningful speed changes only for a fixed project and a constant source tempo', () => {
    const input = layout(['8A', '9A', '10A', '11A', '12A'])
    input[1].track.originalBpm = 140
    input[2].track.originalBpm = 126.5
    input[3].track.originalBpm = undefined
    input[4].track.beatGridMap = {
      version: 2,
      source: 'manual',
      signature: 'variable',
      clips: [120, 124].map((bpm, i) => ({
        startSec: i * 8,
        anchorSec: i * 8,
        bpm,
        downbeatBeatOffset: 0
      }))
    }
    const rowsAt = (bpms: number[]) =>
      harmonicTimelinePlan(
        input,
        4,
        'manual',
        createMixtapeMasterGrid({
          points: bpms.map((bpm, i) => ({ sec: i * 12, bpm })),
          fallbackBpm: 126
        }),
        () => 16
      ).rows.map((row) => row.speedPercent)
    expect(rowsAt([126, 126])).toEqual([5, -10, undefined, undefined, undefined])
    for (const clock of [[], [126], [126, 125, 126]])
      expect(rowsAt(clock)).toEqual(Array(5).fill(undefined))
  })
  it('keeps the opener and translates a locked mix with both of its original offsets, across lanes', () => {
    const p = harmonicTimelinePlan(
      layout(['8A', '2A', '2B', '8A', '1A']),
      2,
      'steady',
      grid,
      () => 16
    )
    expect(p.changed).toBe(true)
    expect(p.rows.slice(0, 2).map((s) => s.id)).toEqual(['0', '3'])
    const i = p.rows.findIndex((s) => s.id === '1')
    expect(p.rows[i + 1].id).toBe('2')
    expect(p.rows[i + 1].at - p.rows[i].at).toBe(12)
    expect(p.rows.map((s) => s.at)).toEqual([0, 12, 24, 36, 48])
    expect(p.unsafeTempo).toBe(false)
    expect(reverseArrangementChange(reverseArrangementChange(p.change))).toEqual(p.change)
  })
  it('preserves the current timeline if its musical order is already optimal', () => {
    const input = layout(['8A', '8A', '8A', '8A'])
    input[1].startSec = 9.2
    const p = harmonicTimelinePlan(input, 4, 'steady', grid, () => 16)
    expect(p.changed).toBe(false)
    expect(p.change.positions).toEqual([])
  })
  it('detects a tempo bump inside a moved lock even if its endpoints have the same BPM', () => {
    const points = [0, 14, 17, 20, 160].map((sec, i) => ({ sec, bpm: i === 2 ? 140 : 120 }))
    const plan = harmonicTimelinePlan(
      layout(['8A', '2A', '2B', '8A', '1A']),
      2,
      'steady',
      createMixtapeMasterGrid({ points, fallbackBpm: 120 }),
      () => 16
    )
    expect(plan.unsafeTempo).toBe(true)
  })
  it('keeps enclosed tracks inside crossing locks and ignores an orphan lock', () => {
    const input = layout(['9A', '1B', '8B', '7B', '4B', '9A', '4B'])
    input.forEach(
      (s, i) =>
        (s.track.positionLockIds =
          i === 1 || i === 3 ? ['x'] : i === 2 || i === 4 ? ['y'] : ['orphan' + i])
    )
    const p = harmonicTimelinePlan(input, 4, 'steady', grid, () => 16)
    expect(p.rows.filter((r) => r.locked).map((r) => r.id)).toEqual(['1', '2', '3', '4'])
    expect(p.rows.map((r) => r.id).join('')).toContain('1234')
  })

  it('scores energy directions independently while holding the opener', () => {
    const input = layout(['8A', '8A', '8A', '8A', '8A'])
    input.forEach((s, i) => {
      s.track.positionLockIds = []
      s.track.energyAlgorithmVersion = 5
      s.track.energyScore = [50, 90, 10, 75, 25][i]
    })
    const rising = harmonicTimelinePlan(input, 2, 'raise', grid, () => 16)
    const falling = harmonicTimelinePlan(input, 2, 'lower', grid, () => 16)
    expect(rising.rows[0].id).toBe('0')
    expect(falling.rows[0].id).toBe('0')
    expect(rising.rows.at(-1)?.id).toBe('1')
    expect(falling.rows.at(-1)?.id).toBe('2')
  })
  it('moves a third song already audible inside the locked join with the group', () => {
    const input = layout(['8A', '2A', '2B', '1B', '8A', '8A'])
    input[3].startSec = 26
    input[3].laneIndex = 2
    const p = harmonicTimelinePlan(input, 4, 'steady', grid, () => 16)
    expect(p.rows.filter((r) => r.locked).map((r) => r.id)).toEqual(['1', '2', '3'])
    const joined = p.rows.filter((r) => r.locked)
    expect(joined[2].at - joined[0].at).toBe(14)
  })
})

describe('manual timeline ordering', () => {
  const input = () => layout(['8A', '2A', '2B', '4A', '4B', '1A'])
  it.each([2, 4])(
    'drops on the outside of the target group and carries the whole source group across %i lanes',
    (lanes) => {
      const items = input()
      items[3].track.positionLockIds = ['other']
      items[4].track.positionLockIds = ['other']
      items.forEach((item, i) => (item.laneIndex = i % lanes))
      items.at(-1)!.startSec = 69.1234
      const preview = (ids: string[] | null) =>
        harmonicTimelinePlan(items, lanes, 'manual', grid, () => 16, ids)
      const initial = preview(null)
      const move = (rows: typeof initial.rows, a: number, b: number) =>
        moveMixtapeGroup(rows, rows[a].group, rows[b].group)
      expect(move(initial.rows, 2, 1)).toBeNull()
      // Drag the last member of one group onto the first member of the next.
      const ids = move(initial.rows, 2, 3)
      expect(ids).toEqual(['0', '3', '4', '1', '2', '5'])
      const p = preview(ids)
      expect(p.rows.map((r) => r.id)).toEqual(ids)
      expect(p.rows[2].at - p.rows[1].at).toBe(12)
      expect(p.rows[4].at - p.rows[3].at).toBe(12)
      expect(p.rows.at(-1)?.at).toBe(69.1234)
      expect(p.unsafeTempo).toBe(false)
      expect(p.staleOrder).toBe(false)
      expect(move(p.rows, 3, 2)).toEqual(initial.rows.map((r) => r.id))
      expect(reverseArrangementChange(reverseArrangementChange(p.change))).toEqual(p.change)
      expect(p.change.transition?.automation).toEqual([])
    }
  )
  it('updates each join against its new predecessor using original keys and real energy scores', () => {
    const items = input()
    items[0].track.key = '1B'
    items[0].track.originalKey = 'Am'
    items[1].track.key = '8A'
    items[2].track.key = '8B'
    items[3].track.key = 'unknown'
    items[1].track.energyScore = 0
    items[2].track.energyScore = 75
    const current = harmonicTimelinePlan(items, 2, 'manual', grid, () => 16)
    expect(current.rows.slice(0, 4).map((r) => r.relation)).toEqual([
      null,
      'same',
      'compatible',
      null
    ])
    expect(current.rows.slice(0, 3).map((r) => r.energy)).toEqual([undefined, 0, 75])
    const next = harmonicTimelinePlan(items, 2, 'manual', grid, () => 16, [
      '0',
      '3',
      '4',
      '1',
      '2',
      '5'
    ])
    expect(next.rows.find((r) => r.id === '1')?.relation).toBe('distant')
    expect(next.rows.find((r) => r.id === '2')?.relation).toBe('compatible')
  })
  it('supports swapping two tracks and placing a locked group at the project opening', () => {
    const pair = input().slice(0, 2)
    pair[0].startSec = 3.25
    expect(
      harmonicTimelinePlan(pair, 2, 'manual', grid, () => 16, ['1', '0']).rows[0]
    ).toMatchObject({ id: '1', at: 3.25 })
    const group = harmonicTimelinePlan(input(), 2, 'manual', grid, () => 16, [
      '1',
      '2',
      '0',
      '3',
      '4',
      '5'
    ])
    expect(group.rows.slice(0, 2).map((r) => r.at)).toEqual([0, 12])
  })
  it('rejects stale, duplicate, reversed or split groups and previews conflicting tempo curves', () => {
    for (const ids of [
      ['0', '1'],
      ['0', '1', '2', '3', '4', '0'],
      ['0', '2', '1', '3', '4', '5'],
      ['0', '1', '3', '2', '4', '5']
    ]) {
      const p = harmonicTimelinePlan(input(), 2, 'manual', grid, () => 16, ids)
      expect([p.changed, p.staleOrder]).toEqual([false, true])
    }
    const ramp = createMixtapeMasterGrid({
      fallbackBpm: 120,
      points: [
        { sec: 0, bpm: 120 },
        { sec: 14, bpm: 130 },
        { sec: 30, bpm: 120 }
      ]
    })
    expect(
      harmonicTimelinePlan(input(), 2, 'manual', ramp, () => 16, ['1', '2', '0', '3', '4', '5'])
        .unsafeTempo
    ).toBe(true)
  })
})

describe('optional harmonic transposition', () => {
  const options = { ...defaultMixtapeOrderOptions, keepLast: true, allowPitch: true }
  const songs = (keys: string[]) =>
    layout(keys).map((s) => ({
      ...s,
      track: { ...s.track, positionLockIds: [] as string[] }
    }))
  it('previews a pitch-only edit with the current timing, lane and order, including implicit positions', () => {
    const items = songs(['3A', '8A', '3A'])
    const plan = harmonicTimelinePlan(items, 4, 'steady', grid, () => 16, null, options)
    expect(plan).toMatchObject({
      changed: true,
      orderChanged: false,
      pitchCount: 1,
      change: { positions: [] }
    })
    expect(plan.rows[1]).toMatchObject({
      id: '1',
      key: '3A',
      priorKey: '8A',
      pitchDelta: 1,
      relation: 'same'
    })
    expect(plan.change.order![1]).toMatchObject({
      before: { pitch: 0, lane: null, order: 2 },
      after: { pitch: 1, lane: null, order: 2 }
    })
    expect(plan.change.transition!.layout.every((t) => t.implicitStart)).toBe(true)
    expect(reverseArrangementChange(reverseArrangementChange(plan.change))).toEqual(plan.change)
    expect(harmonicTimelinePlan(items, 4, 'manual', grid, () => 16, null, options).pitchCount).toBe(
      0
    )
    expect(harmonicTimelinePlan(items, 4, 'steady', grid, () => 16).pitchCount).toBe(0)
    expect(
      harmonicTimelinePlan(items, 4, 'steady', grid, () => 16, null, { ...options, keyPriority: 0 })
        .pitchCount
    ).toBe(0)
  })
  it('restores implicit starts when undoing a reorder, including an unmoved opener', () => {
    const items = songs(['3A', '8A', '11B', '3A'])
    items[2].track.startSec = items[2].startSec
    const plan = harmonicTimelinePlan(items, 4, 'manual', grid, () => 16, ['0', '2', '1', '3'])
    const reverse = reverseArrangementChange(plan.change)
    expect(plan.orderChanged).toBe(true)
    expect(
      plan.change.positions
        .filter((p) => p.beforeImplicit)
        .map((p) => p.id)
        .sort()
    ).toEqual(['0', '1', '3'])
    expect(reverse.transition!.layout.some((p) => p.implicitStart)).toBe(false)
    expect(reverse.positions.find((p) => p.id === '0')).toEqual({
      id: '0',
      before: 0,
      after: 0,
      afterImplicit: true
    })
    expect(reverseArrangementChange(reverse)).toEqual(plan.change)
  })
  it('leaves explicit shifts, unknown keys and locked groups alone', () => {
    const items = songs(['3A', '8A', '8A', '6A', 'unknown'])
    items[1].track.positionLockIds = items[2].track.positionLockIds = ['locked']
    items[3].track.pitchSemitones = 2
    const p = harmonicTimelinePlan(items, 4, 'steady', grid, () => 16, null, options)
    expect(p.pitchCount).toBe(0)
    expect(p.rows.find((r) => r.id === '3')?.key).toBe('8A')
  })
})
