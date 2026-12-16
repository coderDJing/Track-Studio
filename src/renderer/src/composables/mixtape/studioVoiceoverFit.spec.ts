import { describe, expect, it } from 'vitest'
import {
  DEFAULT_INPUT_DUCK_DB,
  STUDIO_INPUT_LANE,
  readMixtapeSampleClips,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import { planVoiceoverAutoFit } from './studioVoiceoverFit'
import type { MixtapeTrack } from './types'

function makeTrack(
  id: string,
  mixOrder: number,
  overrides: Partial<MixtapeTrack> = {}
): MixtapeTrack {
  return {
    id,
    mixOrder,
    filePath: `D:/music/${id}.mp3`,
    originPath: `D:/music/${id}.mp3`,
    duration: '01:00',
    title: id,
    artist: 'Artist',
    bpm: 120,
    originalBpm: 120,
    ...overrides
  }
}

describe('studioVoiceoverFit', () => {
  it('promotes sample to input lane with ducking and ripple-pushes incoming tracks past voiceover end', () => {
    const trackA = makeTrack('a', 0)
    const trackB = makeTrack('b', 1)
    const trackC = makeTrack('c', 2)
    const voice: MixtapeSampleClip = {
      id: 'vo-1',
      trackId: '',
      externalSource: { filePath: 'D:/voice/intro.wav', durationSec: 12, label: 'Host Intro' },
      kind: 'full',
      sourceStartSec: 0,
      sourceEndSec: 12,
      startSec: 38,
      laneIndex: 0,
      followTrackId: 'b',
      followOffsetSec: -2,
      gainDb: 0
    }
    const laterFx: MixtapeSampleClip = {
      id: 'riser-1',
      trackId: '',
      externalSource: { filePath: 'D:/fx/riser.wav', durationSec: 4 },
      kind: 'full',
      sourceStartSec: 0,
      sourceEndSec: 4,
      startSec: 44,
      laneIndex: 1,
      gainDb: 0
    }

    const plan = planVoiceoverAutoFit({
      clipId: 'vo-1',
      rows: [
        { track: trackA, laneIndex: 0, startSec: 0 },
        { track: trackB, laneIndex: 1, startSec: 40 },
        { track: trackC, laneIndex: 0, startSec: 85 }
      ],
      clips: [voice, laterFx],
      rawClips: [voice, laterFx],
      durationOf: () => 60,
      snapSec: (sec) => Math.round(sec * 2) / 2
    })

    expect(plan).not.toBeNull()
    expect(plan!.promotedToInputLane).toBe(true)
    expect(plan!.duckDb).toBe(DEFAULT_INPUT_DUCK_DB)
    expect(plan!.pushedSec).toBe(10)
    expect(plan!.nextTrackId).toBe('b')
    expect(plan!.change.positions).toEqual([
      { id: 'b', before: 40, after: 50 },
      { id: 'c', before: 85, after: 95 }
    ])

    const updatedVoice = plan!.change.samples.find((s) => s.id === 'vo-1')?.after
    expect(updatedVoice).toBeDefined()
    expect(updatedVoice?.laneIndex).toBe(STUDIO_INPUT_LANE)
    expect(updatedVoice?.duckDb).toBe(DEFAULT_INPUT_DUCK_DB)
    expect(updatedVoice?.startSec).toBe(38)
    expect(updatedVoice?.followTrackId).toBeUndefined()
    expect(updatedVoice?.followOffsetSec).toBeUndefined()
    expect(readMixtapeSampleClips([updatedVoice])).toEqual([updatedVoice])

    const movedFx = plan!.change.samples.find((s) => s.id === 'riser-1')?.after
    expect(movedFx?.startSec).toBe(54)
  })

  it('aligns incoming track intro phrase under the tail of the voiceover without dead-air gaps', () => {
    const trackA = makeTrack('a', 0)
    const trackB = makeTrack('b', 1, {
      studioPhrases: [
        { kind: 'intro', variant: 1, startSec: 0, endSec: 8 },
        { kind: 'body', variant: 1, startSec: 8, endSec: 40 }
      ]
    })
    const voice: MixtapeSampleClip = {
      id: 'vo-2',
      trackId: '',
      externalSource: { filePath: 'D:/voice/talk.wav', durationSec: 12 },
      kind: 'full',
      sourceStartSec: 0,
      sourceEndSec: 12,
      startSec: 38,
      laneIndex: STUDIO_INPUT_LANE,
      duckDb: 9,
      gainDb: 0
    }

    const plan = planVoiceoverAutoFit({
      clipId: 'vo-2',
      rows: [
        { track: trackA, laneIndex: 0, startSec: 0 },
        { track: trackB, laneIndex: 1, startSec: 39 }
      ],
      clips: [voice],
      rawClips: [voice],
      durationOf: () => 60
    })

    expect(plan).not.toBeNull()
    // Voiceover ends at 50s; Track B has an 8s intro, so Track B starts at 42s (pushed +3s from 39s)
    expect(plan!.pushedSec).toBe(3)
    expect(plan!.change.positions).toEqual([{ id: 'b', before: 39, after: 42 }])
  })

  it('clamps incoming track push to outgoing track end so no dead-air silence is introduced', () => {
    const trackA = makeTrack('a', 0)
    const trackB = makeTrack('b', 1)
    const voice: MixtapeSampleClip = {
      id: 'vo-3',
      trackId: '',
      externalSource: { filePath: 'D:/voice/long.wav', durationSec: 20 },
      kind: 'full',
      sourceStartSec: 0,
      sourceEndSec: 20,
      startSec: 45,
      laneIndex: STUDIO_INPUT_LANE,
      duckDb: 9,
      gainDb: 0
    }

    const plan = planVoiceoverAutoFit({
      clipId: 'vo-3',
      rows: [
        { track: trackA, laneIndex: 0, startSec: 0 }, // ends at 60s
        { track: trackB, laneIndex: 1, startSec: 50 }
      ],
      clips: [voice],
      rawClips: [voice],
      durationOf: () => 60
    })

    expect(plan).not.toBeNull()
    // Voiceover ends at 65s, but Track A ends at 60s -> clamp Track B start to 59.75s (+9.75s)
    expect(plan!.change.positions).toEqual([{ id: 'b', before: 50, after: 59.75 }])
  })
})
