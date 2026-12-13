import { describe, expect, it } from 'vitest'
import { inspectTransitionOutgoingTail } from './studioTransitionTrim'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeTrack } from './types'

function makeTrack(
  id: string,
  volumeMuteSegments?: MixtapeTrack['volumeMuteSegments']
): MixtapeTrack {
  return {
    id,
    mixOrder: 1,
    filePath: `/music/${id}.wav`,
    title: id,
    artist: 'Tester',
    bpm: 120,
    originalBpm: 120,
    duration: '01:00',
    startSec: 0,
    laneIndex: 0,
    volumeMuteSegments
  } as MixtapeTrack
}

function makeRow(
  outgoing: MixtapeTrack,
  overlapStart: number,
  overlapEnd: number
): TransitionDirectoryRow {
  return {
    start: overlapStart,
    end: overlapEnd,
    items: [
      { track: outgoing, startSec: 0, laneIndex: 0, startX: 0, width: 100 },
      { track: makeTrack('in'), startSec: overlapStart, laneIndex: 1, startX: 50, width: 100 }
    ],
    bpms: [120, 120],
    keys: ['8A', '8A']
  } as unknown as TransitionDirectoryRow
}

describe('studioTransitionTrim', () => {
  it('returns null when outgoing track ends right at transition end', () => {
    const out = makeTrack('out')
    expect(inspectTransitionOutgoingTail(makeRow(out, 44, 60), () => 60)).toBeNull()
  })

  it('detects unmuted leftover outgoing tail and recognizes when muted', () => {
    const out = makeTrack('out')
    const state = inspectTransitionOutgoingTail(makeRow(out, 36, 48), () => 60)
    expect(state).toEqual({
      trackId: 'out',
      startSec: 48,
      endSec: 60,
      tailSec: 12,
      muted: false
    })

    const mutedOut = makeTrack('out', [{ startSec: 48, endSec: 60 }])
    const mutedState = inspectTransitionOutgoingTail(makeRow(mutedOut, 36, 48), () => 60)
    expect(mutedState?.muted).toBe(true)
  })
})
