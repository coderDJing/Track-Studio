import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import {
  areSongMemoryCuesEqual,
  formatSongMemoryCueTime,
  normalizeSongMemoryCues,
  resolveSongMemoryCueDisplayColor,
  setSongActiveLoop,
  upsertSongMemoryCueDefinition
} from './memoryCues'

describe('memory cue active loop state', () => {
  it('uses a device palette index when there is no RGB without changing Engine colors', () => {
    const point = { sec: 4, colorIndex: 5 }
    expect(resolveSongMemoryCueDisplayColor(point)).toBe('#41d36f')
    expect(resolveSongMemoryCueDisplayColor({ ...point, color: '#008833' })).toBe('#008833')
    expect(resolveSongMemoryCueDisplayColor({ ...point, colorIndex: 0 })).toBe('#df4d4d')
    expect(resolveSongMemoryCueDisplayColor({ ...point, engineCue: { kind: 'main' } })).toBe(
      '#df4d4d'
    )
  })

  it('switches one exact range without modifying other metadata or adding a stale loop', () => {
    const point = { sec: 1 }
    const old = { sec: 1, isLoop: true, loopEndSec: 2, activeLoop: true, comment: '  A  ' }
    const next = { sec: 1, isLoop: true, loopEndSec: 3, loopNumerator: 4, loopDenominator: 1 }
    const cues = setSongActiveLoop([point, old, next], 1, 3, true)
    expect(cues).toEqual([point, { ...old, activeLoop: false }, { ...next, activeLoop: true }])
    expect(cues[0]).toBe(point)
    expect(old.activeLoop).toBe(true)
    expect(setSongActiveLoop(cues, 1, 3, false).some((cue) => cue.activeLoop)).toBe(false)
    expect(() => setSongActiveLoop(cues, 1, 4, true)).toThrow('Memory Loop')
    expect(() => setSongActiveLoop(cues, 1, 1, true)).toThrow('Active Loop')
  })
  it('preserves loop beat metadata through normalization and detects beat-only changes', () => {
    const cue = { sec: 1, isLoop: true, loopEndSec: 2, loopNumerator: 8, loopDenominator: 1 }
    expect(normalizeSongMemoryCues([cue])[0]).toMatchObject(cue)
    expect(areSongMemoryCuesEqual([cue], [{ ...cue, loopNumerator: 4 }])).toBe(false)
    const changed = upsertSongMemoryCueDefinition([cue], { ...cue, loopNumerator: 4 })
    expect(changed[0].loopNumerator).toBe(4)
    expect(
      upsertSongMemoryCueDefinition([cue], {
        sec: 1,
        isLoop: true,
        loopEndSec: 2,
        activeLoop: true
      })[0]
    ).toMatchObject({ loopNumerator: 8, loopDenominator: 1, activeLoop: true })
    expect(
      normalizeSongMemoryCues([{ sec: 1, loopNumerator: 8, loopDenominator: 1 }])[0].loopNumerator
    ).toBeUndefined()
  })
  it('preserves known active and inactive loop states but leaves unknown state unspecified', () => {
    const cues = normalizeSongMemoryCues([
      { sec: 1, isLoop: true, loopEndSec: 2, activeLoop: true },
      { sec: 3, isLoop: true, loopEndSec: 4, activeLoop: false },
      { sec: 5, isLoop: true, loopEndSec: 6 },
      { sec: 7, activeLoop: true }
    ])
    expect(cues.map((cue) => cue.activeLoop)).toEqual([true, false, undefined, false])
  })

  it('updates explicit active status for an existing loop while retaining its native comment and color', () => {
    const original = [
      { sec: 1, isLoop: true, loopEndSec: 2, activeLoop: false, comment: 'Native', colorIndex: 2 }
    ]
    const updated = upsertSongMemoryCueDefinition(original, {
      sec: 1,
      isLoop: true,
      loopEndSec: 2,
      activeLoop: true
    })
    expect(updated).toHaveLength(1)
    expect(updated[0]).toMatchObject({ activeLoop: true, comment: 'Native', colorIndex: 2 })
    expect(
      upsertSongMemoryCueDefinition(updated, { sec: 1, isLoop: true, loopEndSec: 2 })[0].activeLoop
    ).toBe(true)
  })

  it('distinguishes unknown, inactive and active native states when comparing rows', () => {
    const cue = { sec: 1, isLoop: true, loopEndSec: 2 }
    expect(areSongMemoryCuesEqual([cue], [{ ...cue, activeLoop: false }])).toBe(false)
    expect(
      areSongMemoryCuesEqual([{ ...cue, activeLoop: false }], [{ ...cue, activeLoop: true }])
    ).toBe(false)
    expect(
      areSongMemoryCuesEqual([{ ...cue, activeLoop: true }], [{ ...cue, activeLoop: true }])
    ).toBe(true)
  })
})

it('preserves separate Engine slots at identical sample times and compares their identities', () => {
  const loop = { sec: 2, isLoop: true, loopEndSec: 4, source: 'engine' }
  const a = { ...loop, engineCue: { kind: 'saved-loop', slot: 0 } as const }
  const b = { ...loop, engineCue: { kind: 'saved-loop', slot: 1 } as const }
  const main = { sec: 2, engineCue: { kind: 'main' } as const }
  expect(normalizeSongMemoryCues([main, a, b])).toHaveLength(3)
  expect(areSongMemoryCuesEqual([a], [b])).toBe(false)
  expect(upsertSongMemoryCueDefinition([main, a, b], { ...b, sec: 1 })).toMatchObject([
    { sec: 1, engineCue: b.engineCue },
    { sec: 2, engineCue: main.engineCue },
    { sec: 2, engineCue: a.engineCue }
  ])
})

it('sends reactive Engine cue addresses to the waveform worker as structured-cloneable data', () => {
  const cues = reactive([
    { sec: 15, engineCue: { kind: 'main' } as const },
    { sec: 15, isLoop: true, loopEndSec: 18, engineCue: { kind: 'saved-loop', slot: 0 } as const }
  ])
  const normalized = normalizeSongMemoryCues(cues)
  expect(structuredClone(normalized).map((cue) => cue.engineCue)).toEqual([
    { kind: 'main' },
    { kind: 'saved-loop', slot: 0 }
  ])
  expect(structuredClone(upsertSongMemoryCueDefinition([], cues[1]))).toEqual([normalized[1]])
})

it('drops absent memory cue positions and preserves a real cue at track start', () => {
  expect(normalizeSongMemoryCues([{ sec: null }, { sec: false }, { sec: '  ' }])).toEqual([])
  const [cue] = normalizeSongMemoryCues([{ sec: '0', order: null, colorIndex: 0 }])
  expect(cue).toMatchObject({ sec: 0, colorIndex: 0 })
  expect(cue.order).toBeUndefined()
  expect(formatSongMemoryCueTime('')).toBe('--:--.---')
  expect(formatSongMemoryCueTime(cue.sec)).toBe('0:00.000')
})
