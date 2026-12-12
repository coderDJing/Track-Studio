import { expect, it } from 'vitest'
import { readMixtapeSampleClips, type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { canQuantizeSample, estimateSampleBpm, quantizeSample } from './studioSampleQuantize'
import { externalSampleAudio } from './externalSampleAudio'
import { resolveTransportEntryTimeMap } from './timelineTransportPlaybackRate'
const grid = { beatAt: (s: number) => s * 2, timeAt: (b: number) => b / 2 }
const loop: MixtapeSampleClip = {
  id: 'loop',
  trackId: '',
  kind: 'full',
  sourceStartSec: 1.2,
  sourceEndSec: 6,
  startSec: 2,
  gainDb: 0,
  laneIndex: 0,
  externalSource: { filePath: 'D:/Loop_100BPM.wav', durationSec: 7.2 },
  fadeInSec: 0.6,
  fadeOutSec: 1.2,
  volumePoints: [{ sec: 2.4, db: -6 }],
  effects: { echo: [{ sec: 4.8, amount: 0.8 }] }
}
it('quantizes a trimmed 100 BPM loop to 120, mapping clip edits through native file time', () => {
  expect(estimateSampleBpm(loop, grid)).toBe(100)
  const result = quantizeSample(loop, 100, grid)!
  expect(result).toMatchObject({
    sourceStartSec: 1,
    sourceEndSec: 5,
    fadeInSec: 0.5,
    fadeOutSec: 1,
    volumePoints: [{ sec: 2, db: -6 }],
    effects: { echo: [{ sec: 4, amount: 0.8 }] }
  })
  const saved = readMixtapeSampleClips([result])[0]
  expect(saved).toEqual(result)
  const map = resolveTransportEntryTimeMap(externalSampleAudio(saved, false, () => true)!.sample)
  expect(map.mapLocalToSource(2)).toBeCloseTo(2.4)
  expect(quantizeSample(saved, null, grid)).toEqual(loop)
})
it('follows tempo moves across a tempo change without a second stretch', () => {
  const change = {
    beatAt: (t: number) => (t < 4 ? t * 2 : 8 + (t - 4) * 1.5),
    timeAt: (b: number) => (b < 8 ? b / 2 : 4 + (b - 8) / 1.5)
  }
  const on = quantizeSample(loop, 100, change)!
  expect(on.sourceEndSec - on.sourceStartSec).toBeCloseTo(2 + 4 / 1.5, 3)
  const moved = quantizeSample({ ...on, startSec: 4 }, 100, change)!
  expect(moved.sourceEndSec - moved.sourceStartSec).toBeCloseTo(8 / 1.5, 3)
  expect(quantizeSample(moved, 100, change)).toBe(moved)
})
it('infers an untagged loop and leaves imported warp maps and track-linked samples alone', () => {
  const untagged = {
    ...loop,
    sourceEndSec: 5.4,
    externalSource: { durationSec: 6, filePath: 'drums.wav' }
  }
  expect(estimateSampleBpm(untagged, grid)).toBeCloseTo((8 * 60) / 4.2)
  expect(canQuantizeSample({ ...loop, externalSource: undefined, trackId: 'song' })).toBe(false)
  expect(
    canQuantizeSample({
      ...loop,
      externalSource: {
        ...untagged.externalSource,
        warp: [
          { source: 0, local: 0 },
          { source: 6, local: 6 }
        ]
      }
    })
  ).toBe(false)
  expect(quantizeSample(loop, 400, grid)).toBeDefined()
  expect(quantizeSample(loop, 20, grid)).toBeUndefined()
  expect(quantizeSample(loop, 120, null)).toBeUndefined()
})
