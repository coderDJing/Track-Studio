import { describe, expect, it } from 'vitest'
import { buildStudioTempoPlan } from './mixtapeStudioTempo'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import type { MixtapeProjectBpmEnvelopeSnapshot, MixtapeTrack } from './types'

const track = (id: string, bpm: number, startSec: number, durationSec: number): MixtapeTrack => ({
  ...parseSnapshot({ id, filePath: `/music/${id}.wav` }, 0, ''),
  bpm,
  originalBpm: bpm,
  gridBaseBpm: bpm,
  startSec,
  durationSec
})
const duration = (song: MixtapeTrack) => song.durationSec ?? 0

describe('Studio project tempo generation', () => {
  it('holds the first half of the overlap and glides to the incoming BPM in the second half', () => {
    const songs = [track('out', 120, 0, 24), track('in', 144, 14, 20)]
    const before = {
      bpmEnvelope: [
        { sec: 0, bpm: 120 },
        { sec: 38, bpm: 120 }
      ],
      bpmEnvelopeDurationSec: 38
    }
    const plan = buildStudioTempoPlan({
      before,
      tracks: songs,
      sourceDurationOf: duration,
      preset: { mode: 'glide' }
    })!
    expect(plan.snapshot.bpmEnvelope.slice(1, 4)).toMatchObject([
      { sec: 14, bpm: 120 },
      { sec: 19, bpm: 120 },
      { sec: 23.5455, bpm: 144 }
    ])
    const grid = createMixtapeMasterGrid({ points: plan.snapshot.bpmEnvelope, fallbackBpm: 120 })
    expect(grid.mapSecToBeats(plan.entries[1].startSec)).toBeCloseTo(28, 3)
    expect(grid.mapSecToBeats(23.5455)).toBeCloseTo(48, 3)
  })

  it('extends an authored segment without moving the saved notes or existing track starts', () => {
    const songs = [track('out', 120, 0, 24), track('in', 144, 14, 20), track('new', 124, 27, 16)]
    const before: MixtapeProjectBpmEnvelopeSnapshot = {
      bpmEnvelope: [
        { sec: 0, bpm: 120, source: 'auto' },
        { sec: 17, bpm: 127, source: 'manual' },
        { sec: 30, bpm: 120, source: 'auto' }
      ],
      bpmEnvelopeDurationSec: 30,
      gridPhaseOffsetSec: 0.1
    }
    const plan = buildStudioTempoPlan({
      before,
      tracks: songs,
      sourceDurationOf: duration,
      preset: { mode: 'fixed', bpm: 120 },
      appendedIds: new Set(['new'])
    })!
    expect(plan.snapshot.bpmEnvelope.slice(0, 3)).toEqual(before.bpmEnvelope)
    expect(plan.snapshot.gridPhaseOffsetSec).toBe(0.1)
    expect(plan.snapshot.bpmEnvelopeDurationSec).toBeGreaterThan(30)
    expect(plan.entries).toEqual([{ itemId: 'new', startSec: 27 }])
  })
})
