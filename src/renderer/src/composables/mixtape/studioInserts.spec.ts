import { reactive } from 'vue'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { it, expect } from 'vitest'
import {
  defaultDelaySettings,
  studioFxGroups,
  studioInsertEffects,
  type StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'
import { planStudioTransitionFx, type StudioFxWindow } from './studioTransitionFxPlan'
import { parseSnapshot } from './mixtapeTrackSnapshot'

type InsertProcessor = new (opts: {
  processorOptions: { windows: StudioFxWindow[]; effects: StudioTransitionEffect[]; tail?: number }
}) => {
  port: {
    onmessage: (e: {
      data: {
        effect: StudioTransitionEffect
        value?: number
        gateWidth?: number
        period?: number
        bands?: number
      }
    }) => void
  }
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    p: Record<string, Float32Array>
  ): boolean
}
const rate = 48000
let processor: InsertProcessor, delayProcessor: InsertProcessor
runInNewContext(readFileSync('src/renderer/src/workers/mixtapeStudioInserts.worklet.js', 'utf8'), {
  sampleRate: rate,
  currentTime: 0,
  AudioWorkletProcessor: class {
    port = {}
  },
  registerProcessor(_name: string, p: InsertProcessor) {
    if (_name === 'mixtape-studio-inserts') processor = p
    else delayProcessor = p
  }
})
function render(effect: StudioTransitionEffect, mix: number, override?: number) {
  const track = {
    ...parseSnapshot({ id: 'slot', filePath: '/song.wav' }, 0, ''),
    bpm: 120,
    studioTrackBlocks: [{ id: 'one', effect, startBeat: 0, endBeat: 4, mix }]
  }
  const windows = planStudioTransitionFx(
    [track],
    () => 8,
    () => 8,
    () => 0
  ).get('slot')!
  const node = new processor({ processorOptions: { windows, effects: [effect] } })
  if (override !== undefined) node.port.onmessage({ data: { effect, value: override } })
  const left = Float32Array.from(
    { length: rate / 2 },
    (_, i) => 0.42 * Math.sin(i * 0.07) + 0.15 * Math.cos(i * 0.77)
  )
  const right = Float32Array.from(left, (v, i) => v * 0.55 + 0.2 * Math.cos(0.15 * i))
  const a = new Float32Array(left.length),
    b = new Float32Array(right.length)
  node.process([[left, right]], [[a, b]], {
    active: Float32Array.of(1),
    timelineOrigin: Float32Array.of(0)
  })
  let change = 0
  for (let i = 0; i < left.length; i++)
    change += Math.abs(a[i] - left[i]) + Math.abs(b[i] - right[i])
  return change / left.length
}
it.each(studioInsertEffects)('processes %s, respects zero mix and live preview', (effect) => {
  const amount = render(effect, 1)
  expect(Number.isFinite(amount)).toBe(true)
  expect(amount).toBeGreaterThan(0.001)
  expect(render(effect, 0)).toBe(0)
  expect(render(effect, 1, 0)).toBe(0)
  expect(render(effect, 0, 0.8)).toBeGreaterThan(0.001)
})

it('gates at the absolute project phase after a seek, with continuous width and live overrides', () => {
  const play = (width?: number, period?: number, bands?: number) => {
    const node = new processor({
      processorOptions: {
        effects: ['trans'],
        windows: [
          {
            start: 0.5,
            end: 2,
            beatOrigin: 1,
            beats: [0.5, 1, 1.5, 2],
            periods: { trans: 2 },
            lanes: {
              trans: [
                { sec: 0.5, amount: 1, gateWidth: 0.2 },
                { sec: 2, amount: 1, gateWidth: 0.8 }
              ]
            }
          }
        ]
      }
    })
    if (width !== undefined)
      node.port.onmessage({ data: { effect: 'trans', value: 1, gateWidth: width, period, bands } })
    const input = new Float32Array(rate * 1.4).fill(0.75),
      output = new Float32Array(input.length)
    node.process([[input]], [[output, new Float32Array(input.length)]], {
      active: Float32Array.of(1),
      timelineOrigin: Float32Array.of(0.6)
    })
    return (at: number) => output[Math.round((at - 0.6) * rate)]
  }
  const at = play()
  expect(at(0.7)).toBeCloseTo(0, 4)
  expect(at(1.1)).toBeCloseTo(0.75, 4)
  expect(at(1.6)).toBeCloseTo(0.75, 4)
  expect(at(1.8)).toBeCloseTo(0, 4)
  expect(play(0)(1.1)).toBeCloseTo(0, 4)
  expect(play(1)(0.7)).toBeCloseTo(0.75, 4)
  // Change a two-beat cycle to one beat, then switch from full to high bands only.
  expect(play(0.5, 1)(0.7)).toBeCloseTo(0.75, 4)
  expect(play(0, 1, 4)(1.1)).toBeCloseTo(0.75, 4)
})

function sends(
  name: StudioTransitionEffect,
  beat = 0.5,
  override?: number,
  settings = defaultDelaySettings(name),
  feedbackScale?: number
) {
  const lane = [
    { sec: 0, amount: 1, feedbackScale },
    { sec: 0.08, amount: 1, feedbackScale }
  ]
  const node = new delayProcessor({
    processorOptions: {
      windows: [
        {
          start: 0,
          end: 0.08,
          beats: [0, beat],
          delays: { [name]: settings },
          lanes: { [name]: lane }
        }
      ],
      effects: [name],
      tail: 2
    }
  })
  if (override !== undefined) node.port.onmessage({ data: { effect: name, value: override } })
  const input = new Float32Array(rate * 1.1)
  for (let i = 0; i < 512; i++) input[i + 960] = 0.6 * Math.cos(i * 0.25)
  const l = new Float32Array(input.length),
    r = new Float32Array(input.length)
  node.process([[input]], [[l, r]], {
    active: Float32Array.of(1),
    timelineOrigin: Float32Array.of(0)
  })
  return [l, r]
}
const peak = (x: Float32Array, from = 0, to = 1.1) =>
  x
    .subarray(Math.round(rate * from), Math.round(rate * to))
    .reduce((prev, sample) => Math.max(prev, Math.abs(sample)), 0)
it.each(studioFxGroups.time)('%s sends a wet signal beyond the end of the effect block', (key) => {
  const [l] = sends(key)
  expect(peak(l, 0, 0.02)).toBe(0)
  expect(peak(l, 0.08)).toBeGreaterThan(0.005)
  expect(peak(sends(key, 0.5, 0)[0])).toBe(0)
})
it.each([0.4, 0.5, 0.65])('syncs ping pong taps to the beat at %f seconds', (beat) => {
  const [l, r] = sends('pingPong', beat)
  expect(peak(l, 0, beat / 2 + 0.02)).toBe(0)
  expect(peak(l, beat / 2, beat)).toBeGreaterThan(0.1)
  expect(peak(r, 0, beat + 0.02)).toBe(0)
  expect(peak(r, beat, beat + 0.1)).toBeGreaterThan(0.06)
  expect(peak(r)).toBeLessThan(peak(l))
  expect(peak(l, beat, beat * 1.5)).toBeLessThan(0.001)
})

it('softens the first mixer echo and sustains more late repeats than delay', () => {
  const [echo] = sends('mixerEcho')
  const [delay] = sends('delay')
  expect(peak(echo, 0, 0.27)).toBe(0)
  expect(peak(echo, 0.27, 0.3)).toBeLessThan(peak(delay, 0.27, 0.3))
  expect(peak(echo, 1)).toBeGreaterThan(peak(delay, 1) * 1.5)
  expect(peak(sends('mixerEcho', 0.5, undefined, undefined, 0)[0], 0.5)).toBe(0)
})
it('uses the saved division and turns feedback all the way off', () => {
  const [l, r] = sends('pingPong', 0.5, undefined, { beats: 0.25, feedback: 0 })
  expect(peak(l, 0, 0.145)).toBe(0)
  expect(peak(l, 0.145, 0.18)).toBeGreaterThan(0.1)
  expect(peak(r)).toBe(0)
})
it('retains independent beat settings for each instance of the same effect', () => {
  const track = {
    ...parseSnapshot({ id: 'slot', filePath: '/song.wav' }, 0, ''),
    bpm: 120,
    studioTrackBlocks: [0.25, 0.75].map((beats, i) => ({
      id: String(i),
      effect: 'delay' as const,
      startBeat: i * 4,
      endBeat: i * 4 + 4,
      delay: reactive({ beats, feedback: 0.63 })
    }))
  }
  const windows = planStudioTransitionFx(
    [track],
    () => 8,
    () => 8,
    () => 0
  ).get('slot')
  expect(() => structuredClone(windows)).not.toThrow()
  expect(windows?.map((w) => w.delays?.delay)).toEqual(track.studioTrackBlocks.map((b) => b.delay))
})

it('plays the last half beat backwards in both channels and preserves dry timing at the splice', () => {
  const node = new processor({
    processorOptions: {
      windows: [
        {
          start: 0,
          end: 1,
          beats: [0, 0.5, 1],
          lanes: {
            reverser: [
              { sec: 0, amount: 1 },
              { sec: 1, amount: 1 }
            ]
          }
        }
      ],
      effects: ['reverser']
    }
  })
  const x = new Float32Array(rate),
    l = new Float32Array(rate),
    r = new Float32Array(rate)
  x[3000] = 0.2
  x[9600] = 0.7
  x[12000] = 0.1
  node.process([[x]], [[l, r]], { active: Float32Array.of(1), timelineOrigin: Float32Array.of(0) })
  expect(l[12000]).toBeCloseTo(0.1)
  expect(l[14400]).toBeCloseTo(0.7)
  expect(r[21000]).toBeCloseTo(0.2)
})
it('spreads multi-tap reflections across both sides of the selected division', () => {
  const [l, r] = sends('creativeDelay', 0.5, undefined, { beats: 0.5, feedback: 0 })
  expect(peak(l, 0.2, 0.22)).toBeGreaterThan(0.01)
  expect(peak(r, 0.2, 0.22)).toBe(0)
  expect(peak(r, 0.33, 0.35)).toBeGreaterThan(0.01)
  expect(peak(l, 0.33, 0.35)).toBeLessThan(0.001)
})

it('scales the repeat level independently of the first tap', () => {
  const a = sends('pingPong', 0.5, undefined, undefined, 1),
    b = sends('pingPong', 0.5, undefined, undefined, 0.25)
  expect(peak(a[0])).toBeCloseTo(peak(b[0]), 5)
  expect(peak(b[1])).toBeCloseTo(peak(a[1]) * 0.25, 5)
})
it.each(['gate', 'delay'] as const)(
  'routes %s only through selected bands and keeps complementary audio dry',
  (effect) => {
    function diff(hz: number, bands: number) {
      const input = Float32Array.from({ length: rate / 2 }, (_, n) =>
        Math.sin((2 * Math.PI * n * hz) / rate)
      )
      const track = {
        ...parseSnapshot({ id: 'slot', filePath: '/song.wav' }, 0, ''),
        bpm: 120,
        studioTrackBlocks: [
          {
            id: 'a',
            effect,
            startBeat: 0,
            endBeat: 4,
            bands,
            curve: [
              { at: 0, amount: 1 },
              { at: 1, amount: 1 }
            ]
          }
        ]
      }
      const windows = planStudioTransitionFx(
        [track],
        () => 8,
        () => 8,
        () => 0
      ).get('slot')!
      expect(windows[0].bands?.[effect]).toBe(bands)
      const send = effect === 'delay'
      const Proc = send ? delayProcessor : processor
      const node = new Proc({
        processorOptions: { windows, effects: [effect], tail: send ? 2 : undefined }
      })
      const left = new Float32Array(input.length)
      node.process([[input]], [[left, new Float32Array(input.length)]], {
        active: Float32Array.of(1),
        timelineOrigin: Float32Array.of(0)
      })
      return left.reduce((sum, x, i) => sum + Math.abs(x - (send ? 0 : input[i])), 0)
    }
    expect(diff(70, 1)).toBeGreaterThan(diff(70, 4) * 10)
    expect(diff(750, 2)).toBeGreaterThan(diff(750, 1) * 2)
    expect(diff(8500, 4)).toBeGreaterThan(diff(8500, 1) * 10)
  }
)
it.each([-12, 0, 12])(
  'shifts a 1 kHz stereo tone by %d semitones without changing duration',
  (pitch) => {
    const input = Float32Array.from(
      { length: rate },
      (_, i) => 0.5 * Math.sin((2 * Math.PI * i * 1000) / rate)
    )
    const node = new processor({
      processorOptions: {
        windows: [
          {
            start: 0,
            end: 1,
            beats: [],
            lanes: {
              pitch: [
                { sec: 0, amount: 1, pitch },
                { sec: 1, amount: 1, pitch }
              ]
            }
          }
        ],
        effects: ['pitch']
      }
    })
    const left = new Float32Array(rate),
      right = new Float32Array(rate)
    node.process([[input]], [[left, right]], {
      active: Float32Array.of(1),
      timelineOrigin: Float32Array.of(0)
    })
    let count = 0
    for (let i = rate / 2; i < rate; i++) if (left[i - 1] < 0 && left[i] >= 0) count++
    expect(Math.abs(count * 2 - 1000 * 2 ** (pitch / 12))).toBeLessThan(4)
    expect(left.every((v, i) => v === right[i])).toBe(true)
  }
)
it.each([0.25, 0.5, 1, 2])('gates once per %f beats at the actual project tempo', (period) => {
  const windows = planStudioTransitionFx(
    [
      {
        ...parseSnapshot({ id: 'song', filePath: '/song.wav' }, 0, ''),
        bpm: 120,
        studioTrackBlocks: [
          {
            id: 'x',
            startBeat: 0,
            endBeat: 8,
            effect: 'gate',
            period,
            curve: [
              { at: 0, amount: 1 },
              { at: 1, amount: 1 }
            ]
          }
        ]
      }
    ],
    () => 8,
    () => 8,
    () => 0
  ).get('song')!
  const node = new processor({ processorOptions: { windows, effects: ['gate'] } })
  const out = new Float32Array(rate * 2)
  node.process([[new Float32Array(out.length).fill(0.5)]], [[out, new Float32Array(out.length)]], {
    active: Float32Array.of(1),
    timelineOrigin: Float32Array.of(0)
  })
  for (let beat = 0; beat < 4; beat += period) {
    expect(out[Math.round(rate * 0.5 * (beat + period * 0.25))]).toBeGreaterThan(0.45)
    expect(out[Math.round(rate * 0.5 * (beat + period * 0.75))]).toBeLessThan(0.05)
  }
})

it('captures and repeats a beat-synced slice during slipRoll while keeping timeline continuity', () => {
  const node = new processor({
    processorOptions: {
      windows: [
        {
          start: 0.25,
          end: 1,
          beats: [0, 0.5, 1],
          periods: { slipRoll: 0.5 },
          lanes: {
            slipRoll: [
              { sec: 0.25, amount: 1 },
              { sec: 1, amount: 1 }
            ]
          }
        }
      ],
      effects: ['slipRoll']
    }
  })
  const input = new Float32Array(rate)
  // Put a distinct tone in the first 0.25s, then silence afterwards
  for (let i = 0; i < rate / 4; i++) {
    input[i] = Math.sin((2 * Math.PI * 440 * i) / rate) * 0.6
  }
  const l = new Float32Array(rate)
  const r = new Float32Array(rate)
  node.process([[input]], [[l, r]], {
    active: Float32Array.of(1),
    timelineOrigin: Float32Array.of(0)
  })
  // Even though dry input is 0 after 0.25s, slipRoll repeats the captured 0.25s slice at 0.35s and 0.60s
  expect(peak(l, 0.3, 0.45)).toBeGreaterThan(0.4)
  expect(peak(l, 0.55, 0.7)).toBeGreaterThan(0.4)
})

it('plays captured history in accelerated reverse and damps to silence during spinback', () => {
  const node = new processor({
    processorOptions: {
      windows: [
        {
          start: 0.5,
          end: 1.5,
          beats: [0, 0.5, 1, 1.5],
          lanes: {
            spinback: [
              { sec: 0.5, amount: 1 },
              { sec: 1.5, amount: 1 }
            ]
          }
        }
      ],
      effects: ['spinback']
    }
  })
  const input = new Float32Array(Math.round(rate * 1.5))
  for (let i = 0; i < Math.round(rate * 0.5); i++) {
    input[i] = Math.sin((2 * Math.PI * 300 * i) / rate) * 0.7
  }
  const l = new Float32Array(input.length)
  const r = new Float32Array(input.length)
  node.process([[input]], [[l, r]], {
    active: Float32Array.of(1),
    timelineOrigin: Float32Array.of(0)
  })
  // Produces energetic reversed tail right after 0.5s even though dry input is silent, then damps out
  expect(peak(l, 0.52, 0.62)).toBeGreaterThan(0.2)
  expect(peak(l, 1.3, 1.45)).toBeLessThan(0.01)
})
