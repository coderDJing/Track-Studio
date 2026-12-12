// pnpm exec vitest run studioVstOverview
import { expect, it } from 'vitest'
import type { MixtapeTrack } from './types'
import type { VstSlot } from '@shared/mixtapeVst'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { primaryVstLane, trackVstSpans, vstOccurrenceMap } from './studioVstOverview'
const slot: VstSlot = {
  uid: 'a'.repeat(32),
  id: 'effect',
  name: 'Gain',
  bypass: false,
  mix: 1,
  lanes: [
    { id: 12, points: [[0, 0.3]] },
    {
      id: -1,
      points: [
        [0, 1],
        [2.5, 1],
        [3, 0],
        [3.5, 1],
        [8, 1]
      ]
    }
  ]
}
const song: MixtapeTrack = {
  id: 'song',
  mixOrder: 1,
  title: 'Song',
  artist: '',
  duration: '01:00',
  filePath: 'song.wav',
  originPath: '',
  startSec: 0,
  bpm: 120,
  originalBpm: 120,
  gridBaseBpm: 120,
  studioVst: [slot]
}
it('locates a gesture instead of a constant parameter, carrying it across all loop occurrences', () => {
  expect(primaryVstLane(slot)).toBe(-1)
  const snap = buildTrackRuntimeTempoSnapshot({
    track: { ...song, loopSegment: { startSec: 2, endSec: 4, repeatCount: 2 } },
    sourceDurationSec: 60
  })
  const clock = vstOccurrenceMap(snap, 7)
  expect(clock.mapSourceToLocal(2.5)).toBeCloseTo(6.5)
  expect(clock.mapSourceToLocal(3.5)).toBeCloseTo(7.5)
  expect(clock.mapLocalToSource(7.5)).toBeCloseTo(3.5)
  expect(clock.mapSourceToLocal(5)).toBeCloseTo(9)
  expect(
    trackVstSpans(
      { ...song, loopSegment: { startSec: 2, endSec: 4, repeatCount: 2 } },
      10,
      64,
      60
    )[0].spans
  ).toEqual([
    { start: 12.5, end: 13.5 },
    { start: 14.5, end: 15.5 },
    { start: 16.5, end: 17.5 }
  ])
})
it('prefers explicit blocks over motion, applies tempo and clips the mix out edge', () => {
  const changed = { ...song, bpm: 60, studioVst: [{ ...slot, range: { start: 5, end: 10 } }] }
  const [row] = trackVstSpans(changed, 100, 17, 60)
  expect(row.spans[0].start).toBeCloseTo(110)
  expect(row.spans[0].end).toBe(117)
})
it('retains bypassed, static and trimmed inserts in the deck menu without fabricating a timeline block', () => {
  const changed = {
    ...song,
    studioSourceWindow: { startSec: 4, endSec: 12 },
    studioVst: [
      slot,
      { ...slot, id: 'flat', lanes: [] },
      { ...slot, id: 'off', bypass: true, range: { start: 5, end: 8 } }
    ]
  }
  const rows = trackVstSpans(changed, 20, 8, 60)
  expect(rows.map((row) => row.spans)).toEqual([[], [], [{ start: 21, end: 24 }]])
  expect(rows.map((row) => row.index)).toEqual([0, 1, 2])
})
