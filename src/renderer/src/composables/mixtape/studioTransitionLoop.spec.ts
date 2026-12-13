import { describe, expect, it } from 'vitest'
import {
  findTransitionSideLoop,
  planTrackQuickLoopAtLocalSec,
  planTransitionLoopToggle
} from './studioTransitionLoop'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeTrack } from './types'

function makeTrack(id: string, bpm = 120): MixtapeTrack {
  return {
    id,
    mixOrder: 1,
    filePath: `/music/${id}.wav`,
    title: id,
    artist: 'Tester',
    bpm,
    originalBpm: bpm,
    firstBeatMs: 0,
    duration: '01:00',
    startSec: 0,
    laneIndex: 0
  } as MixtapeTrack
}

function makeRow(
  outgoing: MixtapeTrack,
  outStart: number,
  incoming: MixtapeTrack,
  inStart: number,
  overlapStart: number,
  overlapEnd: number
): TransitionDirectoryRow {
  return {
    start: overlapStart,
    end: overlapEnd,
    items: [
      { track: outgoing, startSec: outStart, laneIndex: 0, startX: 0, width: 100 },
      { track: incoming, startSec: inStart, laneIndex: 1, startX: 50, width: 100 }
    ],
    bpms: [120, 120],
    keys: ['8A', '8A']
  } as unknown as TransitionDirectoryRow
}

describe('studioTransitionLoop', () => {
  it('creates a 4-bar Loop Out segment on outgoing track and toggles it off cleanly', () => {
    const outTrack = makeTrack('out', 120)
    const inTrack = makeTrack('in', 120)
    const row = makeRow(outTrack, 0, inTrack, 44, 44, 60)

    const addPlan = planTransitionLoopToggle({
      row,
      side: 'outgoing',
      bars: 4,
      sourceDurationOf: () => 60
    })
    expect(addPlan).not.toBeNull()
    expect(addPlan?.added).toBe(true)
    expect(addPlan?.after).toHaveLength(1)
    expect(addPlan!.after[0].endSec - addPlan!.after[0].startSec).toBeCloseTo(8, 1)
    expect(addPlan!.after[0].repeatCount).toBe(1)

    outTrack.loopSegments = addPlan!.after
    expect(findTransitionSideLoop(row, 'outgoing', () => 60)).not.toBeNull()

    const removePlan = planTransitionLoopToggle({
      row,
      side: 'outgoing',
      bars: 4,
      sourceDurationOf: () => 60
    })
    expect(removePlan?.added).toBe(false)
    expect(removePlan?.after).toHaveLength(0)
  })

  it('creates a 4-bar Loop In segment at incoming track start', () => {
    const outTrack = makeTrack('out', 120)
    const inTrack = makeTrack('in', 120)
    const row = makeRow(outTrack, 0, inTrack, 44, 44, 60)

    const addPlan = planTransitionLoopToggle({
      row,
      side: 'incoming',
      bars: 4,
      sourceDurationOf: () => 60
    })
    expect(addPlan?.added).toBe(true)
    expect(addPlan!.after[0].startSec).toBeCloseTo(0, 1)
    expect(addPlan!.after[0].endSec).toBeCloseTo(8, 1)
  })

  it('inserts beat-aligned 4/8/16-bar quick loop at local playhead and rejects overlaps', () => {
    const track = makeTrack('t1', 120)
    const plan = planTrackQuickLoopAtLocalSec({
      track,
      targetLocalSec: 16,
      bars: 8,
      sourceDurationSec: 120
    })
    expect(plan).not.toBeNull()
    expect(plan!.after).toHaveLength(1)
    expect(plan!.after[0].endSec - plan!.after[0].startSec).toBeCloseTo(16, 1)

    track.loopSegments = plan!.after
    const overlapping = planTrackQuickLoopAtLocalSec({
      track,
      targetLocalSec: 18,
      bars: 4,
      sourceDurationSec: 120
    })
    expect(overlapping).toBeNull()
  })
})
