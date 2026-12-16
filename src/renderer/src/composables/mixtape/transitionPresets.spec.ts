import { describe, expect, it } from 'vitest'
import { normalizeMixEnvelopePoints, sampleMixEnvelopeAtSec } from './gainEnvelope'
import {
  clubCraftMixPresetFx,
  clubCraftMixPresetLanes,
  projectClubCraftCurve
} from './clubCraftTransitionPresets'
import { presetEnvelope, type HandoffLane } from './transitionPresets'

const pair = {
  start: 4,
  end: 12,
  pivot: 8,
  fadeStart: 7.5,
  fadeEnd: 8.5,
  outgoing: 'a',
  incoming: 'b'
}
const points = normalizeMixEnvelopePoints(
  'volume',
  [
    { sec: 0, gain: 0.5 },
    { sec: 3, gain: 1 },
    { sec: 4, gain: 0.8 },
    { sec: 6, gain: 0.5 },
    { sec: 12, gain: 1 },
    { sec: 15, gain: 0.4 }
  ],
  16
)
describe('transition presets', () => {
  it.each(['crossfade', 'cut', 'low'] as const)(
    '%s preserves the existing automation on both sides of the interval',
    (preset) => {
      for (const outgoing of [true, false]) {
        const result = presetEnvelope(preset, pair, outgoing, 0, 16, points)
        for (const sec of [0, 3.8, 3.999, 12.001, 13, 16]) {
          expect(sampleMixEnvelopeAtSec('volume', result, sec)).toBeCloseTo(
            sampleMixEnvelopeAtSec('volume', points, sec),
            5
          )
        }
        expect(presetEnvelope(preset, pair, outgoing, 0, 16, result)).toEqual(result)
      }
    }
  )
  it('uses ClubCraft’s three volume points and places both hard cuts on the same project beat', () => {
    const flat = normalizeMixEnvelopePoints('volume', [], 16)
    const out = presetEnvelope('crossfade', pair, true, 0, 16, flat)
    const into = presetEnvelope('crossfade', pair, false, 4, 16, flat)
    expect(out.filter((p) => p.sec >= 4 && p.sec < 12)).toEqual([
      { sec: 4, gain: 1 },
      { sec: 8, gain: 0.85 }
    ])
    expect(into.slice(0, 3)).toEqual([
      { sec: 0, gain: 0.0001 },
      { sec: 4, gain: 0.85 },
      { sec: 8, gain: 1 }
    ])
    const cut = presetEnvelope('cut', pair, false, 4, 16, flat)
    expect(cut.filter((p) => p.sec === 4).map((p) => p.gain)).toEqual([0.0001, 1])
  })

  it.each([
    ['crossfade', undefined],
    ['low', undefined],
    ['mid', undefined],
    ['high', undefined],
    ['crossfade', 'vocal'],
    ['crossfade', 'inst'],
    ['crossfade', 'bass'],
    ['crossfade', 'drums']
  ] satisfies Array<['crossfade' | 'low' | 'mid' | 'high', HandoffLane | undefined]>)(
    '%s (%s) keeps a partial handoff quiet up to the clip boundaries, including when reapplied',
    (preset, lane) => {
      const param = lane ?? (preset === 'crossfade' ? 'volume' : preset)
      const target = { ...pair, overlap: { start: 2, end: 20 } }
      const flat = normalizeMixEnvelopePoints(param, undefined, 20)
      const oldOut = presetEnvelope(preset, pair, true, 0, 20, flat, lane)
      const oldIn = presetEnvelope(preset, pair, false, 2, 20, flat, lane)
      const out = presetEnvelope(preset, target, true, 0, 20, oldOut, lane)
      const incoming = presetEnvelope(preset, target, false, 2, 20, oldIn, lane)

      expect(sampleMixEnvelopeAtSec(param, out, 3)).toBe(1)
      const mid = lane ? 0.5 : preset === 'crossfade' ? 0.85 : 0.25
      expect(sampleMixEnvelopeAtSec(param, out, 8)).toBeCloseTo(mid, 3)
      for (const sec of [12, 12.0001, 16, 20])
        expect(sampleMixEnvelopeAtSec(param, out, sec)).toBe(0.0001)
      for (const sec of [0, 1, 1.9999, 2])
        expect(sampleMixEnvelopeAtSec(param, incoming, sec)).toBe(0.0001)
      expect(sampleMixEnvelopeAtSec(param, incoming, 16)).toBe(1)
      expect(presetEnvelope(preset, target, true, 0, 20, out, lane)).toEqual(out)
      expect(presetEnvelope(preset, target, false, 2, 20, incoming, lane)).toEqual(incoming)
    }
  )

  it('places the midpoint on the project speed line', () => {
    const target = {
      ...pair,
      beatClock: {
        beatAt: (sec: number) => (sec - 4) ** 2,
        timeAt: (beat: number) => 4 + Math.sqrt(beat)
      }
    }
    const flat = normalizeMixEnvelopePoints('volume', undefined, 20)
    const outgoing = presetEnvelope('crossfade', target, true, 0, 20, flat)
    expect(outgoing).toContainEqual({ sec: 9.6569, gain: 0.85 })
    expect(sampleMixEnvelopeAtSec('volume', outgoing, 8)).toBeCloseTo(0.925, 2)
  })

  it('swaps bass at the beat midpoint and brings drums in ahead of vocals', () => {
    const bassSwap = clubCraftMixPresetLanes('bassSwap')
    const incoming = bassSwap.find((lane) => lane.param === 'low' && lane.side === 'incoming')!
    const low = projectClubCraftCurve('low', incoming.points, pair)
    expect(low).toEqual([
      { sec: 4, gain: 0 },
      { sec: 7.995, gain: 0 },
      { sec: 8, gain: 1 }
    ])
    const stemBlend = clubCraftMixPresetLanes('stemBlend')
    const drums = stemBlend.find((lane) => lane.side === 'incoming' && lane.param === 'drums')!
    const vocal = stemBlend.find((lane) => lane.side === 'incoming' && lane.param === 'vocal')!
    expect(projectClubCraftCurve('drums', drums.points, pair).at(-1)).toEqual({ sec: 6, gain: 1 })
    expect(projectClubCraftCurve('vocal', vocal.points, pair)).toContainEqual({ sec: 10, gain: 0 })

    const crossfadeAll = clubCraftMixPresetLanes('stemCrossfadeAll')
    const cfDrums = crossfadeAll.find((l) => l.side === 'outgoing' && l.param === 'drums')!
    expect(projectClubCraftCurve('drums', cfDrums.points, pair)).toEqual([
      { sec: 4, gain: 1 },
      { sec: 8, gain: 0.9 },
      { sec: 12, gain: 0 }
    ])

    const swap = clubCraftMixPresetLanes('stemSwap')
    const swapOutVocal = swap.find((l) => l.side === 'outgoing' && l.param === 'vocal')!
    const swapInVocal = swap.find((l) => l.side === 'incoming' && l.param === 'vocal')!
    expect(projectClubCraftCurve('vocal', swapOutVocal.points, pair)).toEqual([
      { sec: 4, gain: 1 },
      { sec: 7.995, gain: 1 },
      { sec: 8, gain: 0 }
    ])
    expect(projectClubCraftCurve('vocal', swapInVocal.points, pair)).toEqual([
      { sec: 4, gain: 0 },
      { sec: 7.995, gain: 0 },
      { sec: 8, gain: 1 }
    ])

    const full = clubCraftMixPresetLanes('stemFull')
    expect(full.every((l) => l.points.length === 1 && l.points[0][1] === 1)).toBe(true)
  })

  it('rejoins an interior edit smoothly while preserving the envelope outside', () => {
    const target = { ...pair, overlap: { start: 4, end: 12 } }
    const flat = normalizeMixEnvelopePoints('volume', undefined, 16)
    const out = presetEnvelope('crossfade', target, true, 0, 16, flat)
    const incoming = presetEnvelope('crossfade', target, false, 0, 16, flat)
    expect(out.filter((point) => point.sec === 12)).toEqual([{ sec: 12, gain: 1 }])
    expect(incoming.filter((point) => point.sec === 4)).toEqual([{ sec: 4, gain: 1 }])
    expect(sampleMixEnvelopeAtSec('volume', out, 11.975)).toBeCloseTo(0.5)
    expect(sampleMixEnvelopeAtSec('volume', incoming, 4.025)).toBeCloseTo(0.5)
    expect(sampleMixEnvelopeAtSec('volume', out, 12.001)).toBe(1)
    expect(sampleMixEnvelopeAtSec('volume', incoming, 3.999)).toBe(1)
  })

  it('defines DJ FX-combo presets with both curve lanes and valid FX sets', () => {
    const hardCut = clubCraftMixPresetLanes('hardCut')
    expect(hardCut.map((l) => `${l.side}:${l.param}`)).toEqual([
      'outgoing:volume',
      'incoming:volume'
    ])
    expect(clubCraftMixPresetFx('hardCut')).toBeUndefined()

    for (const preset of [
      'hpfSweep',
      'lpfSweep',
      'echoOut',
      'reverbWash',
      'brakeStop',
      'rollDrop',
      'backspinEcho',
      'gateSwap',
      'spiralWash'
    ] as const) {
      const presetLanes = clubCraftMixPresetLanes(preset)
      expect(presetLanes.length).toBeGreaterThanOrEqual(2)
      const fx = clubCraftMixPresetFx(preset)
      expect(fx).toBeDefined()
      expect(fx!.effects.length).toBeGreaterThanOrEqual(1)
      for (const eff of fx!.effects) {
        expect(fx!.ranges[eff]?.curve?.length).toBeGreaterThanOrEqual(2)
      }
    }
    expect(clubCraftMixPresetFx('reverbWash')?.effects).toEqual(['reverb', 'filter'])
    expect(clubCraftMixPresetFx('rollDrop')?.effects).toEqual(['slipRoll', 'filter'])
    expect(clubCraftMixPresetFx('backspinEcho')?.effects).toEqual(['spinback', 'echo'])
    expect(clubCraftMixPresetFx('gateSwap')?.effects).toEqual(['trans'])
    expect(clubCraftMixPresetFx('spiralWash')?.effects).toEqual(['spiral', 'reverb'])
  })
})
