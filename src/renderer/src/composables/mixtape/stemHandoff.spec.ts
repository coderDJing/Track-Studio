import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import { resolveStemSwapTarget } from './stemSwapPreset'
import { findStemHandoffs } from './stemHandoff'
import { buildStemEnvelopeBySegments } from './gainEnvelopeStemSegments'
import { createMixtapeGainEnvelopeEditor } from './useGainEnvelopeEditor'
import {
  MIXTAPE_STEM_SEGMENT_PARAMS,
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  sampleMixEnvelopeAtSec
} from './gainEnvelope'
import type { MixtapeTrack, MixtapeWaveformStemId } from './types'

function track(id: string, startSec: number, open: boolean): MixtapeTrack {
  const cut = 9 - startSec
  const muted = open ? [0, cut] : [cut, 16]
  return {
    id,
    title: id,
    artist: '',
    duration: '00:16',
    filePath: '',
    originPath: '',
    mixOrder: 1,
    startSec,
    bpm: 120,
    originalBpm: 120,
    beatGridMap:
      createSongBeatGridMapV2FromFixedGrid({
        bpm: 120,
        firstBeatMs: 0,
        downbeatBeatOffset: 0,
        source: 'analysis'
      }) ?? undefined,
    bassEnvelope: buildStemEnvelopeBySegments(
      'bass',
      16,
      Array.from({ length: muted[1] - muted[0] }, (_, i) => ({
        startSec: muted[0] + i,
        endSec: muted[0] + i + 1
      }))
    )
  }
}
const layout = (tracks: MixtapeTrack[]) =>
  tracks.map((track, laneIndex) => ({
    track,
    startSec: track.startSec!,
    startX: track.startSec! * 50,
    width: 800,
    laneIndex
  }))
afterEach(() => vi.unstubAllGlobals())

describe('linked stem handoff', () => {
  it('moves both local cuts four beats, persists the pair and travels through history as one edit', async () => {
    const invoke = vi.fn(
      async (_channel: string, payload: { entries: { itemId: string }[]; requireAll: boolean }) => {
        // Electron serializes the payload before dispatch, including unchanged envelope points.
        structuredClone(payload)
        return { updated: 2 }
      }
    )
    vi.stubGlobal(
      'window',
      Object.assign(new EventTarget(), { electron: { ipcRenderer: { invoke } } })
    )
    const tracks = ref([track('A', 1, false), track('B', 5, true)])
    const editor = createMixtapeGainEnvelopeEditor({
      tracks,
      renderZoomLevel: ref(5),
      resolveActiveParam: () => 'bass',
      isEditable: () => true,
      isSegmentSelectionMode: () => true,
      resolveTrackDurationSeconds: () => 16,
      resolveTrackSourceDurationSeconds: () => 16,
      resolveTrackFirstBeatSeconds: () => 0
    })
    const pairs = () => findStemHandoffs('bass', layout(tracks.value), () => 16)
    const original = tracks.value.map((track) => track.bassEnvelope!.map((point) => ({ ...point })))
    const [pair] = pairs()
    expect(pair.outgoing.time).toBe(9)
    expect(editor.stemHandoffBeats(pair)).toContain(11)
    await editor.commitStemHandoff(pair, 11)
    expect(pairs()[0].incoming.time).toBe(11)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke.mock.calls[0][1].entries.map((e: { itemId: string }) => e.itemId)).toEqual([
      'A',
      'B'
    ])
    for (const sec of [9.1, 10, 10.99, 11.01, 14]) {
      const values = tracks.value.map(
        (t) => sampleMixEnvelopeAtSec('bass', t.bassEnvelope, sec - t.startSec!) > 0.5
      )
      expect(values).toEqual([sec < 11, sec > 11])
    }
    expect(invoke.mock.calls[0][1].requireAll).toBe(true)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    invoke.mockRejectedValueOnce(new Error('MIXTAPE_GAIN_ITEMS_CHANGED'))
    editor.undoLastMixParamChange()
    await vi.waitFor(() => expect(error).toHaveBeenCalled())
    error.mockRestore()
    expect(pairs()[0].outgoing.time).toBe(11)
    expect(editor.canUndoMixParam.value).toBe(true)
    editor.undoLastMixParamChange()
    await vi.waitFor(() => expect(pairs()[0].outgoing.time).toBe(9))
    expect(tracks.value.map((t) => t.bassEnvelope)).toEqual(original)
    editor.redoLastMixParamChange()
    await vi.waitFor(() => expect(pairs()[0].outgoing.time).toBe(11))
    expect(pairs()[0].outgoing.time).toBe(11)
    await editor.commitStemHandoff(pair, 13) // stale handle
    expect(pairs()[0].outgoing.time).toBe(11)
    editor.cleanupGainEnvelopeEditor()
  })
  it.each(MIXTAPE_STEM_SEGMENT_PARAMS)(
    'creates, moves, undoes and redoes a %s swap independently',
    async (stem) => {
      const invoke = vi.fn(async (_channel, payload) => {
        structuredClone(payload)
        return { updated: 2 }
      })
      vi.stubGlobal(
        'window',
        Object.assign(new EventTarget(), { electron: { ipcRenderer: { invoke } } })
      )
      const tracks = ref([track('A', 1, false), track('B', 5, true)])
      const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[stem]
      let activeStem: MixtapeWaveformStemId = stem
      const a = tracks.value[0],
        b = tracks.value[1]
      a[field] = [
        { sec: 0, gain: 0.4 },
        { sec: 4, gain: 0.8 },
        { sec: 16, gain: 1 }
      ]
      b[field] = [
        { sec: 0, gain: 1 },
        { sec: 12, gain: 1 },
        { sec: 12, gain: 0.3 },
        { sec: 16, gain: 0.65 }
      ]
      const siblingValues = () =>
        tracks.value.map((t) =>
          MIXTAPE_STEM_SEGMENT_PARAMS.filter((key) => key !== stem).map(
            (key) => t[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[key]]
          )
        )
      const siblingsBefore = JSON.stringify(siblingValues())
      const original = [a, b].map((t) => t[field]!.map((p) => ({ ...p })))
      const editor = createMixtapeGainEnvelopeEditor({
        tracks,
        renderZoomLevel: ref(1),
        resolveActiveParam: () => activeStem,
        isEditable: () => true,
        isSegmentSelectionMode: () => true,
        resolveTrackDurationSeconds: () => 16,
        resolveTrackSourceDurationSeconds: () => 16,
        resolveTrackFirstBeatSeconds: () => 0
      })
      const items = layout(tracks.value)
      const target = resolveStemSwapTarget(items, 'B', 8.94, () => 16, editor.trackBeatTimes)!
      expect(target.beat).toBe(9)
      expect(findStemHandoffs(stem, items, () => 16)).toHaveLength(0)
      await editor.createStemHandoff(stem, target)
      const [pair] = findStemHandoffs(stem, items, () => 16)
      expect([pair.outgoing.time, pair.incoming.time]).toEqual([9, 9])
      for (const sec of [5.1, 8.99, 9.01, 16.99]) {
        expect(
          [a, b].map((t) => sampleMixEnvelopeAtSec(stem, t[field], sec - t.startSec!) > 0.5)
        ).toEqual([sec < 9, sec > 9])
      }
      for (const [index, time] of [
        [0, 3.9],
        [1, 12.1]
      ]) {
        expect(sampleMixEnvelopeAtSec(stem, tracks.value[index][field], time)).toBeCloseTo(
          sampleMixEnvelopeAtSec(stem, original[index], time),
          6
        )
      }
      expect(invoke).toHaveBeenCalledTimes(1)
      expect(invoke.mock.calls[0][1].param).toBe(stem)
      activeStem = stem === 'bass' ? 'vocal' : 'bass'
      editor.undoLastMixParamChange()
      await vi.waitFor(() => expect([a[field], b[field]]).toEqual(original))
      editor.redoLastMixParamChange()
      await vi.waitFor(() => expect(findStemHandoffs(stem, items, () => 16)).toHaveLength(1))
      activeStem = stem
      await editor.commitStemHandoff(findStemHandoffs(stem, items, () => 16)[0], 11)
      expect(findStemHandoffs(stem, items, () => 16)[0].outgoing.time).toBe(11)
      expect(JSON.stringify(siblingValues())).toEqual(siblingsBefore)
      expect(invoke.mock.calls.every(([, payload]) => payload.param === stem)).toBe(true)
      editor.cleanupGainEnvelopeEditor()
    }
  )
  it('only offers a beat inside an unambiguous two-track overlap', () => {
    const items = layout([track('A', 1, false), track('B', 5, true), track('C', 12, false)])
    const target = (time: number, beats = [6, 9, 12, 15]) =>
      resolveStemSwapTarget(
        items,
        'A',
        time,
        () => 16,
        () => beats
      )
    expect(target(2)).toBeNull()
    expect(target(13)).toBeNull()
    expect(target(8, [5, 12])).toBeNull()
    expect(target(8)).toMatchObject({ start: 5, end: 12, beat: 9 })
  })

  it.each(MIXTAPE_STEM_SEGMENT_PARAMS)(
    'keeps a %s transfer in effect outside the audition phrase',
    async (stem) => {
      const invoke = vi.fn(async () => ({ updated: 2 }))
      vi.stubGlobal(
        'window',
        Object.assign(new EventTarget(), { electron: { ipcRenderer: { invoke } } })
      )
      const tracks = ref([track('A', 1, false), track('B', 5, true)])
      const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[stem]
      const [a, b] = tracks.value
      const flat = () => [
        { sec: 0, gain: 1 },
        { sec: 16, gain: 1 }
      ]
      a[field] = flat()
      b[field] = flat()
      const editor = createMixtapeGainEnvelopeEditor({
        tracks,
        renderZoomLevel: ref(1),
        resolveActiveParam: () => stem,
        isEditable: () => true,
        isSegmentSelectionMode: () => true,
        resolveTrackDurationSeconds: () => 16,
        resolveTrackSourceDurationSeconds: () => 16,
        resolveTrackFirstBeatSeconds: () => 0
      })
      const items = layout(tracks.value)
      const range = { start: 7, end: 13, overlap: { start: 5, end: 17 } }
      const pair = { ...range, outgoing: 'A', incoming: 'B', pivot: 10, fadeStart: 8, fadeEnd: 12 }
      const levelsAt = (sec: number) =>
        [a, b].map((t) => sampleMixEnvelopeAtSec(stem, t[field], sec - t.startSec!))
      const undo = async () => {
        editor.undoLastMixParamChange()
        await vi.waitFor(() => expect([a[field], b[field]]).toEqual([flat(), flat()]))
      }
      for (const style of ['crossfade', 'twoBars', 'cut'] as const) {
        await editor.applyLaneStyle(stem, style, pair, items)
        expect(levelsAt(6)).toEqual([1, 0.0001])
        expect(levelsAt(16)).toEqual([0.0001, 1])
        if (style === 'twoBars') {
          expect(levelsAt(8)).toEqual([1, 0.0001])
          expect(levelsAt(12)).toEqual([0.0001, 1])
        }
        await undo()
      }
      await editor.createStemHandoff(
        stem,
        { ...range, outgoing: items[0], incoming: items[1], beat: 10 },
        true
      )
      expect(levelsAt(9.9999)).toEqual([1, 0.0001])
      expect(levelsAt(10.0001)).toEqual([0.0001, 1])
      expect(levelsAt(16)).toEqual([0.0001, 1])
      await undo()
      expect(invoke).toHaveBeenCalledTimes(8)
      editor.cleanupGainEnvelopeEditor()
    }
  )
  it('leaves unmatched, ambiguous and same-direction cuts independent', () => {
    const a = track('A', 1, false),
      b = track('B', 5, true)
    const pairs = (...tracks: MixtapeTrack[]) => findStemHandoffs('bass', layout(tracks), () => 16)
    expect(pairs(a, track('C', 7, false))).toEqual([])
    expect(pairs(a, b, track('C', 7, true))).toEqual([])
    b.startSec = 5.1
    expect(pairs(a, b)).toEqual([])
  })
  it('limits a drag before a neighbouring change of gain', () => {
    const a = track('A', 1, false),
      b = track('B', 5, true)
    b.bassEnvelope!.splice(-1, 0, { sec: 7, gain: 1 }, { sec: 8, gain: 0.7 })
    const [pair] = findStemHandoffs('bass', layout([a, b]), () => 16)
    expect(pair.max).toBeLessThan(12)
    expect(pair.max).toBeGreaterThan(11)
  })
})
