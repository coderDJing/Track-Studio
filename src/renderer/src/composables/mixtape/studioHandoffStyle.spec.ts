import { expect, it } from 'vitest'
import { sampleMixEnvelopeAtSec } from './gainEnvelope'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import { listTransitionRanges } from './transitionDirectory'
import { lastSwapBeat, quickStyles, strengths, studioHandoffStyle } from './studioHandoffStyle'

it('stops before the last boundary even when the project clock rounds it up', () => {
  expect(lastSwapBeat(48.00009)).toBe(47)
  expect(lastSwapBeat(48.12)).toBe(48)
})
function pair() {
  const items = [0.01234, 16.27368].map((startSec, i) => ({
    startSec,
    laneIndex: i,
    startX: 0,
    width: 1,
    track: parseSnapshot(
      {
        id: String(i),
        filePath: i + '.wav',
        infoJson: JSON.stringify({ durationSec: 24, originalBpm: 127.497, startSec })
      },
      i,
      ''
    )
  }))
  const row = listTransitionRanges(items, () => 24)[0]
  const style = () => studioHandoffStyle(row, () => 24)!
  return { items, style }
}
for (const shape of quickStyles)
  it.each(strengths)(shape + ' at %i%% survives a read from the saved envelopes', (strength) => {
    const { items, style } = pair()
    expect(style().untouched()).toBe(true)
    const changes = style().plan(shape, strength)
    expect(changes?.length).toBeGreaterThan(0)
    for (const c of changes!)
      Object.assign(items.find((i) => i.track.id === c.id)!.track, {
        [c.field]: JSON.parse(JSON.stringify(c.after))
      })
    expect(style().identify()).toEqual({ style: shape, strength })
    expect(style().plan(shape, strength)).toEqual([])
    items[1].track.midEnvelope = [
      { sec: 0, gain: 1 },
      { sec: 2, gain: 0.5 },
      { sec: 4, gain: 1 }
    ]
    expect(style().identify()).toBeNull()
  })

it.each(['highToLow', 'lowToHigh'] as const)(
  '%s sweeps opposite bands in musical time without changing the anchor band',
  (shape) => {
    const { items, style } = pair()
    const model = style()
    const edits = model.plan(shape, 100)!
    const swept = shape === 'highToLow' ? 'high' : 'low'
    const kept = shape === 'highToLow' ? 'low' : 'high'
    expect(edits.some((e) => e.field === kept + 'Envelope')).toBe(false)
    for (const edit of edits)
      Object.assign(items.find((i) => i.track.id === edit.id)!.track, { [edit.field]: edit.after })
    for (const [index, item] of items.entries()) {
      const level = (param: 'volume' | 'mid' | 'high' | 'low', progress: number) => {
        const sec = model.timeAt((index ? 1 - progress : progress) * model.beats) - item.startSec
        return sampleMixEnvelopeAtSec(param, item.track[`${param}Envelope` as const]!, sec)
      }
      expect(level(swept, 0.25)).toBeCloseTo(0.5, 3)
      expect(level('mid', 0.25)).toBeCloseTo(1, 3)
      expect(level(swept, 0.5)).toBeCloseTo(0, 3)
      expect(level('mid', 0.5)).toBeCloseTo(0.5, 3)
      expect(level('mid', 0.75)).toBeCloseTo(0, 3)
      expect(level('volume', 0.5)).toBeCloseTo(Math.SQRT1_2, 3)
      expect(level('volume', 1)).toBeCloseTo(0, 3)
    }
    const reset = style().plan('equalPower', 100)!
    expect(reset.some((e) => e.field === 'volumeEnvelope')).toBe(false)
    expect(reset.length).toBe(4)
  }
)

it.each([0, 1, 2, 4] as const)(
  'recovers a moved bass swap with a %i-beat gap from the saved EQ',
  (gap) => {
    const { items, style } = pair()
    const model = style()
    const timing = { beat: 8, gap }
    for (const edit of model.plan('bassSwap', 50, timing)!)
      Object.assign(items.find((i) => i.track.id === edit.id)!.track, { [edit.field]: edit.after })
    const reopened = style()
    expect(reopened.identify()).toEqual({ style: 'bassSwap', strength: 50 })
    expect(reopened.timing).toEqual(timing)
    expect(reopened.plan('bassSwap', 50, timing)).toEqual([])
    if (gap) {
      const middle = model.timeAt(timing.beat - gap / 2)
      for (const item of items)
        expect(
          sampleMixEnvelopeAtSec('low', item.track.lowEnvelope!, middle - item.startSec)
        ).toBeCloseTo(0.0001, 4)
    }
    expect(model.plan('bassSwap', 100, { beat: gap, gap })).toBeNull()
  }
)

it.each(['volume', 'low', 'mid', 'high'] as const)(
  'reads %s strength per side after saving and detects a handwritten line',
  (param) => {
    const { items, style } = pair()
    function apply(
      shape: 'fadeIn' | 'fadeOut' | 'crossfade',
      strength: (typeof strengths)[number]
    ) {
      for (const c of style().planBand(param, shape, strength)!)
        Object.assign(items.find((i) => i.track.id === c.id)!.track, { [c.field]: c.after })
    }
    const field = `${param}Envelope` as const
    for (const strength of strengths) {
      apply('crossfade', strength)
      expect(style().bandFades(param)).toEqual({
        fadeIn: strength,
        fadeOut: strength,
        crossfade: strength
      })
      expect(style().planBand(param, 'crossfade', strength)).toEqual([])
    }
    const previous = items[1].track[field]
    apply('fadeOut', 25)
    expect(items[1].track[field]).toBe(previous)
    expect(style().bandFades(param)).toEqual({ fadeOut: 25, fadeIn: 100 })
    const end = items[0].track[field]!.at(-1)!
    expect(end.gain).toBeCloseTo(param === 'volume' ? 0.0001 : 0.75, 4)
    apply('fadeIn', 50)
    expect(style().bandFades(param)).toEqual({ fadeOut: 25, fadeIn: 50 })
    items[1].track[field]!.find((p) => p.gain < 1)!.gain = 0.27
    expect(style().bandFades(param)).toEqual({ fadeOut: 25 })
  }
)
it('edits one side of a band without touching the bass swap or the other deck', () => {
  const { items, style } = pair()
  function apply(changes: NonNullable<ReturnType<ReturnType<typeof style>['plan']>>) {
    for (const c of changes)
      Object.assign(items.find((i) => i.track.id === c.id)!.track, { [c.field]: c.after })
  }
  apply(style().plan('bassSwap', 75, { beat: 8, gap: 2 })!)
  const before = JSON.stringify(items.map((i) => i.track.lowEnvelope))
  const changes = style().planBand('mid', 'fadeIn')!
  expect(changes.map((c) => [c.id, c.field])).toEqual([['1', 'midEnvelope']])
  apply(changes)
  expect(JSON.stringify(items.map((i) => i.track.lowEnvelope))).toBe(before)
  expect(style().identify()).toBeNull()
  expect(style().swaps.find((s) => s.param === 'low')?.strength).toBeTruthy()
  const swap = style().planSwap('low', { beat: 7, gap: 2 }, 75)!
  expect(swap.every((c) => c.field === 'lowEnvelope')).toBe(true)
  apply(swap)
  expect(style().timing).toEqual({ beat: 7, gap: 2 })
})

it('supports four independent cuts including a full-volume drop and detects handwritten overrides', () => {
  const { items, style } = pair()
  const params = ['volume', 'low', 'mid', 'high'] as const
  const expected = params.map((param, i) => ({
    param,
    timing: { beat: 6 + i, gap: ([2, 4, 0, 1] as const)[i] },
    strength: 100
  }))
  for (const { param, timing } of expected) {
    const edits = style().planSwap(param, timing)!
    expect(edits.map((e) => e.field)).toEqual([param + 'Envelope', param + 'Envelope'])
    for (const c of edits)
      Object.assign(items.find((i) => i.track.id === c.id)!.track, { [c.field]: c.after })
    expect(style().planSwap(param, timing)).toEqual([])
  }
  expect(style().swaps).toEqual(expected)
  const levels = (beat: number) =>
    items.map((i) =>
      sampleMixEnvelopeAtSec('volume', i.track.volumeEnvelope!, style().timeAt(beat) - i.startSec)
    )
  expect(levels(3)).toEqual([1, 0.0001])
  expect(levels(5)).toEqual([0.0001, 0.0001])
  expect(levels(7)).toEqual([0.0001, 1])
  items[0].track.volumeEnvelope!.splice(-1, 0, {
    sec: style().timeAt(10) - items[0].startSec,
    gain: 0.5
  })
  expect(style().swaps).toEqual(expected.slice(1))
  expect(style().planSwap('high', { beat: 4, gap: 4 })).toBeNull()
})
