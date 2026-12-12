import { splitStudioSample, joinStudioSamples } from './studioSampleSplit'
import { sampleFxScope, visibleSampleFx } from './studioSampleFx'
import { it, expect } from 'vitest'
import { reactive } from 'vue'
import { readMixtapeSampleClips, type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { studioTransitionEffects } from '@shared/mixtapeStudioTransitionFx'
import { sampleRowLayout } from './studioSampleViews'
import { bounceSources } from './sampleBounce'
import { externalSampleAudio } from './externalSampleAudio'
import { defaultFxCurve } from './studioTransitionFxPlan'
import { sampleAudibleLength } from './timelineSampleClips'

const source: MixtapeSampleClip = {
  id: 'fragment',
  trackId: '',
  kind: 'full',
  sourceStartSec: 5,
  sourceEndSec: 7,
  startSec: 21,
  gainDb: 0,
  externalSource: { filePath: 'D:/clip.wav', durationSec: 20 }
}
it.each(studioTransitionEffects)(
  'persists %s on a single sample and renders it on project time',
  (effect) => {
    const [clip] = readMixtapeSampleClips([
      {
        ...source,
        studioFxRanges: { [effect]: { start: 5, end: 7, curve: defaultFxCurve(effect, 4) } }
      }
    ])
    expect(clip.studioFxRanges?.[effect]?.curve).toBeDefined()
    const entry = externalSampleAudio(reactive(clip), false, () => true)!.sample
    expect(entry.trackId).toBe('sample:fragment')
    const win = entry.studioFx?.[0]
    expect(win?.lanes[effect]?.[0].sec).toBeCloseTo(21)
    expect(win?.lanes[effect]?.at(-1)?.sec).toBeCloseTo(23)
    expect(() => structuredClone(win)).not.toThrow()
    expect(bounceSources([clip], 'dry')[0].studioFxRanges).toBeUndefined()
    expect(bounceSources([clip], 'processed')[0].studioFxRanges).toEqual(clip.studioFxRanges)
  }
)
it('includes the remaining send tail after an early block end without adding tails together', () => {
  const clip = {
    ...source,
    studioFxRanges: { hall: { start: 5, end: 6 }, pingPong: { start: 5, end: 6.5 } }
  }
  expect(sampleAudibleLength(clip, 20)).toBeCloseTo(9.5)
  const entry = externalSampleAudio(clip, false, () => true)!.sample
  expect(entry.effectTailSec).toBeCloseTo(7.5)
  expect(entry.studioFx?.find((w) => w.lanes.pingPong)?.end).toBeCloseTo(22.5)
})
it('expands just the edited sample lane and preserves an existing stem view', () => {
  const lanes = new Map([
    ['fragment', 0],
    ['second', 1]
  ])
  const expanded = sampleRowLayout([0, 1], lanes, new Map([['second', 'stems']]), 'fragment')
  expect(expanded.metrics.get(0)?.height).toBe(98)
  expect(expanded.metrics.get(1)?.height).toBe(94)
})

it('clips a recorded sweep at the split without repeating its start or losing Q', () => {
  const clip = {
    ...source,
    studioFxRanges: {
      filter: {
        start: 5,
        end: 7,
        curve: [
          { at: 0, amount: -1, q: 1 },
          { at: 1, amount: 1, q: 3 }
        ]
      },
      room: { start: 6.5, end: 7 }
    }
  }
  const split = splitStudioSample(clip, 22, 2, 0)!
  const left = split.samples![0].after!,
    right = split.samples![1].after!
  const a = visibleSampleFx(left, sampleFxScope(left, 1)),
    b = visibleSampleFx(right, sampleFxScope(right, 1))
  expect(a.filter?.curve?.at(-1)).toEqual({ at: 1, amount: 0, q: 2 })
  expect(b.filter?.curve?.[0]).toEqual({ at: 0, amount: 0, q: 2 })
  expect(a.room).toBeUndefined()
  expect(b.room?.start).toBeCloseTo(0.5)
  expect(joinStudioSamples(left, right, 0)?.samples?.[0].after?.studioFxRanges).toEqual(
    clip.studioFxRanges
  )
})

it('interpolates and renders independent feedback at a sample trim', () => {
  const clip = {
    ...source,
    studioFxRanges: {
      pingPong: {
        start: 4,
        end: 8,
        curve: [
          { at: 0, amount: 0.3, feedbackScale: 0 },
          { at: 1, amount: 0.7, feedbackScale: 1 }
        ]
      }
    }
  }
  const [saved] = readMixtapeSampleClips([clip])
  const lane = externalSampleAudio(saved, false, () => true)!.sample.studioFx?.[0].lanes.pingPong
  if (!lane) throw Error('Missing sample delay lane')
  expect(lane[0].feedbackScale).toBeCloseTo(0.25)
  expect(lane[1].feedbackScale).toBeCloseTo(0.75)
  expect(lane[0].amount).toBeCloseTo(0.4)
  expect(lane[1].amount).toBeCloseTo(0.6)
})
