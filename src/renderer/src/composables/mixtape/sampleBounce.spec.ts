import { expect, it } from 'vitest'
import {
  STUDIO_INPUT_LANE,
  readMixtapeSampleClips,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import { bounceSources, bouncedSample, replaceBouncedSamples } from './sampleBounce'
import { reverseArrangementChange } from './arrangementMove'
const sample: MixtapeSampleClip = {
  id: 'first',
  trackId: 'source',
  kind: 'drums',
  sourceStartSec: 2,
  sourceEndSec: 6,
  startSec: 10,
  gainDb: -9,
  studioVst: [{ id: 'a', uid: 'A'.repeat(32), name: 'Gain', mix: 1, bypass: false, lanes: [] }],
  fadeInSec: 1,
  fadeInBend: 0.5,
  lastBeatEcho: true,
  pitchSemitones: 2,
  laneIndex: 2
}
const clips = [{ ...sample, id: 'later', startSec: 16 }, sample]
it('dry bounce preserves source timing and pitch, and never mutates the processed original', () => {
  const [dry] = bounceSources([sample], 'dry')
  expect(dry).toMatchObject({
    startSec: 10,
    kind: 'drums',
    sourceStartSec: 2,
    pitchSemitones: 2,
    gainDb: 0
  })
  expect(dry.studioVst).toBeUndefined()
  expect(bounceSources([sample], 'master')[0].studioVst).toHaveLength(1)
  expect(bounceSources([sample], 'processed')[0].studioVst).toHaveLength(1)
  expect(dry.lastBeatEcho).toBeUndefined()
  expect(dry.fadeInSec).toBeUndefined()
  expect(dry.fadeInBend).toBeUndefined()
  expect(bounceSources([sample], 'master')[0].gainDb).toBe(-9)
  expect(bounceSources([sample], 'processed')[0].lastBeatEcho).toBe(true)
})
it('replaces all originals at the earliest time with a single clean clip in one undo', () => {
  const result = bouncedSample(clips, 2, 'D:/asset.wav', 10, 'Intro')
  expect(readMixtapeSampleClips([result])).toEqual([result])
  expect(result).toMatchObject({ startSec: 10, sourceEndSec: 10, gainDb: 0, laneIndex: 2 })
  const change = replaceBouncedSamples(clips, result)
  const undo = reverseArrangementChange(change)
  expect(undo.samples.map((s) => s.after)).toEqual([...clips, null])
  expect(undo.samples.at(-1)?.before).toEqual(result)
})
it('keeps an input-only bounce on the input lane with the first ducking setting', () => {
  const voices = clips.map((c) => ({
    ...c,
    laneIndex: STUDIO_INPUT_LANE,
    duckDb: c.startSec === 10 ? 0 : 12
  }))
  expect(bouncedSample(voices, 0, 'D:/voice.wav', 10, 'Intro')).toMatchObject({
    laneIndex: STUDIO_INPUT_LANE,
    duckDb: 0
  })
})
