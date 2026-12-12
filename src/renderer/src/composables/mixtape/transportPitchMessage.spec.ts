// pnpm exec vitest run transportPitchMessage
import { describe, expect, it } from 'vitest'
import { orderPitchChoices } from '@shared/mixtapeOrderPitch'
import {
  pitchSettings,
  switchPitchMode,
  validPitchSettings,
  needsPitchProcessor
} from '@shared/mixtapeTrackPitch'
import { createSongBeatGridMapV2FromClips } from '@shared/songBeatGridMapV2'
import { transportPitchMessage } from './transportPitchMessage'
import { buildTransportPlaybackSequence } from './timelineTransportPlaybackSequence'

const tempoSnapshot = {
  sourceDurationSec: 3,
  firstBeatSourceSec: 0.25,
  gridSourceBpm: 120,
  downbeatBeatOffset: 0
}
const sliced = { ...switchPitchMode({}, 'slice'), tempoSnapshot }

describe('track pitch modes', () => {
  it('keeps legacy unlocked transpositions and excludes Vinyl from harmonic shifts', () => {
    const old = pitchSettings({ masterTempo: false, pitchSemitones: 2 })
    expect(needsPitchProcessor(old)).toBe(true)
    const vinyl = switchPitchMode(old, 'vinyl')
    expect(needsPitchProcessor(vinyl)).toBe(false)
    expect(orderPitchChoices([{ ...vinyl, key: '8A' }])).toHaveLength(1)
    expect(orderPitchChoices([{ ...sliced, key: '8A' }])).toHaveLength(3)
    expect(validPitchSettings(sliced)).toBe(true)
    expect(validPitchSettings({ ...sliced, pitchSemitones: 0.5 })).toBe(false)
  })
  it('keeps the source beat phase in a compact stem window', () => {
    expect(transportPitchMessage({ ...sliced, windowOrigin: 1.125 })).toMatchObject({
      slices: [0, 0.125, 0.625, 1.125, 1.625]
    })
  })
  it('uses the dynamic grid, including a tempo change at a different phase', () => {
    const sourceBeatGridMap = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0.25, bpm: 120, downbeatBeatOffset: 0 },
        { startSec: 1, anchorSec: 1.125, bpm: 60, downbeatBeatOffset: 0 }
      ],
      'manual'
    )!
    expect(
      transportPitchMessage({ ...sliced, tempoSnapshot: { ...tempoSnapshot, sourceBeatGridMap } })
    ).toMatchObject({ slices: [0, 0.25, 0.75, 1.125, 2.125] })
  })
  it('remaps beats after cuts and starts a new slice at a splice', () => {
    const playbackSequence = buildTransportPlaybackSequence({
      baseDurationSec: 3,
      localCuts: [{ pass: 0, startSec: 0.5, endSec: 1.5 }],
      mapBaseLocalToSource: (t) => t
    })
    expect(transportPitchMessage({ ...sliced, playbackSequence })).toMatchObject({
      slices: [0, 0.25, 0.5, 0.75, 1.25, 1.75]
    })
  })
})
