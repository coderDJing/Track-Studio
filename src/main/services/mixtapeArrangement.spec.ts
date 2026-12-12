import { arrangementTempoKey, arrangementLayoutKey } from '../../shared/mixtapeArrangement'
import { setStudioTransitionEffects } from '../mixtapeStudioTransitionFxDb'
import { applyMixtapeStudioEdit } from '../mixtapeStudioEditsDb'
import { reverseStudioEdit, type StudioEdit } from '../../shared/mixtapeStudioEdits'
import { orderMixtapeFromLibrary } from '../../renderer/src/composables/mixtape/orderMixtapeFromLibrary'
import { commitStudioLibraryOrder } from './mixtapeStudioLibraryOrder'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { initLibraryDb, closeLibraryDb, getLibraryDb } from '../libraryDb'
import store from '../store'
import { appendMixtapeItems, listMixtapeItems } from '../mixtapeDb'
import {
  accessStudioMarkers,
  accessMixtapeStudioSampleMutes,
  accessMixtapeSampleClips,
  getMixtapeProjectBpmEnvelope,
  upsertMixtapeProjectBpmEnvelope
} from '../mixtapeProjectTempoDb'
import { createSongBeatGridMapV2FromFixedGrid } from '../../shared/songBeatGridMapV2'
import type { MashupTrackEdit } from '../../shared/mixtapeMashupTrack'
import { setMixtapePositionLock } from '../mixtapePositionLockDb'
import { applyMixtapeArrangement, saveMixtapeTempoEdit } from './mixtapeArrangement'
import type { MixtapeArrangementRequest } from '../../shared/mixtapeArrangement'
import { studioInitialEnvelopeKey } from '../../shared/mixtapeStudioInitialAutomation'
import { studioHarmonize } from '../../renderer/src/composables/mixtape/studioHarmonize'
import { defaultMixSettings } from '../../renderer/src/composables/mixtape/studioMixPoints'
import { harmonicTimelinePlan } from '../../renderer/src/composables/mixtape/harmonicTimelinePlan'
import { createMixtapeMasterGrid } from '../../renderer/src/composables/mixtape/mixtapeMasterGrid'
import { parseSnapshot } from '../../renderer/src/composables/mixtape/mixtapeTrackSnapshot'
import { reverseArrangementChange } from '../../renderer/src/composables/mixtape/arrangementMove'

vi.mock('./libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: vi.fn() }))
const previousRoot = store.databaseDir
let root = ''
let request: MixtapeArrangementRequest

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-arrangement-'))
  await fs.mkdir(path.join(root, 'library'))
  store.databaseDir = root
  const db = initLibraryDb(root)
  if (!db) throw new Error('database unavailable')
  db.prepare(
    "INSERT INTO library_nodes(uuid,parent_uuid,dir_name,node_type) VALUES('mix',NULL,'Mix','mixtapeList')"
  ).run()
  const files = [path.join(root, '1.mp3'), path.join(root, '2.mp3')]
  await Promise.all(files.map((file) => fs.writeFile(file, Buffer.from('audio'))))
  const inserted = appendMixtapeItems(
    'mix',
    files.map((filePath, index) => ({
      filePath,
      info: {
        title: `Song ${index + 1}`,
        startSec: index * 120,
        hotCues: [{ slot: 0, sec: 10 }],
        gainEnvelope: [
          { sec: 0, gain: 0.5 },
          { sec: 120, gain: 1 }
        ],
        loopSegment: { startSec: 2, endSec: 4, repeatCount: 1 }
      }
    }))
  )
  expect(inserted.inserted).toBe(2)
  const rows = listMixtapeItems('mix')
  upsertMixtapeProjectBpmEnvelope('mix', {
    bpmEnvelope: [
      { sec: 0, bpm: 100 },
      { sec: 300, bpm: 140 }
    ],
    bpmEnvelopeDurationSec: 300,
    gridPhaseOffsetSec: 0.05
  })
  request = {
    playlistId: 'mix',
    entries: rows.map((row, index) => ({ itemId: row.id, startSec: index * 80 })),
    bpmEnvelope: [
      { sec: 0, bpm: 128, source: 'auto' },
      { sec: 80, bpm: 128, source: 'manual' },
      { sec: 200, bpm: 128 }
    ],
    bpmEnvelopeDurationSec: 200,
    gridPhaseOffsetSec: 0
  }
})
afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previousRoot
  await fs.rm(root, { recursive: true, force: true })
})

describe('atomic Mixtape arrangement persistence', () => {
  it('retains an upper sample lane and its own mute across project reads', () => {
    getLibraryDb()!
      .prepare(
        "UPDATE mixtape_projects SET info_json=json_set(info_json,'$.editor','studio') WHERE playlist_uuid='mix'"
      )
      .run()
    const clip = {
      id: 'last',
      trackId: listMixtapeItems('mix')[0].id,
      kind: 'full',
      sourceStartSec: 0,
      sourceEndSec: 3,
      startSec: 10,
      gainDb: 0,
      laneIndex: 9
    }
    accessMixtapeSampleClips({ playlistId: 'mix', before: [], after: [clip] })
    accessMixtapeStudioSampleMutes('mix', { lane: 9, muted: true })
    accessMixtapeStudioSampleMutes('mix', { lane: 0, muted: true })
    expect(accessMixtapeStudioSampleMutes('mix')).toEqual([0, 9])
    expect(accessMixtapeSampleClips({ playlistId: 'mix' })).toEqual([clip])
    expect(() => accessMixtapeStudioSampleMutes('mix', { lane: 11, muted: true })).toThrow(
      'MIXTAPE_SAMPLE_LANE_INVALID'
    )
    expect(accessMixtapeStudioSampleMutes('mix', { lane: 9, muted: false })).toEqual([0])
  })
  it('persists markers independently across edits, rejects stale renames and reloads the same tempo', () => {
    const first = { id: 'a', sec: 16, name: 'Intro' },
      other = { id: 'b', sec: 8, name: 'Cue' }
    const tempo = getMixtapeProjectBpmEnvelope('mix')
    accessStudioMarkers('mix', { before: null, after: first })
    accessStudioMarkers('mix', { before: null, after: other })
    const renamed = { ...first, name: 'Break', color: 'green' as const }
    const stale = { ...renamed, color: 'blue' as const }
    expect(accessStudioMarkers('mix', { before: first, after: renamed })).toEqual([other, renamed])
    expect(() => accessStudioMarkers('mix', { before: stale, after: null })).toThrow('CHANGED')
    expect(() => accessStudioMarkers('mix', { before: first, after: null })).toThrow('CHANGED')
    closeLibraryDb()
    expect(initLibraryDb(root)).toBeTruthy()
    expect(accessStudioMarkers('mix')).toEqual([other, renamed])
    expect(accessStudioMarkers('mix', { before: renamed, after: first })).toEqual([other, first])
    expect(getMixtapeProjectBpmEnvelope('mix')).toEqual(tempo)
  })
  it.each([false, true])(
    'applies a home-window reorder to the arrangement, including first placement (%s)',
    async (unplaced) => {
      const db = getLibraryDb()!
      db.prepare(
        "UPDATE mixtape_projects SET info_json=json_set(info_json,'$.editor','studio') WHERE playlist_uuid='mix'"
      ).run()
      const original = listMixtapeItems('mix')
      const [a, b] = original.map((item) => item.id)
      for (const [i, item] of original.entries()) {
        const info = {
          ...JSON.parse(item.infoJson || '{}'),
          durationSec: 120,
          bpm: 120,
          originalBpm: 120,
          laneIndex: i
        }
        delete info.loopSegment
        if (unplaced) delete info.startSec
        else info.startSec = i * 96
        db.prepare('UPDATE mixtape_items SET info_json=? WHERE id=?').run(
          JSON.stringify(info),
          item.id
        )
      }
      const baseline = listMixtapeItems('mix')
      const invoke = vi.fn(async (channel, req) => {
        if (channel === 'mixtape:list')
          return { items: listMixtapeItems('mix'), laneCount: 2, studio: true }
        if (channel === 'mixtape:project:get-bpm-envelope')
          return getMixtapeProjectBpmEnvelope('mix')
        if (channel === 'mixtape:sample-clips')
          return req.setup
            ? commitStudioLibraryOrder(req, req.setup)
            : accessMixtapeSampleClips(req)
        throw Error(channel)
      })
      vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
      try {
        await expect(orderMixtapeFromLibrary('mix', [b, a], [a, b], [b])).rejects.toThrow('CHANGED')
        expect(listMixtapeItems('mix')).toEqual(baseline)
        await orderMixtapeFromLibrary('mix', [a, b], [b, a], [b])
        closeLibraryDb()
        expect(initLibraryDb(root)).toBeTruthy()
        const rows = listMixtapeItems('mix')
        expect(rows.map((r) => r.id)).toEqual([b, a])
        expect(JSON.parse(rows[0].infoJson!).startSec).toBeLessThan(
          JSON.parse(rows[1].infoJson!).startSec
        )
        expect(rows.map((r) => JSON.parse(r.infoJson!).hotCues)).toEqual(
          baseline.reverse().map((r) => JSON.parse(r.infoJson!).hotCues)
        )
      } finally {
        vi.unstubAllGlobals()
      }
    }
  )

  it('persists starts and BPM together and retains cues, envelopes, and Loop metadata', async () => {
    const before = listMixtapeItems('mix').map((item) => JSON.parse(item.infoJson || '{}'))
    const result = await applyMixtapeArrangement(request)
    expect(result.updated).toBe(2)
    const after = listMixtapeItems('mix').map((item) => JSON.parse(item.infoJson || '{}'))
    expect(after.map((info) => info.startSec)).toEqual([0, 80])
    after.forEach((info, index) => {
      expect(info.hotCues).toEqual(before[index].hotCues)
      expect(info.gainEnvelope).toEqual(before[index].gainEnvelope)
      expect(info.loopSegment).toEqual(before[index].loopSegment)
    })
    expect(getMixtapeProjectBpmEnvelope('mix').bpmEnvelope).toEqual(request.bpmEnvelope)
  })

  it('saves an edit that changes only the point source and loads it after reopening the database', () => {
    const saved = getMixtapeProjectBpmEnvelope('mix')
    saved.bpmEnvelope[0].source = 'manual'
    expect(upsertMixtapeProjectBpmEnvelope('mix', saved).updated).toBe(1)
    closeLibraryDb()
    expect(initLibraryDb(root)).toBeTruthy()
    expect(getMixtapeProjectBpmEnvelope('mix')).toEqual(saved)
    expect(upsertMixtapeProjectBpmEnvelope('mix', saved).updated).toBe(0)
  })

  it('commits tempo-only and single-track edits and preserves a downward BPM step on reload', () => {
    const entries = [request.entries[1]]
    const bpmEnvelope = [
      { sec: 0, bpm: 128 },
      { sec: 80, bpm: 128 },
      { sec: 80, bpm: 110 },
      { sec: 200, bpm: 110 }
    ]
    saveMixtapeTempoEdit({ ...request, entries: [], bpmEnvelope })
    saveMixtapeTempoEdit({ ...request, entries, bpmEnvelope })
    closeLibraryDb()
    expect(initLibraryDb(root)).toBeTruthy()
    expect(getMixtapeProjectBpmEnvelope('mix').bpmEnvelope).toEqual(bpmEnvelope)
    expect(
      listMixtapeItems('mix').map((item) => JSON.parse(item.infoJson || '{}').startSec)
    ).toEqual([0, 80])
  })

  it('rolls back moved tracks when saving the BPM curve fails', () => {
    const before = listMixtapeItems('mix')
    const tempo = getMixtapeProjectBpmEnvelope('mix')
    getLibraryDb()?.exec(`CREATE TRIGGER fail_tempo BEFORE UPDATE ON mixtape_projects
      BEGIN SELECT RAISE(ABORT, 'tempo write failed'); END`)
    expect(() => saveMixtapeTempoEdit(request)).toThrow('tempo write failed')
    expect(listMixtapeItems('mix')).toEqual(before)
    expect(getMixtapeProjectBpmEnvelope('mix')).toEqual(tempo)
  })

  it('rejects a moved or missing item without applying the rest of the edit', () => {
    const before = listMixtapeItems('mix')
    const tempo = getMixtapeProjectBpmEnvelope('mix')
    expect(() =>
      saveMixtapeTempoEdit({
        ...request,
        entries: [request.entries[1], { itemId: 'absent', startSec: 80 }]
      })
    ).toThrow('CHANGED')
    expect(listMixtapeItems('mix')).toEqual(before)
    expect(getMixtapeProjectBpmEnvelope('mix')).toEqual(tempo)
  })

  it('persists source bounds and the initial start with the BPM curve on a new Studio track', () => {
    const db = getLibraryDb()!
    db.prepare(
      "UPDATE mixtape_projects SET info_json = json_set(info_json, '$.editor', 'studio') WHERE playlist_uuid = ?"
    ).run('mix')
    db.prepare(
      "UPDATE mixtape_items SET info_json = json_remove(info_json, '$.startSec') WHERE id = ?"
    ).run(request.entries[1].itemId)
    const window = { startSec: 4, endSec: 20 }
    const placement = {
      ...request,
      entries: [{ ...request.entries[1], expectedStartSec: null, studioSourceWindow: window }]
    }
    expect(saveMixtapeTempoEdit(placement).updated).toBe(1)
    const rows = listMixtapeItems('mix')
    const stored = JSON.parse(rows[1].infoJson || '{}')
    expect(stored.studioSourceWindow).toEqual(window)
    expect(stored.startSec).toBe(80)
    expect(stored.hotCues).toEqual([{ slot: 0, sec: 10 }])
    expect(() => saveMixtapeTempoEdit(placement)).toThrow('CHANGED')
    expect(listMixtapeItems('mix')).toEqual(rows)
  })

  it('commits initial envelopes with placement and rolls back on an edited outgoing envelope', () => {
    const db = getLibraryDb()!
    const [outgoing, incoming] = request.entries
    db.prepare(
      "UPDATE mixtape_projects SET info_json = json_set(info_json, '$.editor', 'studio') WHERE playlist_uuid = ?"
    ).run('mix')
    const write = db.prepare('UPDATE mixtape_items SET info_json=? WHERE id=?')
    write.run(JSON.stringify({ startSec: 0, studioSourceWindow: { startSec: 0 } }), outgoing.itemId)
    write.run('{}', incoming.itemId)
    const result = [
      { sec: 0, gain: 1 },
      { sec: 100, gain: 0.0001 }
    ]
    const placement: MixtapeArrangementRequest = {
      ...request,
      entries: [
        { ...incoming, expectedStartSec: null, studioSourceWindow: { startSec: 0 } },
        {
          ...outgoing,
          expectedStartSec: 0,
          initialFx: {
            incomingId: incoming.itemId,
            before: null,
            after: {
              effect: 'filter',
              range: {
                start: 0,
                end: 1,
                curve: [
                  { at: 0, amount: -0.52 },
                  { at: 1, amount: 0 }
                ]
              }
            }
          },
          initialAutomation: { volumeEnvelope: { before: [], after: result } }
        }
      ]
    }
    write.run(
      JSON.stringify({ startSec: 0, volumeEnvelope: [{ sec: 0, gain: 0.7 }] }),
      outgoing.itemId
    )
    const edited = listMixtapeItems('mix')
    const beforeTempo = getMixtapeProjectBpmEnvelope('mix')
    expect(() => saveMixtapeTempoEdit(placement)).toThrow('CHANGED')
    expect(listMixtapeItems('mix')).toEqual(edited)
    expect(getMixtapeProjectBpmEnvelope('mix')).toEqual(beforeTempo)

    write.run(JSON.stringify({ startSec: 0, studioSourceWindow: { startSec: 0 } }), outgoing.itemId)
    expect(saveMixtapeTempoEdit(placement).updated).toBe(2)
    const [storedOutgoing, storedIncoming] = listMixtapeItems('mix').map((row) =>
      JSON.parse(row.infoJson!)
    )
    expect(storedOutgoing.studioTransitionFx[incoming.itemId]).toEqual(['filter'])
    expect(storedOutgoing.studioTransitionFxRanges[incoming.itemId].filter.curve[0].amount).toBe(
      -0.52
    )
    expect(storedOutgoing.volumeEnvelope).toEqual(result)
    expect(storedOutgoing.studioInitialEnvelopeKeys.volumeEnvelope).toBe(
      studioInitialEnvelopeKey(result)
    )
    expect(storedIncoming.startSec).toBe(incoming.startSec)
  })

  it('commits one harmonize edit, rolls back a stale tail, and restores the previous windows and curves', () => {
    const db = getLibraryDb()!
    db.prepare(
      "UPDATE mixtape_projects SET info_json=json_set(info_json,'$.editor','studio') WHERE playlist_uuid='mix'"
    ).run()
    const write = db.prepare('UPDATE mixtape_items SET info_json=? WHERE id=?')
    const ids = listMixtapeItems('mix').map((t) => t.id)
    ids.forEach((id, i) =>
      write.run(
        JSON.stringify({ startSec: i * 144, bpm: 120, originalBpm: 120, durationSec: 160 }),
        id
      )
    )
    const tempo = {
      bpmEnvelope: [
        { sec: 0, bpm: 120 },
        { sec: 360, bpm: 120 }
      ],
      bpmEnvelopeDurationSec: 360,
      gridPhaseOffsetSec: 0
    }
    upsertMixtapeProjectBpmEnvelope('mix', tempo)
    const tracks = listMixtapeItems('mix').map((row, i) => parseSnapshot(row, i, 'Track'))
    const layout = tracks.map((track, i) => ({
      track,
      startSec: i * 144,
      laneIndex: i,
      startX: i * 144,
      width: 160
    }))
    const proposal = harmonicTimelinePlan(
      layout,
      2,
      'manual',
      createMixtapeMasterGrid({ points: tempo.bpmEnvelope, fallbackBpm: 120 }),
      () => 160,
      [...ids].reverse()
    )
    const result = studioHarmonize(proposal, {
      sync: false,
      tracks,
      tempo,
      settings: { ...defaultMixSettings, bars: 4 },
      resolveSourceDuration: () => 160
    })
    expect(result?.plan?.changed).toBe(true)
    expect(result?.mix.rows[1].join?.bars).toBe(4)
    const change = { ...result!.plan!.change, orderClock: { before: tempo, after: tempo } }
    const save = (patch: typeof proposal.change) =>
      accessMixtapeSampleClips({ playlistId: 'mix', before: [], after: [], ...patch })
    const before = listMixtapeItems('mix')
    const last = before[0]
    write.run(
      JSON.stringify({ ...JSON.parse(last.infoJson!), studioSourceWindow: { startSec: 3 } }),
      last.id
    )
    const pairs = () => getMixtapeProjectBpmEnvelope('mix').freeTempoPairs ?? []
    const expectedPairs = [{ outgoing: ids[1], incoming: ids[0] }]
    const stale = listMixtapeItems('mix')
    expect(() => save(change)).toThrow('CHANGED')
    expect(listMixtapeItems('mix')).toEqual(stale)
    expect(pairs()).toEqual([])
    write.run(last.infoJson, last.id)
    expect(() => save({ ...change, tempoPairs: { before: expectedPairs, after: [] } })).toThrow(
      'CHANGED'
    )
    save(change)
    closeLibraryDb()
    expect(initLibraryDb(root)).toBeTruthy()
    expect(pairs()).toEqual(expectedPairs)
    const read = () =>
      listMixtapeItems('mix').map((r) => ({ id: r.id, ...JSON.parse(r.infoJson!) }))
    const after = read()
    expect(after.map((t) => t.id)).toEqual([...ids].reverse())
    expect(after[0].studioSourceWindow).toBeDefined()
    expect(after[0].volumeEnvelope).toEqual(result!.tracks![0].volumeEnvelope)
    expect(after[1].startSec).toBe(result!.plan!.rows[1].at)
    save(reverseArrangementChange(change))
    expect(pairs()).toEqual([])
    expect(read().map((t) => [t.id, t.startSec, t.studioSourceWindow, t.volumeEnvelope])).toEqual(
      ids.map((id, i) => [id, i * 144, undefined, undefined])
    )
    save(change)
    expect(pairs()).toEqual(expectedPairs)
    expect(read().map((t) => t.studioInitialEnvelopeKeys)).toEqual(
      after.map((t) => t.studioInitialEnvelopeKeys)
    )
  })

  it('persists a Studio tracklist move with its timeline positions and restores both on undo', () => {
    const original = listMixtapeItems('mix')
    const clock = getMixtapeProjectBpmEnvelope('mix')
    const layout = original.map((row, i) => {
      const track = parseSnapshot(row, i, 'Track')
      return { track, startSec: track.startSec!, laneIndex: i, startX: i * 120, width: 132 }
    })
    const ids = original.map(({ id }) => id).reverse()
    const proposal = harmonicTimelinePlan(
      layout,
      2,
      'manual',
      createMixtapeMasterGrid({ points: clock.bpmEnvelope, fallbackBpm: 120 }),
      () => 132,
      ids
    )
    const change = { ...proposal.change, orderClock: { before: clock, after: clock } }
    const save = (patch: typeof proposal.change) =>
      accessMixtapeSampleClips({ playlistId: 'mix', before: [], after: [], ...patch })
    const persisted = () =>
      listMixtapeItems('mix').map((row) => ({
        id: row.id,
        order: row.mixOrder,
        start: JSON.parse(row.infoJson!).startSec
      }))
    const before = persisted()
    save(change)
    const after = persisted()
    expect(after.map((r) => r.id)).toEqual(ids)
    expect(after[0].start).toBe(0)
    expect(after[1].start).toBeGreaterThan(0)
    for (const move of change.positions)
      expect(after.find((row) => row.id === move.id)?.start).toBe(move.after)
    expect(() => save(change)).toThrow('CHANGED')
    expect(persisted()).toEqual(after)
    save(reverseArrangementChange(change))
    expect(persisted()).toEqual(before)
  })

  it('inserts a native match and refuses to discard a subsequently edited row on undo', () => {
    const rows = listMixtapeItems('mix')
    const [source, next] = rows
    const roster = rows.map((row) => ({ id: row.id, order: row.mixOrder }))
    const grid = createSongBeatGridMapV2FromFixedGrid({
      bpm: 125,
      firstBeatMs: 0,
      downbeatBeatOffset: 0,
      source: 'manual'
    })!
    const edit: MashupTrackEdit = {
      insert: true,
      id: 'b',
      afterId: source.id,
      roster,
      media: {
        filePath: next.filePath,
        sourcePath: next.filePath,
        durationSec: 80,
        gridBpm: 125,
        beatGridMap: grid
      },
      title: 'B',
      artist: 'DJ',
      key: '12B',
      pitch: 1,
      startSec: 14,
      lane: 1
    }
    const layout = rows.map((r, i) => ({ id: r.id, startSec: i * 120, locks: [] }))
    const forward = {
      playlistId: 'mix',
      before: [],
      after: [],
      mashupTrack: edit,
      transition: { layout, automation: [] },
      mixOut: { id: source.id, before: null, after: 30 }
    }
    accessMixtapeSampleClips(forward)
    expect(listMixtapeItems('mix').map((r) => r.id)).toEqual([source.id, edit.id, next.id])
    const reverse = {
      ...forward,
      mashupTrack: { ...edit, insert: false },
      mixOut: { id: source.id, before: 30, after: null },
      transition: { layout: [...layout, { id: edit.id, startSec: 14, locks: [] }], automation: [] }
    }
    accessMixtapeSampleClips(reverse)
    expect(listMixtapeItems('mix').map((r) => [r.id, r.mixOrder])).toEqual(
      rows.map((r) => [r.id, r.mixOrder])
    )
    accessMixtapeSampleClips(forward)
    const db = getLibraryDb()!
    const inserted = listMixtapeItems('mix').find((r) => r.id === edit.id)!
    db.prepare('UPDATE mixtape_items SET info_json=? WHERE id=?').run(
      JSON.stringify({ ...JSON.parse(inserted.infoJson!), pitchSemitones: 2 }),
      edit.id
    )
    const beforeUndo = listMixtapeItems('mix')
    expect(() => accessMixtapeSampleClips(reverse)).toThrow('MIXTAPE_ORDER_CHANGED')
    expect(listMixtapeItems('mix')).toEqual(beforeUndo)
  })

  it('rolls back every update if a track write fails', async () => {
    const before = listMixtapeItems('mix')
    const tempo = getMixtapeProjectBpmEnvelope('mix')
    getLibraryDb()?.exec(`CREATE TRIGGER fail_arrangement BEFORE UPDATE ON mixtape_items
      WHEN OLD.id = '${request.entries[1].itemId}' BEGIN SELECT RAISE(ABORT, 'test write failure'); END`)
    await expect(applyMixtapeArrangement(request)).rejects.toThrow('test write failure')
    expect(listMixtapeItems('mix')).toEqual(before)
    expect(getMixtapeProjectBpmEnvelope('mix')).toEqual(tempo)
  })

  it('rejects missing audio and changed rosters without writing', async () => {
    const before = listMixtapeItems('mix')
    await fs.unlink(before[0].filePath)
    await expect(applyMixtapeArrangement(request)).rejects.toThrow('MISSING_FILE')
    expect(listMixtapeItems('mix')).toEqual(before)
    await expect(
      applyMixtapeArrangement({ ...request, entries: [request.entries[0]] })
    ).rejects.toThrow()
  })

  it('rejects stale layouts and refuses to move or retime a locked transition atomically', async () => {
    const [a, b] = request.entries
    setMixtapePositionLock({
      playlistId: 'mix',
      firstId: a.itemId,
      secondId: b.itemId,
      locked: true
    })
    const old = listMixtapeItems('mix'),
      tempo = getMixtapeProjectBpmEnvelope('mix')
    for (const change of [
      request,
      { ...request, ...tempo },
      { ...request, entries: [a, { ...b, startSec: 120 }] },
      { ...request, expectedLayout: 'stale' }
    ]) {
      await expect(applyMixtapeArrangement(change)).rejects.toThrow('CHANGED')
      expect(listMixtapeItems('mix')).toEqual(old)
      expect(getMixtapeProjectBpmEnvelope('mix')).toEqual(tempo)
    }
  })

  it('rejects duplicate IDs and nonfinite or negative positions', async () => {
    await expect(
      applyMixtapeArrangement({ ...request, entries: [request.entries[0], request.entries[0]] })
    ).rejects.toThrow('INVALID')
    await expect(
      applyMixtapeArrangement({
        ...request,
        entries: request.entries.map((entry) => ({ ...entry, startSec: -1 }))
      })
    ).rejects.toThrow('INVALID')
    await expect(
      applyMixtapeArrangement({ ...request, bpmEnvelopeDurationSec: NaN })
    ).rejects.toThrow('INVALID')
  })

  it('rolls back every effect and curve when a saved transition conflicts on either side', () => {
    getLibraryDb()!
      .prepare(
        "UPDATE mixtape_projects SET info_json=json_set(info_json,'$.editor','studio') WHERE playlist_uuid='mix'"
      )
      .run()
    const [outgoingId, incomingId] = request.entries.map((entry) => entry.itemId)
    const after = [
      { sec: 0, gain: 1 },
      { sec: 30, gain: 0.2 }
    ]
    const automation = [
      { id: outgoingId, field: 'midEnvelope' as const, before: [], after },
      { id: incomingId, field: 'drumsEnvelope' as const, before: [], after }
    ]
    const change = {
      playlistId: 'mix',
      outgoingId,
      incomingId,
      before: [],
      beforeRanges: {},
      after: ['filter', 'echo'],
      afterRanges: {
        filter: {
          start: 0,
          end: 0.75,
          curve: [
            { at: 0, amount: 0 },
            { at: 1, amount: -0.6 }
          ]
        }
      },
      automation
    }
    const old = listMixtapeItems('mix')
    expect(() =>
      setStudioTransitionEffects({
        ...change,
        automation: [automation[0], { ...automation[1], before: after }]
      })
    ).toThrow('CHANGED')
    expect(listMixtapeItems('mix')).toEqual(old)
    expect(() =>
      setStudioTransitionEffects({ ...change, automation: [{ ...automation[0], id: 'other' }] })
    ).toThrow('INVALID')
    expect(setStudioTransitionEffects(change)).toBe(true)
    const rows = () => listMixtapeItems('mix').map((item) => JSON.parse(item.infoJson!))
    expect(rows()[0].studioTransitionFx[incomingId]).toEqual(change.after)
    expect(rows()[0].midEnvelope).toEqual(after)
    expect(rows()[1].drumsEnvelope).toEqual(after)
    expect(
      setStudioTransitionEffects({
        ...change,
        before: change.after,
        beforeRanges: change.afterRanges,
        after: [],
        afterRanges: {},
        automation: automation.map((a) => ({ ...a, before: a.after, after: a.before }))
      })
    ).toBe(true)
    expect(rows()[0].studioTransitionFx).toEqual({})
    expect(rows()[0].midEnvelope).toBeUndefined()
    expect(rows()[1].drumsEnvelope).toBeUndefined()
  })

  it('rejects malformed or stale transition effects and reverses a valid batch in one write', async () => {
    const db = getLibraryDb()!
    db.prepare(
      "UPDATE mixtape_projects SET info_json=json_set(info_json,'$.editor','studio') WHERE playlist_uuid='mix'"
    ).run()
    const [a, b] = request.entries
    const after = {
      effect: 'filter',
      range: {
        start: 0,
        end: 1,
        curve: [
          { at: 0, amount: -0.8 },
          { at: 1, amount: 0 }
        ]
      }
    }
    const patch = { incomingId: b.itemId, before: null, after }
    const write = (initialFx: unknown) =>
      applyMixtapeArrangement({ ...request, entries: [{ ...a, initialFx }, b] })
    const before = listMixtapeItems('mix')
    for (const invalid of [
      { ...patch, incomingId: a.itemId },
      { ...patch, incomingId: 'missing' },
      { ...patch, after: { ...after, range: { ...after.range, end: 2 } } }
    ]) {
      await expect(write(invalid)).rejects.toThrow('INVALID')
      expect(listMixtapeItems('mix')).toEqual(before)
    }
    await write(patch)
    const saved = listMixtapeItems('mix')
    const first = JSON.parse(saved[0].infoJson!)
    expect(first.studioTransitionFx[b.itemId]).toEqual(['filter'])
    expect(first.studioTransitionFxRanges[b.itemId].filter).toEqual(after.range)
    await expect(write(patch)).rejects.toThrow('CHANGED')
    expect(listMixtapeItems('mix')).toEqual(saved)
    await write({ ...patch, before: after, after: null })
    const clean = JSON.parse(listMixtapeItems('mix')[0].infoJson!)
    expect(clean.studioTransitionFx).toBeUndefined()
    expect(clean.studioTransitionFxRanges).toBeUndefined()
    expect(clean.studioInitialFxKey).toBeUndefined()
  })

  it('clears and restores Studio source windows, initial envelopes, and studioTempo atomically', async () => {
    const db = getLibraryDb()!
    db.prepare(
      "UPDATE mixtape_projects SET info_json = json_set(COALESCE(info_json, '{}'), '$.editor', 'studio', '$.studioTempo', json('{\"mode\":\"glide\"}')) WHERE playlist_uuid = ?"
    ).run('mix')
    const oldCurve = [
      { sec: 0, gain: 1 },
      { sec: 60, gain: 0.0001 }
    ]
    const newCurve = [
      { sec: 0, gain: 1 },
      { sec: 80, gain: 1 },
      { sec: 120, gain: 0.0001 }
    ]
    const write = db.prepare('UPDATE mixtape_items SET info_json = ? WHERE id = ?')
    const [first, second] = request.entries
    write.run(
      JSON.stringify({
        startSec: 0,
        studioSourceWindow: { startSec: 0.5, endSec: 60.5 },
        volumeEnvelope: oldCurve,
        studioInitialEnvelopeKeys: { volumeEnvelope: studioInitialEnvelopeKey(oldCurve) }
      }),
      first.itemId
    )
    write.run(
      JSON.stringify({
        startSec: 120,
        studioSourceWindow: { startSec: 2 }
      }),
      second.itemId
    )

    await applyMixtapeArrangement({
      ...request,
      studioTempo: { mode: 'fixed', bpm: 128 },
      entries: [
        {
          itemId: first.itemId,
          startSec: 0,
          studioSourceWindow: null,
          initialAutomation: {
            volumeEnvelope: {
              before: oldCurve,
              after: newCurve,
              afterKey: studioInitialEnvelopeKey(newCurve)
            }
          }
        },
        {
          itemId: second.itemId,
          startSec: 80,
          studioSourceWindow: null
        }
      ]
    })

    const aligned = listMixtapeItems('mix').map((row) => JSON.parse(row.infoJson!))
    expect(aligned[0].studioSourceWindow).toBeUndefined()
    expect(aligned[1].studioSourceWindow).toBeUndefined()
    expect(aligned[0].volumeEnvelope).toEqual(newCurve)
    expect(aligned[0].studioInitialEnvelopeKeys).toEqual({
      volumeEnvelope: studioInitialEnvelopeKey(newCurve)
    })
    expect(getMixtapeProjectBpmEnvelope('mix').studioTempo).toEqual({ mode: 'fixed', bpm: 128 })

    await applyMixtapeArrangement({
      ...request,
      studioTempo: { mode: 'glide' },
      entries: [
        {
          itemId: first.itemId,
          startSec: 0,
          studioSourceWindow: { startSec: 0.5, endSec: 60.5 },
          initialAutomation: {
            volumeEnvelope: {
              before: newCurve,
              after: oldCurve,
              afterKey: studioInitialEnvelopeKey(oldCurve)
            }
          }
        },
        {
          itemId: second.itemId,
          startSec: 120,
          studioSourceWindow: { startSec: 2 }
        }
      ]
    })

    const restored = listMixtapeItems('mix').map((row) => JSON.parse(row.infoJson!))
    expect(restored[0].studioSourceWindow).toEqual({ startSec: 0.5, endSec: 60.5 })
    expect(restored[1].studioSourceWindow).toEqual({ startSec: 2 })
    expect(restored[0].volumeEnvelope).toEqual(oldCurve)
    expect(getMixtapeProjectBpmEnvelope('mix').studioTempo).toEqual({ mode: 'glide' })
  })
})

it('saves duplicated ranges as one edit and rejects stale or invalid loops on redo', () => {
  const [row] = listMixtapeItems('mix')
  const prior = { startSec: 2, endSec: 4, repeatCount: 1 }
  const loop = { startSec: 4, endSec: 8, repeatCount: 2 }
  const edit: StudioEdit = {
    kind: 'cut',
    id: row.id,
    positionLockIds: [],
    before: { cuts: [], ranges: {}, mixOutSec: null, loops: [prior] },
    after: { cuts: [], ranges: {}, mixOutSec: null, loops: [prior, loop] }
  }
  const current = () => JSON.parse(listMixtapeItems('mix')[0].infoJson!)
  applyMixtapeStudioEdit('mix', edit)
  expect(current().loopSegments).toEqual([prior, loop])
  expect(() => applyMixtapeStudioEdit('mix', edit)).toThrow()
  applyMixtapeStudioEdit('mix', reverseStudioEdit(edit))
  expect(current().loopSegments).toEqual([prior])
  expect(current().loopSegment).toEqual(prior)
  loop.repeatCount = 33
  expect(() => applyMixtapeStudioEdit('mix', edit)).toThrow()
  expect(current().loopSegments).toEqual([prior])
})

it('applies all selected locks atomically and rejects stale splice history', () => {
  const [a, b] = listMixtapeItems('mix').map((r) => r.id)
  const locks: StudioEdit = {
    kind: 'locks',
    rows: [
      { id: a, before: [], after: ['pair'] },
      { id: b, before: [], after: ['pair'] }
    ]
  }
  expect(applyMixtapeStudioEdit('mix', locks)).toBe(true)
  expect(() =>
    applyMixtapeStudioEdit('mix', {
      kind: 'locks',
      rows: [
        { id: a, before: ['pair'], after: [] },
        { id: b, before: [], after: [] }
      ]
    })
  ).toThrow()
  expect(
    listMixtapeItems('mix').every((r) => JSON.parse(r.infoJson!).positionLockIds.includes('pair'))
  ).toBe(true)
  applyMixtapeStudioEdit('mix', reverseStudioEdit(locks))
  const edit: StudioEdit = {
    kind: 'cut',
    id: a,
    positionLockIds: [],
    before: { cuts: [], mixOutSec: null, ranges: {} },
    after: { cuts: [{ startSec: 4, endSec: 8, pass: 0 }], mixOutSec: null, ranges: {} }
  }
  applyMixtapeStudioEdit('mix', edit)
  expect(() => applyMixtapeStudioEdit('mix', edit)).toThrow()
  expect(JSON.parse(listMixtapeItems('mix')[0].infoJson!).hotCues[0].sec).toBe(10)
  applyMixtapeStudioEdit('mix', reverseStudioEdit(edit))
  expect(JSON.parse(listMixtapeItems('mix')[0].infoJson!).studioCuts).toBeUndefined()
})

it('inserts time atomically across cuts, clips, markers, tempo and positions even after reopening', () => {
  const [a, b] = listMixtapeItems('mix').map((r) => r.id)
  const marker = { id: 'm', sec: 30, name: 'Drop' }
  accessStudioMarkers('mix', { before: null, after: marker })
  const clip = {
    id: 'pad',
    kind: 'full' as const,
    trackId: a,
    sourceStartSec: 0,
    sourceEndSec: 4,
    startSec: 30,
    gainDb: 0
  }
  accessMixtapeSampleClips({ playlistId: 'mix', before: [], after: [clip] })
  const clock = getMixtapeProjectBpmEnvelope('mix')
  const gap = { startSec: 8, endSec: 8, pass: 0, gapSec: 4, gapAtSec: 10 }
  const forward: import('../../shared/mixtapeSampleClips').ArrangementChanges = {
    positions: [{ id: b, before: 120, after: 124 }],
    samples: [{ id: clip.id, before: clip, after: { ...clip, startSec: 34 } }],
    transition: {
      layout: [
        { id: a, startSec: 0, locks: [] },
        { id: b, startSec: 120, locks: [] }
      ],
      automation: []
    },
    timeCuts: [
      {
        kind: 'cut',
        id: a,
        positionLockIds: [],
        before: { cuts: [], mixOutSec: null, ranges: {} },
        after: { cuts: [gap], mixOutSec: null, ranges: {} }
      }
    ],
    timeMarkers: [{ before: marker, after: { ...marker, sec: 34 } }],
    orderClock: { before: clock, after: { ...clock, bpmEnvelopeDurationSec: 304 } }
  }
  const apply = (patch: typeof forward) =>
    accessMixtapeSampleClips({
      playlistId: 'mix',
      ...patch,
      before: [patch.samples[0].before],
      after: [patch.samples[0].after]
    })
  const read = () => listMixtapeItems('mix').map((r) => JSON.parse(r.infoJson!))
  expect(() =>
    apply({ ...forward, orderClock: { before: forward.orderClock!.after, after: clock } })
  ).toThrow('MIXTAPE_ORDER_CHANGED')
  expect(read()[0].studioCuts).toBeUndefined()
  expect(accessStudioMarkers('mix')).toEqual([marker])
  apply(forward)
  closeLibraryDb()
  initLibraryDb(root)
  expect(read()[0].studioCuts).toEqual([gap])
  expect(read()[1].startSec).toBe(124)
  expect(accessStudioMarkers('mix')[0].sec).toBe(34)
  expect(accessMixtapeSampleClips({ playlistId: 'mix' })[0].startSec).toBe(34)
  apply(reverseArrangementChange(forward))
  expect(read()[0].studioCuts).toBeUndefined()
  expect(read()[1].startSec).toBe(120)
  expect(accessStudioMarkers('mix')).toEqual([marker])
  expect(getMixtapeProjectBpmEnvelope('mix').bpmEnvelopeDurationSec).toBe(300)
  expect(accessMixtapeSampleClips({ playlistId: 'mix' })[0].startSec).toBe(30)
})

it('saves sync by ordered song instance and rejects duplicate or foreign edits', () => {
  getLibraryDb()!
    .prepare(
      "UPDATE mixtape_projects SET info_json=json_set(info_json,'$.editor','studio') WHERE playlist_uuid='mix'"
    )
    .run()
  const rows = listMixtapeItems('mix')
  const before = getMixtapeProjectBpmEnvelope('mix')
  const pair = { outgoing: rows[0].id, incoming: rows[1].id }
  const edit = {
    ...request,
    ...before,
    entries: [],
    expectedLayout: arrangementLayoutKey(
      rows.map((r) => ({ ...r, startSec: JSON.parse(r.infoJson!).startSec }))
    ),
    expectedTempo: arrangementTempoKey(before),
    tempoPairEdit: { ...pair, free: true }
  }
  saveMixtapeTempoEdit(edit)
  expect(getMixtapeProjectBpmEnvelope('mix')).toEqual({ ...before, freeTempoPairs: [pair] })
  expect(() => saveMixtapeTempoEdit(edit)).toThrow('CHANGED')
  expect(() =>
    saveMixtapeTempoEdit({ ...edit, tempoPairEdit: { ...edit.tempoPairEdit, incoming: 'foreign' } })
  ).toThrow('CHANGED')
  saveMixtapeTempoEdit({ ...edit, tempoPairEdit: { ...pair, free: false } })
  expect(getMixtapeProjectBpmEnvelope('mix')).toEqual({ ...before, freeTempoPairs: [] })
})

it('rejects a stale handoff curve atomically with its tempo edit', () => {
  const rows = listMixtapeItems('mix')
  const before = getMixtapeProjectBpmEnvelope('mix')
  const expectedLayout = arrangementLayoutKey(
    rows.map((r) => ({ ...r, startSec: JSON.parse(r.infoJson!).startSec }))
  )
  const handoffAutomation = [
    {
      id: rows[0].id,
      field: 'lowEnvelope',
      before: [],
      after: [
        { sec: 0, gain: 1 },
        { sec: 2, gain: 0.0001 }
      ]
    }
  ]
  const edit = {
    ...request,
    entries: [],
    expectedLayout,
    expectedTempo: arrangementTempoKey(before),
    handoffAutomation
  }
  expect(() =>
    saveMixtapeTempoEdit({
      ...edit,
      handoffAutomation: [
        ...handoffAutomation,
        { ...handoffAutomation[0], id: rows[1].id, before: [{ sec: 0, gain: 0.5 }] }
      ]
    })
  ).toThrow()
  expect(getMixtapeProjectBpmEnvelope('mix')).toEqual(before)
  expect(JSON.parse(listMixtapeItems('mix')[0].infoJson!).lowEnvelope).toBeUndefined()
  saveMixtapeTempoEdit(edit)
  expect(JSON.parse(listMixtapeItems('mix')[0].infoJson!).lowEnvelope).toEqual(
    handoffAutomation[0].after
  )
})
