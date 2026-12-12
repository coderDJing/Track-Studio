import { expect, it } from 'vitest'
import { readMixtapeSampleClips, type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { joinStudioSamples, splitStudioSample } from './studioSampleSplit'

const clip: MixtapeSampleClip = {
  id: 'a',
  trackId: 'source',
  kind: 'full',
  startSec: 16,
  sourceStartSec: 3,
  sourceEndSec: 13,
  followTrackId: 'target',
  followOffsetSec: -2,
  laneIndex: 3,
  gainDb: -2,
  pitchSemitones: 4,
  fadeInSec: 1,
  fadeOutSec: 2,
  fadeInBend: -0.4,
  fadeOutBend: 0.7,
  lastBeatEcho: true,
  volumePoints: [
    { sec: 4, db: 0 },
    { sec: 8, db: -6 }
  ]
}

it('retains source automation, pitch, outer fades, trailing echo and signed anchors through a split and join', () => {
  const split = splitStudioSample(clip, 20, 10, 3)!
  const [left, right] = readMixtapeSampleClips(split.samples.map((row) => row.after))
  expect(left).toMatchObject({ sourceEndSec: 7, fadeInSec: 1, followOffsetSec: -2 })
  expect(left.fadeOutSec).toBeUndefined()
  expect(left.lastBeatEcho).toBeUndefined()
  expect(right).toMatchObject({
    sourceStartSec: 7,
    startSec: 20,
    fadeOutSec: 2,
    lastBeatEcho: true,
    followOffsetSec: 2,
    pitchSemitones: 4,
    volumePoints: clip.volumePoints
  })
  expect(right.fadeInSec).toBeUndefined()
  expect(joinStudioSamples(left, right, 3)?.samples[0].after).toEqual(clip)
  for (const change of [
    { gainDb: -3 },
    { startSec: 20.1 },
    { sourceStartSec: 6.99 },
    { followOffsetSec: 1 },
    { fadeInSec: 0.1 },
    { pitchSemitones: 1 }
  ])
    expect(joinStudioSamples(left, { ...right, ...change }, 3)).toBeUndefined()
})
it('keeps both halves playable, avoids clipping a fade, and does not invent links', () => {
  for (const at of [16, 16.99, 24.1, 26, NaN])
    expect(splitStudioSample(clip, at, 10, 3)).toBeUndefined()
  const detached = { ...clip, fadeInSec: 0, followTrackId: undefined, followOffsetSec: undefined }
  expect(splitStudioSample(detached, 16.049, 10, 3)).toBeUndefined()
  const split = splitStudioSample(detached, 16.05, 10, 3)!
  expect(split.samples[1].after?.followOffsetSec).toBeUndefined()
  expect(split.samples[0].after?.sourceEndSec).toBe(3.05)
})
