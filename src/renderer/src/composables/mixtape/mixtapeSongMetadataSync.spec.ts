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
