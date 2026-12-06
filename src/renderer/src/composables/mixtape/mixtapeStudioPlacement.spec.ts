import { describe, expect, it } from 'vitest'
import {
  createSongBeatGridMapV2FromFixedGrid,
  normalizeSongBeatGridMapV2
} from '@shared/songBeatGridMapV2'
import { planMixtapeStudioPlacement } from './mixtapeStudioPlacement'
import { planStudioInitialTransitions } from './mixtapeStudioInitialTransitions'
import { sampleMixEnvelopeAtSec } from './gainEnvelope'
import {
  buildTrackRuntimeTempoSnapshot,
  serializeTrackRuntimeTempoSnapshot
} from './trackRuntimeTempoSnapshot'
import { createTrackTimeMapFromSnapshotPayload } from './trackTimeMapFactory'
import type { MixtapeTrack } from './types'

const tempo = {
  bpmEnvelope: [
    { sec: 0, bpm: 120 },
    { sec: 500, bpm: 120 }
  ],
  bpmEnvelopeDurationSec: 500
}
const song = (
  id: string,
  durationSec: number,
  fields: Partial<MixtapeTrack> = {}
): MixtapeTrack => ({
  id,
  title: id,
  mixOrder: 1,
  artist: '',
  duration: '',
  durationSec,
  filePath: id + '.wav',
  originPath: '',
  bpm: 120,
  originalBpm: 120,
  firstBeatMs: 250,
  beatGridMap:
    createSongBeatGridMapV2FromFixedGrid({
      bpm: 120,
      firstBeatMs: 250,
      downbeatBeatOffset: 0,
      source: 'manual'
    }) ?? undefined,
  ...fields
})
const plan = (tracks: MixtapeTrack[], protectedIds?: Set<string>) =>
  planMixtapeStudioPlacement({
    tracks,
    tempo,
    sourceDurationOf: (track) => track.durationSec ?? 0,
    protectedIds
  })

function seed(tracks: MixtapeTrack[]) {
  const layout = plan(tracks)
  return planStudioInitialTransitions({
    tracks: layout.tracks,
    entries: layout.persistedEntries,
    tempo,
    appendedIds: layout.appendedIds,
    protectedIds: new Set(),
    sourceDurationOf: (track) => track.durationSec ?? 0
  })
}

describe('Mixtape Studio initial in and out', () => {
  it('uses the ClubCraft Bass Swap for a new handoff and adds no stem automation', () => {
    const { tracks, entries } = seed([
      song('A', 150, { hotCues: [{ slot: 0, label: 'Mix Out', sec: 110 }] }),
      song('B', 145, { hotCues: [{ slot: 0, label: 'Mix In', sec: 4 }] })
    ])
    const [a, b] = tracks
    expect(b.startSec).toBe(109.75)
    expect(a.volumeEnvelope?.at(-1)?.gain).toBeLessThan(0.01)
    expect(b.volumeEnvelope?.[0].gain).toBeLessThan(0.01)
    expect(sampleMixEnvelopeAtSec('volume', b.volumeEnvelope!, 4)).toBeCloseTo(0.8)
    expect(sampleMixEnvelopeAtSec('low', b.lowEnvelope!, 7)).toBeLessThan(0.01)
    expect(sampleMixEnvelopeAtSec('low', b.lowEnvelope!, 8)).toBe(1)
    expect(tracks.every((track) => !track.vocalEnvelope && !track.bassEnvelope)).toBe(true)
    expect(entries.every((entry) => entry.initialAutomation?.volumeEnvelope)).toBe(true)
  })

  it('can seed a saved unedited tail on append while preserving a deliberately changed curve', () => {
    const [a, b] = seed([
      song('A', 150, { hotCues: [{ slot: 0, label: 'Mix Out', sec: 110 }] }),
      song('B', 145, {
        hotCues: [{ slot: 0, label: 'Mix Out', sec: 100 }]
      })
    ]).tracks
    const fresh = song('C', 150)
    const unedited = seed([a, b, fresh]).tracks[1]
    expect(unedited.studioSourceWindow?.endSec).toBe(116)
    expect(unedited.volumeEnvelope?.at(-1)?.gain).toBeLessThan(0.01)
    expect(sampleMixEnvelopeAtSec('volume', unedited.volumeEnvelope!, 4)).toBeCloseTo(0.8)

    const manual = {
      ...b,
      lowEnvelope: [
        { sec: 0, gain: 0.3 },
        { sec: 120, gain: 1 }
      ]
    }
    const protectedResult = seed([a, manual, fresh])
    expect(protectedResult.tracks[1]).toEqual(manual)
    expect(protectedResult.tracks[2].volumeEnvelope?.[0].gain).toBeLessThan(0.01)
  })

  it('aligns the next in-point to the outgoing mix-out and preserves absolute source positions', () => {
    const { tracks } = plan([
      song('A', 150, { hotCues: [{ slot: 0, label: 'Mix Out', sec: 110 }] }),
      song('B', 145, {
        memoryCues: [
          { comment: 'Mix In', sec: 4 },
          { comment: 'Mix Out', sec: 70 }
        ]
      }),
      song('C', 150)
    ])
    expect(tracks.map((track) => track.startSec)).toEqual([0, 109.75, 175.75])
    expect(tracks.map((track) => track.studioSourceWindow)).toEqual([
      { startSec: 0.25, endSec: 126 },
      { startSec: 4, endSec: 86 },
      { startSec: 0.25 }
    ])
    const snapshot = buildTrackRuntimeTempoSnapshot({
      track: tracks[1],
      sourceDurationSec: 145,
      previewClock: tempo
    })
    const reopened = createTrackTimeMapFromSnapshotPayload(
      serializeTrackRuntimeTempoSnapshot(snapshot)
    )
    expect(reopened.durationSec).toBe(82)
    expect(reopened.mapLocalToSource(0)).toBe(4)
    expect(reopened.mapLocalToSource(82)).toBe(86)
    expect(reopened.mapSourceToLocal(10)).toBe(6)
    expect(
      reopened
        .buildVisibleGridLines(150)
        .every(({ sourceSec }) => sourceSec >= 4 && sourceSec <= 86)
    ).toBe(true)
  })

  it('uses the FRKB outro and shortens the blend when the next drop is close', () => {
    const structure = (kind: 'outro' | 'drop', startSec: number) => ({
      formatVersion: 2 as const,
      algorithmVersion: 1,
      durationSec: 180,
      source: 'algorithmic' as const,
      beatGridSignature: 'test',
      sections: [
        {
          kind,
          startSec,
          endSec: startSec + 6,
          startDownbeatOrdinal: 0,
          endDownbeatOrdinal: 3,
          confidence: 1,
          energy: 0,
          low: 0,
          high: 0,
          novelty: 0
        }
      ]
    })
    const { tracks } = plan([
      song('A', 180, { studioSongStructure: structure('outro', 135) }),
      song('B', 180, { studioSongStructure: structure('drop', 7) })
    ])
    expect(tracks[1].startSec).toBe(134.75)
    expect(tracks[0].studioSourceWindow).toEqual({ startSec: 0.25, endSec: 143 })
  })

  it('starts at project zero and retains the source beat span under a variable source grid', () => {
    const result = planMixtapeStudioPlacement({
      tracks: [song('A', 150)],
      tempo: { ...tempo, gridPhaseOffsetSec: 0.25 },
      sourceDurationOf: (track) => track.durationSec ?? 0
    })
    expect(result.tracks[0].startSec).toBe(0)
    expect(result.gridPhaseOffsetSec).toBe(0)
    const beatGridMap = normalizeSongBeatGridMapV2(
      {
        version: 2,
        source: 'manual',
        clips: [
          { startSec: 0, anchorSec: 0, bpm: 120, downbeatBeatOffset: 0 },
          { startSec: 10, anchorSec: 10, bpm: 150, downbeatBeatOffset: 0 }
        ]
      },
      { allowSingleClip: true }
    )!
    const track = song('A', 20, {
      beatGridMap,
      startSec: 0,
      studioSourceWindow: { startSec: 8, endSec: 14 }
    })
    const snapshot = buildTrackRuntimeTempoSnapshot({
      track,
      sourceDurationSec: 20,
      previewClock: tempo
    })
    expect(snapshot.durationSec).toBe(7)
    expect(snapshot.timeMap.mapLocalToSource(3)).toBe(10.8)
    expect(snapshot.timeMap.mapSourceToLocal(14)).toBe(7)
  })

  it('keeps short excerpts useful and never overlaps two songs on one deck', () => {
    const { tracks } = plan([song('A', 15), song('B', 9), song('C', 18)])
    expect(tracks[0].studioSourceWindow?.endSec).toBeUndefined()
    expect(tracks[1].startSec).toBe(10.75)
    expect(tracks[2].startSec).toBeGreaterThanOrEqual(14.75)
  })

  it('only trims an unedited saved tail when a new track is appended', () => {
    const first = plan([song('A', 150, { hotCues: [{ slot: 0, label: 'Mix Out', sec: 96 }] })])
      .tracks[0]
    const saved = plan([first, song('B', 140)])
    expect(saved.tracks[0].startSec).toBe(0)
    expect(saved.tracks[0].studioSourceWindow?.endSec).toBe(112)
    expect(saved.persistedEntries[0].expectedStartSec).toBe(0)
    expect(saved.appendedIds).toEqual(new Set(['B']))
    expect(plan([first, song('B', 140)], new Set(['A'])).tracks[0]).toBe(first)
    const edited = { ...first, gainEnvelope: [{ sec: 2, gain: 0.8 }] }
    expect(plan([edited, song('B', 140)]).tracks[0]).toBe(edited)
  })
})
