import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { initLibraryDb, closeLibraryDb, getLibraryDb } from '../libraryDb'
import store from '../store'
import { appendMixtapeItems, listMixtapeItems } from '../mixtapeDb'
import {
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
    expect(storedOutgoing.volumeEnvelope).toEqual(result)
    expect(storedOutgoing.studioInitialEnvelopeKeys.volumeEnvelope).toBe(
      studioInitialEnvelopeKey(result)
    )
    expect(storedIncoming.startSec).toBe(incoming.startSec)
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
