import { afterEach, describe, expect, it } from 'vitest'
import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import { buildMixtapeCueOverlapPlan } from './mixtapeCueOverlap'
import {
  applyMixtapeGlobalTempoSnapshot,
  readMixtapeGlobalTempoSnapshot,
  resetMixtapeGlobalTempoState
} from './mixtapeGlobalTempoState'
import type { MixtapeTrack } from './types'
import { buildMixtapeTrackCueMarkers } from './mixtapeTrackCueMarkers'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { planMixtapeStudioPlacement } from './mixtapeStudioPlacement'
import { planStudioInitialTransitions } from './mixtapeStudioInitialTransitions'
import { sampleMixEnvelopeAtSec } from './gainEnvelope'

const track = (id: string, bpm = 120, overrides: Partial<MixtapeTrack> = {}): MixtapeTrack => ({
  id,
  title: id,
  mixOrder: Number(id),
  filePath: `/${id}.mp3`,
  artist: '',
  originPath: '',
  duration: '02:00',
  startSec: 0,
  originalBpm: bpm,
  gridBaseBpm: bpm,
  bpm,
  beatGridMap:
    createSongBeatGridMapV2FromFixedGrid({
      bpm,
      firstBeatMs: 0,
      downbeatBeatOffset: 0,
      source: 'analysis'
    }) ?? undefined,
  hotCues: [
    { slot: 0, sec: 10 },
    { slot: 1, sec: 90 }
  ],
  ...overrides
})
const plan = (tracks: MixtapeTrack[], bpm = 120) =>
  buildMixtapeCueOverlapPlan({
    tracks,
    settings: { startCue: 0, endCue: 1, bpm },
    resolveSourceDuration: () => 120
  })
afterEach(() => resetMixtapeGlobalTempoState())

describe('manual Hot Cue overlap planning', () => {
  it('aligns the actual aiSet second/third grids when the incoming start Cue is missing', () => {
    const makeTrack = (id: string, bpm: number, anchorMs: number, endCueSec: number) =>
      track(id, bpm, {
        timeBasisOffsetMs: 23.021,
        beatGridMap:
          createSongBeatGridMapV2FromFixedGrid({
            bpm,
            firstBeatMs: anchorMs,
            downbeatBeatOffset: 0,
            source: 'analysis'
          }) ?? undefined,
        hotCues: [{ slot: 1, sec: endCueSec }]
      })
    const tracks = [makeTrack('2', 124, 25.771, 154.864), makeTrack('3', 125, 7.521, 138.248)]
    const result = buildMixtapeCueOverlapPlan({
      tracks,
      settings: { startCue: 0, endCue: 1, bpm: 126 },
      resolveSourceDuration: () => 200
    })
    expect(result.valid).toBe(true)
    expect(result.rows[1].inSec).toBeLessThan(0)
    applyMixtapeGlobalTempoSnapshot({
      playlistId: 'mix',
      source: 'user',
      snapshot: result.snapshot
    })
    const maps = tracks.map((item, index) =>
      buildTrackRuntimeTempoSnapshot({
        track: { ...item, bpm: 126, startSec: result.rows[index].startSec },
        sourceDurationSec: 200,
        zoom: 99
      })
    )
    // Compare rendered beat positions throughout the overlap, not only Cue timestamps.
    for (const beat of [1, 8, 32]) {
      const expected = result.rows[0].startSec + result.rows[0].outSec + (beat * 60) / 126
      for (let index = 0; index < maps.length; index++) {
        const positions = maps[index].visibleGridLines.map(
          (line) => result.rows[index].startSec + line.sec
        )
        expect(Math.min(...positions.map((sec) => Math.abs(sec - expected)))).toBeLessThan(0.0002)
      }
    }
  })
  it('aligns outgoing and incoming cues at the same global time after unifying BPM', () => {
    const result = plan([track('1'), track('2', 60), track('3', 180)])
    expect(result.valid).toBe(true)
    expect(result.rows.map((row) => row.startSec)).toEqual([0, 85, 115])
    expect(result.rows.map((row) => row.durationSec)).toEqual([120, 60, 180])
    result.rows.slice(1).forEach((row, index) => {
      const previous = result.rows[index]
      expect(row.startSec + row.inSec).toBeCloseTo(previous.startSec + previous.outSec, 3)
    })
    expect(result.snapshot.bpmEnvelope.map((point) => point.bpm)).toEqual([120, 120])
  })

  it('snaps off-grid Cues to the nearest beat before positioning tracks', () => {
    const result = plan([
      track('1', 120, {
        hotCues: [
          { slot: 0, sec: 10.12 },
          { slot: 1, sec: 90.18 }
        ]
      }),
      track('2', 120, {
        hotCues: [
          { slot: 0, sec: 10.21 },
          { slot: 1, sec: 90.13 }
        ]
      })
    ])
    expect(result.valid).toBe(true)
    expect(result.rows.map((row) => [row.inSec, row.outSec])).toEqual([
      [10, 90],
      [10, 90]
    ])
    expect(result.rows[1].startSec).toBe(80)
  })

  it('uses project order and preserves the first track start', () => {
    const result = plan([track('3'), track('1', 120, { startSec: 12 }), track('2')])
    expect(result.rows.map((row) => row.id)).toEqual(['1', '2', '3'])
    expect(result.rows.map((row) => row.startSec)).toEqual([12, 92, 172])
  })

  it('aligns the nearest rendered beat lines after applying the plan', () => {
    const tracks = [
      track('1', 126, { timeBasisOffsetMs: 50 }),
      track('2', 130, {
        timeBasisOffsetMs: 50,
        hotCues: [
          { slot: 0, sec: 10, source: 'rekordbox' },
          { slot: 1, sec: 90 }
        ]
      })
    ]
    const result = plan(tracks, 128)
    applyMixtapeGlobalTempoSnapshot({
      playlistId: 'mix',
      source: 'user',
      snapshot: result.snapshot
    })
    const positioned = tracks.map((item, index) => ({
      ...item,
      bpm: 128,
      startSec: result.rows[index].startSec
    }))
    const markers = positioned.map((item) =>
      buildMixtapeTrackCueMarkers({ track: item, sourceDurationSec: 120, pxPerSec: 10 })
    )
    const outgoing = markers[0].find((marker) => marker.hotCue?.slot === 1)
    const incoming = markers[1].find((marker) => marker.hotCue?.slot === 0)
    expect(outgoing).toBeDefined()
    expect(incoming).toBeDefined()
    const snap = (index: number, sec: number) =>
      buildTrackRuntimeTempoSnapshot({
        track: positioned[index],
        sourceDurationSec: 120
      }).timeMap.snapLocalSec(sec, Number.POSITIVE_INFINITY)
    expect(positioned[0].startSec + snap(0, outgoing?.localSec || 0)).toBeCloseTo(
      positioned[1].startSec + snap(1, incoming?.localSec || 0),
      3
    )
  })

  it('uses track boundaries and reports missing selected cues just like SET duration', () => {
    const result = plan([track('1', 120, { hotCues: [] }), track('2', 120, { hotCues: [] })])
    expect(result.valid).toBe(true)
    expect(result.missingStartCount).toBe(2)
    expect(result.missingEndCount).toBe(2)
    expect(result.rows.map((row) => row.startSec)).toEqual([0, 120])
  })

  it('accepts explicit start/end boundaries and rejects invalid selections', () => {
    const build = (startCue: 'start' | number, endCue: 'end' | number) =>
      buildMixtapeCueOverlapPlan({
        tracks: [track('1'), track('2')],
        settings: { startCue, endCue, bpm: 120 },
        resolveSourceDuration: () => 120
      })
    expect(build('start', 'end').rows.map((row) => row.startSec)).toEqual([0, 120])
    expect(build(0, 0).valid).toBe(false)
    expect(plan([track('1'), track('2')], 0).valid).toBe(false)
    expect(plan([track('1')]).valid).toBe(false)
  })

  it('rejects reversed cues, missing grid, unknown duration, and negative timeline placement', () => {
    expect(
      plan([
        track('1', 120, {
          hotCues: [
            { slot: 0, sec: 100 },
            { slot: 1, sec: 10 }
          ]
        }),
        track('2')
      ]).rows[0].error
    ).toBe('cueOrder')
    expect(plan([track('1', 120, { beatGridMap: undefined }), track('2')]).rows[0].error).toBe(
      'grid'
    )
    expect(
      buildMixtapeCueOverlapPlan({
        tracks: [track('1'), track('2')],
        settings: { startCue: 0, endCue: 1, bpm: 120 },
        resolveSourceDuration: () => 0
      }).valid
    ).toBe(false)
    const result = plan([
      track('1', 120, {
        hotCues: [
          { slot: 0, sec: 0 },
          { slot: 1, sec: 5 }
        ]
      }),
      track('2', 120, {
        hotCues: [
          { slot: 0, sec: 100 },
          { slot: 1, sec: 110 }
        ]
      })
    ])
    expect(result.rows[1].error).toBe('negativeStart')
    expect(result.valid).toBe(false)
  })

  it('uses the final occurrence of the outgoing Cue in a repeated Loop', () => {
    const result = plan([
      track('1', 120, {
        hotCues: [
          { slot: 0, sec: 1 },
          { slot: 1, sec: 3 }
        ],
        loopSegment: { startSec: 2, endSec: 4, repeatCount: 2 }
      }),
      track('2', 120, {
        hotCues: [
          { slot: 0, sec: 1 },
          { slot: 1, sec: 90 }
        ]
      })
    ])
    expect(result.rows[0].outSec).toBe(7)
    expect(result.rows[1].startSec).toBe(6)
  })

  it('aligns both outer Cues while preserving locked positions, loops and the tempo ramp', () => {
    const clock = {
      bpmEnvelope: [
        { sec: 0, bpm: 120 },
        { sec: 130, bpm: 134 },
        { sec: 280, bpm: 112 }
      ],
      bpmEnvelopeDurationSec: 280,
      gridPhaseOffsetSec: 0.02
    }
    applyMixtapeGlobalTempoSnapshot({ playlistId: 'mix', source: 'user', snapshot: clock })
    const songs = [
      track('1'),
      track('2', 120, {
        startSec: 100,
        positionLockIds: ['pair'],
        loopSegment: { startSec: 2, endSec: 4, repeatCount: 2 },
        hotCues: [{ slot: 0, sec: 10 }]
      }),
      track('3', 120, {
        startSec: 185,
        positionLockIds: ['pair'],
        hotCues: [{ slot: 1, sec: 90 }]
      }),
      track('4', 120, { startSec: 335 })
    ]
    const before = JSON.stringify(songs),
      result = plan(songs, 155)
    expect(result.rows.map((r) => r.error)).toEqual([null, null, null, null])
    expect(result.valid).toBe(true)
    expect(result.snapshot).toMatchObject(clock)
    expect(result.rows.slice(1, 3).map((r) => r.startSec)).toEqual([100, 185])
    expect(result.missingStartCount + result.missingEndCount).toBe(0)
    for (const i of [1, 3]) {
      const prev = result.rows[i - 1],
        next = result.rows[i]
      expect(Math.abs(prev.startSec + prev.outSec - next.startSec - next.inSec)).toBeLessThan(
        0.00021
      )
    }
    expect(JSON.stringify(songs)).toBe(before)
  })
  it('keeps a third audible song inside a lock and rejects moving another into the handoff', () => {
    applyMixtapeGlobalTempoSnapshot({
      playlistId: 'mix',
      source: 'user',
      snapshot: {
        bpmEnvelope: [
          { sec: 0, bpm: 120 },
          { sec: 300, bpm: 120 }
        ],
        bpmEnvelopeDurationSec: 300
      }
    })
    const songs = [
      track('1', 120, { positionLockIds: ['pair'] }),
      track('2', 120, { startSec: 80, positionLockIds: ['pair'] }),
      track('3', 120, { startSec: 110 }),
      track('4', 120, { startSec: 300 })
    ]
    expect(plan(songs).rows.map((r) => r.startSec)).toEqual([0, 80, 110, 190])
    songs[3].hotCues = [
      { slot: 0, sec: 88 },
      { slot: 1, sec: 90 }
    ]
    const result = plan(songs)
    expect(result.rows[3].error).toBe('lockedConflict')
    expect(result.valid).toBe(false)
    expect(plan(songs.slice(0, 3)).unchanged).toBe(true)
  })

  it('does not change the live BPM curve or track metadata while building a preview', () => {
    applyMixtapeGlobalTempoSnapshot({
      playlistId: 'mix',
      source: 'user',
      snapshot: {
        bpmEnvelope: [
          { sec: 0, bpm: 90 },
          { sec: 300, bpm: 140 }
        ],
        bpmEnvelopeDurationSec: 300
      }
    })
    const tracks = [track('1'), track('2')]
    const before = JSON.stringify(tracks),
      tempoBefore = readMixtapeGlobalTempoSnapshot()
    plan(tracks, 128)
    expect(JSON.stringify(tracks)).toBe(before)
    expect(readMixtapeGlobalTempoSnapshot()).toEqual(tempoBefore)
  })

  it('uncrops Studio source windows to reach outer Hot Cues and regenerates initial Bass Swap curves', () => {
    const studioTempo = {
      bpmEnvelope: [
        { sec: 0, bpm: 120 },
        { sec: 360, bpm: 120 }
      ],
      bpmEnvelopeDurationSec: 360,
      gridPhaseOffsetSec: 0
    }
    const rawTracks = [
      track('1', 120, {
        startSec: undefined,
        durationSec: 180,
        firstBeatMs: 500,
        beatGridMap:
          createSongBeatGridMapV2FromFixedGrid({
            bpm: 120,
            firstBeatMs: 500,
            downbeatBeatOffset: 0,
            source: 'analysis'
          }) ?? undefined,
        hotCues: [
          { slot: 0, sec: 16.5 },
          { slot: 1, sec: 150.5 }
        ]
      }),
      track('2', 120, {
        startSec: undefined,
        durationSec: 180,
        firstBeatMs: 500,
        beatGridMap:
          createSongBeatGridMapV2FromFixedGrid({
            bpm: 120,
            firstBeatMs: 500,
            downbeatBeatOffset: 0,
            source: 'analysis'
          }) ?? undefined,
        hotCues: [
          { slot: 0, sec: 20.5 },
          { slot: 1, sec: 160.5 }
        ]
      })
    ]
    const placement = planMixtapeStudioPlacement({
      tracks: rawTracks,
      tempo: studioTempo,
      sourceDurationOf: () => 180
    })
    const seeded = planStudioInitialTransitions({
      tracks: placement.tracks,
      entries: placement.persistedEntries,
      tempo: studioTempo,
      appendedIds: placement.appendedIds,
      protectedIds: new Set(),
      sourceDurationOf: () => 180
    }).tracks
    // Studio auto-cropped Track 1 tail before Hot Cue B (150.5 s) and faded volume to silence at its old tail.
    expect(seeded[0].studioSourceWindow?.endSec).toBeLessThan(150)
    expect(seeded[0].volumeEnvelope?.at(-1)?.gain).toBeLessThan(0.01)

    const result = buildMixtapeCueOverlapPlan({
      tracks: seeded,
      settings: { startCue: 0, endCue: 1, bpm: 120 },
      resolveSourceDuration: () => 180,
      studio: true
    })
    expect(result.valid).toBe(true)
    expect(result.rows[0].outSec).toBe(150.5)
    expect(result.rows[1].inSec).toBe(20.5)
    expect(result.rows[1].startSec).toBe(130)
    expect(result.snapshot.studioTempo).toEqual({ mode: 'fixed', bpm: 120 })
    const [firstEntry, secondEntry] = result.snapshot.entries
    expect(firstEntry.studioSourceWindow).toBeNull()
    expect(secondEntry.studioSourceWindow).toBeNull()
    // Outgoing volume stays at full gain until the new overlap begins at 130 s, then fades to 0 at 180 s.
    const nextOutgoingVolume = firstEntry.initialAutomation?.volumeEnvelope?.after ?? []
    expect(sampleMixEnvelopeAtSec('volume', nextOutgoingVolume, 129)).toBe(1)
    expect(sampleMixEnvelopeAtSec('volume', nextOutgoingVolume, 180)).toBeLessThan(0.01)
    const nextIncomingLow = secondEntry.initialAutomation?.lowEnvelope?.after ?? []
    expect(sampleMixEnvelopeAtSec('low', nextIncomingLow, 10)).toBeLessThan(0.05)
    expect(sampleMixEnvelopeAtSec('low', nextIncomingLow, 40)).toBe(1)
  })

  it('preserves user-edited Studio curves while clearing stale auto-generated fade-outs on uncrop', () => {
    const customLow = [
      { sec: 0, gain: 0.4 },
      { sec: 90, gain: 1 }
    ]
    const autoVolume = [
      { sec: 0, gain: 1 },
      { sec: 80, gain: 1 },
      { sec: 112, gain: 0.0001 }
    ]
    const tracks = [
      track('1', 120, {
        studioSourceWindow: { startSec: 0.5, endSec: 112.5 },
        lowEnvelope: customLow,
        volumeEnvelope: autoVolume,
        studioInitialEnvelopeKeys: {
          lowEnvelope: JSON.stringify([{ sec: 0, gain: 1 }]),
          volumeEnvelope: JSON.stringify(autoVolume)
        },
        hotCues: [
          { slot: 0, sec: 10 },
          { slot: 1, sec: 140 }
        ]
      }),
      track('2', 120, {
        studioSourceWindow: { startSec: 0.5 },
        hotCues: [
          { slot: 0, sec: 10 },
          { slot: 1, sec: 140 }
        ]
      })
    ]
    const result = buildMixtapeCueOverlapPlan({
      tracks,
      settings: { startCue: 0, endCue: 1, bpm: 120 },
      resolveSourceDuration: () => 180,
      studio: true
    })
    expect(result.valid).toBe(true)
    const [firstEntry] = result.snapshot.entries
    expect(firstEntry.studioSourceWindow).toEqual({ startSec: 0.5 })
    expect(firstEntry.initialAutomation?.lowEnvelope).toBeUndefined()
    expect(firstEntry.initialAutomation?.volumeEnvelope).toEqual({
      before: autoVolume,
      after: [],
      afterKey: null
    })
  })
})
