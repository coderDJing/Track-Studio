import { describe, expect, it } from 'vitest'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeTrack } from './types'
import {
  collectUnmutedTransitionTrimTargets,
  inspectTransitionIncomingIntro,
  inspectTransitionOutgoingTail
} from './studioTransitionTrim'

function makeTrack(id: string, volumeMuteSegments?: MixtapeTrack['volumeMuteSegments']) {
  return {
    id,
    title: id,
    filePath: `/audio/${id}.mp3`,
    mixOrder: 0,
    bpm: 120,
    duration: '03:00',
    volumeMuteSegments
  } as MixtapeTrack
}

function makeRow(
  outTrack: MixtapeTrack,
  inTrack: MixtapeTrack,
  opts?: { outStart?: number; inStart?: number; start?: number; end?: number }
): TransitionDirectoryRow {
  return {
    id: 'tr-1',
    key: 'tr-1',
    index: 0,
    start: opts?.start ?? 150,
    end: opts?.end ?? 166,
    label: 'A → B',
    bpms: [120, 120],
    keys: ['8A', '8A'],
    items: [
      { track: outTrack, laneIndex: 0, startSec: opts?.outStart ?? 0, endSec: 180 },
      { track: inTrack, laneIndex: 1, startSec: opts?.inStart ?? 150, endSec: 330 }
    ]
  } as unknown as TransitionDirectoryRow
}

describe('studioTransitionTrim', () => {
  it('detects outgoing audio tail after transition end and reports mute state', () => {
    const out = makeTrack('a')
    const incoming = makeTrack('b')
    const row = makeRow(out, incoming)
    const state = inspectTransitionOutgoingTail(row, () => 180)
    expect(state).toEqual({
      trackId: 'a',
      startSec: 166,
      endSec: 180,
      tailSec: 14,
      muted: false
    })

    const mutedOut = makeTrack('a', [{ startSec: 166, endSec: 180 }])
    const mutedState = inspectTransitionOutgoingTail(makeRow(mutedOut, incoming), () => 180)
    expect(mutedState?.muted).toBe(true)
  })

  it('returns null when outgoing track ends at transition end', () => {
    const row = makeRow(makeTrack('a'), makeTrack('b'), { start: 164, end: 180 })
    expect(inspectTransitionOutgoingTail(row, () => 180)).toBeNull()
  })

  it('detects incoming audio intro before transition start and collects batch unmuted targets', () => {
    const out = makeTrack('a')
    const incoming = makeTrack('b')
    const row = makeRow(out, incoming, { outStart: 0, inStart: 140, start: 150, end: 166 })
    const intro = inspectTransitionIncomingIntro(row, () => 180)
    expect(intro).toEqual({
      trackId: 'b',
      startSec: 0,
      endSec: 10,
      tailSec: 10,
      muted: false
    })

    const batch = collectUnmutedTransitionTrimTargets([row], () => 180)
    expect(batch).toHaveLength(2)
    expect(batch.map((t) => `${t.trackId}:${t.startSec}-${t.endSec}`)).toEqual([
      'a:166-180',
      'b:0-10'
    ])
  })
})
