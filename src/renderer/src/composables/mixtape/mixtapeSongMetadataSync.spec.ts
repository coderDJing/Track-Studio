import {
  structureAlgorithmVersion,
  structureFormatVersion
} from '@shared/songStructureEngine/projection'
import { describe, expect, it, vi } from 'vitest'
import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import { createMixtapeSongMetadataSync } from './mixtapeSongMetadataSync'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import type { MixtapeRawItem } from './types'

const setup = (studio = false) => {
  const item = {
    id: 'track',
    filePath: '/music/track.mp3',
    infoJson: '{}',
    canonicalGrid: {
      beatGridMap: createSongBeatGridMapV2FromFixedGrid({
        bpm: 128,
        firstBeatMs: 25,
        downbeatBeatOffset: 0,
        source: 'manual'
      })
    }
  }
  const tracks = { value: [parseSnapshot(item, 0, 'Unknown')] }
  const mixtapeRawItems = { value: [item] as Array<MixtapeRawItem & { infoJson: string }> }
  const refresh = vi.fn()
  const handlers = createMixtapeSongMetadataSync({
    studio,
    tracks,
    mixtapeRawItems,
    normalizeMixtapeFilePath: (value) => (typeof value === 'string' ? value : ''),
    normalizeBpm: (value) => Number(value) || null,
    normalizeFirstBeatMs: Number,
    normalizeDownbeatBeatOffset: Number,
    refreshMixtapeTrackDerivedUi: refresh
  })
  return { tracks, mixtapeRawItems, refresh, ...handlers }
}

describe('Mixtape live cue updates', () => {
  it('updates both cue kinds in place and persists the in-memory snapshot without reloading the timeline', () => {
    const s = setup(),
      array = s.tracks.value,
      original = s.tracks.value[0]
    s.handleSongHotCuesUpdated(null, {
      filePath: original.filePath,
      hotCues: [{ slot: 0, sec: 12 }]
    })
    s.handleSongMemoryCuesUpdated(null, { filePath: original.filePath, memoryCues: [{ sec: 20 }] })
    expect(s.tracks.value).toBe(array)
    expect(s.tracks.value[0]).toBe(original)
    expect(original.hotCues).toMatchObject([{ slot: 0, sec: 12 }])
    expect(original.memoryCues).toMatchObject([{ sec: 20 }])
    expect(JSON.parse(s.mixtapeRawItems.value[0].infoJson)).toMatchObject({
      hotCues: [{ sec: 12 }],
      memoryCues: [{ sec: 20 }]
    })
    expect(s.refresh).not.toHaveBeenCalled()
  })

  it('makes no assignments for duplicate/unrelated updates and removes deleted cues', () => {
    const s = setup(),
      filePath = s.tracks.value[0].filePath
    const update = { filePath, hotCues: [{ slot: 0, sec: 12 }] }
    s.handleSongHotCuesUpdated(null, update)
    const cues = s.tracks.value[0].hotCues,
      raw = s.mixtapeRawItems.value
    s.handleSongHotCuesUpdated(null, update)
    s.handleSongHotCuesUpdated(null, { ...update, filePath: '/other.mp3' })
    expect(s.tracks.value[0].hotCues).toBe(cues)
    expect(s.mixtapeRawItems.value).toBe(raw)
    s.handleSongHotCuesUpdated(null, { filePath, hotCues: [] })
    expect(s.tracks.value[0].hotCues).toEqual([])
  })
})

const analysis = (signature: string, offset = 0) => ({
  formatVersion: structureFormatVersion,
  algorithmVersion: structureAlgorithmVersion,
  source: 'algorithmic',
  durationSec: 16,
  beatGridSignature: signature,
  tempoHundredths: 12800,
  endBeat: 33,
  mood: 'high',
  input: {
    fileSize: 4000,
    fileMtimeMs: 9,
    beatGridSignature: signature,
    trackTempoHundredths: null,
    timeBasisOffsetMs: offset
  },
  sections: [
    {
      kind: 'lift',
      label: 'lift',
      variant: 0,
      theme: 1,
      startBeat: 1,
      endBeat: 33,
      startSec: 0,
      endSec: 16,
      startDownbeatOrdinal: 0,
      endDownbeatOrdinal: 8,
      fill: false,
      transitionBeat: 0,
      fillStartSec: null,
      drivingPulse: true,
      rhythmicVariation: false,
      risingTexture: false,
      landmarks: []
    }
  ]
})

describe('Mixtape live structure analysis', () => {
  it('updates the open track and snapshot in place, ignoring stale, omitted-on-another-grid and duplicate results', () => {
    const s = setup(true),
      track = s.tracks.value[0],
      raw = s.mixtapeRawItems.value[0]
    track.timeBasisOffsetMs = 11
    const filePath = track.filePath
    const songStructure = analysis(track.beatGridMap!.signature, 11)
    s.handleSongStructureUpdated(null, { filePath, songStructure })
    const applied = track.studioSongStructure
    expect(applied?.sections[0].kind).toBe('lift')
    expect(raw.studioSongStructure).toBe(applied)
    s.handleSongStructureUpdated(null, { filePath, songStructure: structuredClone(songStructure) })
    s.handleSongStructureUpdated(null, { filePath, songStructure: analysis('wrong', 11) })
    s.handleSongStructureUpdated(null, {
      filePath,
      songStructure: analysis(track.beatGridMap!.signature, 10)
    })
    const omitted = {
      formatVersion: structureFormatVersion,
      algorithmVersion: structureAlgorithmVersion,
      input: songStructure.input,
      status: 'omitted',
      reason: 'insufficient-data'
    }
    s.handleSongStructureUpdated(null, {
      filePath,
      songStructure: null,
      structureAttempt: { ...omitted, input: { ...omitted.input, timeBasisOffsetMs: 12 } }
    })
    expect(track.studioSongStructure).toBe(applied)
    s.handleSongStructureUpdated(null, { filePath, songStructure: null, structureAttempt: omitted })
    expect(track.studioSongStructure).toBeUndefined()
    expect(raw.studioSongStructure).toBeUndefined()
    expect(s.tracks.value[0]).toBe(track)
    expect(s.refresh).not.toHaveBeenCalled()
  })
  it('keeps new library phrases independent from the pinned project and evicts the pending analysis with its grid', () => {
    const s = setup(true),
      track = s.tracks.value[0]
    const filePath = track.filePath
    const beatGridMap = createSongBeatGridMapV2FromFixedGrid({
      bpm: 124,
      firstBeatMs: 15,
      downbeatBeatOffset: 0,
      source: 'analysis'
    })!
    s.handleSongGridUpdated(null, { filePath, beatGridMap })
    s.handleSongStructureUpdated(null, { filePath, songStructure: analysis(beatGridMap.signature) })
    expect(s.mixtapeRawItems.value[0].availableStructure?.sections[0].kind).toBe('lift')
    expect(track.studioSongStructure).toBeUndefined()
    s.handleSongGridUpdated(null, { filePath, beatGridMap: track.beatGridMap })
    expect(s.mixtapeRawItems.value[0].availableStructure).toBeUndefined()
  })
})

describe('Mixtape Studio grid updates', () => {
  it('offers a changed library grid while keeping the active project track and cached layout', () => {
    const state = setup(true)
    const track = state.tracks.value[0]
    const next = {
      filePath: track.filePath,
      beatGridMap: createSongBeatGridMapV2FromFixedGrid({
        bpm: 128,
        firstBeatMs: 125,
        downbeatBeatOffset: 0,
        source: 'manual'
      })
    }
    state.handleSongGridUpdated(null, next)
    const items = state.mixtapeRawItems.value
    expect(items[0].availableGrid?.beatGridMap).toEqual(next.beatGridMap)
    expect(state.tracks.value[0]).toBe(track)
    expect(track.firstBeatMs).toBe(25)
    expect(state.refresh).not.toHaveBeenCalled()
    state.handleSongGridBatchUpdated(null, [next])
    expect(state.mixtapeRawItems.value).toBe(items)
    state.handleSongGridUpdated(null, { filePath: track.filePath, beatGridMap: track.beatGridMap })
    expect(state.mixtapeRawItems.value[0].availableGrid).toBeUndefined()
  })
})
