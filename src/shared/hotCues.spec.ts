import { describe, expect, it } from 'vitest'
import {
  areSongHotCuesEqual,
  formatSongHotCueTime,
  normalizeSongHotCues,
  resolveSongHotCueDisplayColor,
  upsertSongHotCue,
  upsertSongHotCueDefinition
} from './hotCues'

const loop = {
  slot: 1,
  sec: 30.029,
  isLoop: true,
  loopEndSec: 33.34,
  loopNumerator: 8,
  loopDenominator: 1
}

describe('hot cue loop beat metadata', () => {
  it('renders index-only Hot Loops without assigning colors to default or foreign slots', () => {
    expect(resolveSongHotCueDisplayColor({ ...loop, colorIndex: 7 })).toBe('#50aee8')
    expect(resolveSongHotCueDisplayColor({ ...loop, colorIndex: 0 })).toBe('#f2994a')
    expect(resolveSongHotCueDisplayColor({ ...loop, colorIndex: 7, source: 'engine' })).toBe(
      '#f2994a'
    )
  })

  it('displays custom loop colors while preserving the default orange on uncolored loops', () => {
    expect(resolveSongHotCueDisplayColor(loop)).toBe('#f2994a')
    const native = { ...loop, source: 'rekordbox', color: '#30d26e' }
    expect(resolveSongHotCueDisplayColor(native)).toBe('#f2994a')
    expect(resolveSongHotCueDisplayColor({ ...native, colorIndex: 19 })).toBe('#30d26e')
    expect(resolveSongHotCueDisplayColor({ ...native, color: '#123456' })).toBe('#123456')
    expect(resolveSongHotCueDisplayColor({ ...loop, color: '#00ff00' })).toBe('#00ff00')
  })
  it('preserves native beats and detects beat-only changes during list comparison', () => {
    expect(normalizeSongHotCues([loop])[0]).toMatchObject(loop)
    expect(areSongHotCuesEqual([loop], [{ ...loop, loopNumerator: 4 }])).toBe(false)
    expect(areSongHotCuesEqual([loop], [loop])).toBe(true)
  })

  it('retains beats for an unrelated edit and clears them when a plain point replaces a loop', () => {
    const position = { slot: loop.slot, sec: loop.sec, isLoop: true, loopEndSec: loop.loopEndSec }
    expect(upsertSongHotCueDefinition([loop], { ...position, comment: 'Edited' })[0]).toMatchObject(
      { loopNumerator: 8, loopDenominator: 1, comment: 'Edited' }
    )
    expect(upsertSongHotCue([loop], 1, 40)[0].loopNumerator).toBeUndefined()
  })

  it('keeps changed endpoints manual unless a new beat size is supplied explicitly', () => {
    const changed = { slot: 1, sec: 31, isLoop: true, loopEndSec: 34 }
    expect(upsertSongHotCueDefinition([loop], changed)[0].loopNumerator).toBeUndefined()
    expect(
      upsertSongHotCueDefinition([loop], { ...changed, loopNumerator: 4, loopDenominator: 1 })[0]
    ).toMatchObject({ loopNumerator: 4, loopDenominator: 1 })
  })
})

it('rejects absent cue positions and slots while retaining an explicit zero', () => {
  expect(
    normalizeSongHotCues([
      { slot: 0, sec: 12 },
      { slot: null, sec: 90 },
      { slot: ' ', sec: 80 },
      { slot: 0, sec: null },
      { slot: 0, sec: '' },
      { slot: '1', sec: '0' }
    ]).map(({ slot, sec }) => [slot, sec])
  ).toEqual([
    [0, 12],
    [1, 0]
  ])
})

it('distinguishes a missing time from zero and keeps millisecond precision at the track end', () => {
  expect(formatSongHotCueTime(null)).toBe('--:--.---')
  expect(formatSongHotCueTime(0)).toBe('0:00.000')
  const [cue] = normalizeSongHotCues([{ slot: 0, sec: 4000, colorIndex: null }], 3723.456)
  expect(cue.colorIndex).toBeUndefined()
  expect(formatSongHotCueTime(cue.sec)).toBe('1:02:03.456')
})
