// pnpm exec vitest run studioKeyWindows
import { describe, expect, it } from 'vitest'
import { keyTargets, pairKeys, readKeyChanges, type KeyChange } from '@shared/mixtapeKeyChange'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import { studioFxLayers } from './studioFxLayers'
import { planStudioTransitionFx } from './studioTransitionFxPlan'
import type { MixtapeTrack } from './types'
const swap = { mode: 'swap', pivot: 0.5, glide: 2 } as const
const manual = { mode: 'manual', pivot: 0.75, glide: 0, out: -3, into: 1 } as const
function plan(change: KeyChange, overlap = 8, fx = false, transpose = 0) {
  const a: MixtapeTrack = {
    ...parseSnapshot(
      { id: 'A', filePath: 'a.wav', infoJson: JSON.stringify({ studioKeyChanges: { B: change } }) },
      0,
      ''
    ),
    bpm: 120,
    originalKey: '8A',
    pitchSemitones: transpose,
    ...(fx && { studioTransitionFx: { B: ['pitch'] } })
  }
  const b: MixtapeTrack = {
    ...parseSnapshot({ id: 'B', filePath: 'b.wav' }, 1, ''),
    bpm: 120,
    originalKey: '10A'
  }
  return planStudioTransitionFx(
    [b, a],
    () => 16,
    () => 16,
    (t) => (t.id === 'A' ? 0 : 16 - overlap)
  )
}

describe('transition key automation', () => {
  it('targets the nearest chromatic shift with a relative major/minor and handles unknown keys', () => {
    expect(keyTargets(pairKeys({ key: '12A' }, { key: '1B' }), swap)).toEqual({
      out: -5,
      into: 5,
      after: '1A',
      before: '12B'
    })
    expect(keyTargets(pairKeys({}, { key: '1B' }), swap)).toBeNull()
    expect(keyTargets(pairKeys({}, { key: '1B' }), manual)).toMatchObject({ out: -3, into: 1 })
    expect(readKeyChanges({ B: swap, C: { ...manual, glide: -1 } })).toEqual({ B: swap })
  })
  it('glides both decks over the same two beats and follows a resized overlap', () => {
    for (const overlap of [8, 4]) {
      const p = plan(swap, overlap)
      const mid = 16 - overlap / 2
      for (const id of ['A', 'B']) {
        const curve = p.get(id)?.[0].lanes.pitch
        expect(curve?.map((k) => k.sec)).toEqual([16 - overlap, mid - 0.5, mid + 0.5, 16])
        expect(curve?.map((k) => k.pitch)).toEqual(id === 'A' ? [0, 0, 2, 2] : [-2, -2, 0, 0])
      }
    }
  })
  it('uses the current track transposition and removes redundant swaps', () => {
    expect(plan(swap, 8, false, 1).get('A')?.[0].lanes.pitch?.at(-1)?.pitch).toBe(1)
    expect(plan(swap, 8, false, 2).size).toBe(0)
  })
  it('keeps exact edge cuts single-sided without a click at the opposite end', () => {
    const first = plan({ ...swap, pivot: 0, glide: 0 })
    expect(first.has('B')).toBe(false)
    expect(first.get('A')![0].lanes.pitch?.map((p) => p.pitch)).toEqual([2, 2])
    const last = plan({ ...swap, pivot: 1, glide: 0 })
    expect(last.has('A')).toBe(false)
    expect(last.get('B')![0].lanes.pitch?.map((p) => p.pitch)).toEqual([-2, -2])
  })
  it('layers manual key changes alongside recorded pitch curves without replacing them', () => {
    const p = plan(manual, 8, true)
    const windows = p.get('A')!
    expect(studioFxLayers(windows)).toHaveLength(2)
    const a = windows.find((w) => w.blockId)?.lanes.pitch
    expect(a?.[2]).toMatchObject({ sec: 14, pitch: -3 })
    expect(p.get('B')?.[0].lanes.pitch?.map((k) => k.pitch)).toEqual([1, 1, 0, 0])
  })
})
