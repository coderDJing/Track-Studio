import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { initLibraryDb, closeLibraryDb, getLibraryDb } from '../libraryDb'
import store from '../store'
import { appendMixtapeItems, listMixtapeItems } from '../mixtapeDb'
import { accessStudioMarkers } from '../mixtapeProjectTempoDb'
import { createSongBeatGridMapV2FromFixedGrid } from '../../shared/songBeatGridMapV2'
import { studioSourceGridRevision as revision } from '../../shared/mixtapeStudioSourceGrid'
import {
  applyStudioSourceGridUpdates as apply,
  attachStudioSourceGrids,
  parseStudioGridUpdates
} from './mixtapeStudioSourceGrid'

vi.mock('./libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: vi.fn() }))
const lookup = vi.hoisted(() => vi.fn())
vi.mock('./sharedSongGrid', () => ({ loadSharedSongGridDefinitions: lookup }))
const previousRoot = store.databaseDir
let root = ''
function grid(bpm: number) {
  return {
    beatGridMap: createSongBeatGridMapV2FromFixedGrid({
      bpm,
      firstBeatMs: 30,
      downbeatBeatOffset: 1,
      source: 'manual'
    })!,
    timeBasisOffsetMs: 8
  }
}
const base = grid(120),
  newer = grid(122),
  manual = grid(129)
const envelope = [
  { sec: 0, gain: 0.55 },
  { sec: 10, gain: 1 }
]
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-pin-'))
  await fs.mkdir(path.join(root, 'library'))
  store.databaseDir = root
  const db = initLibraryDb(root)!
  db.prepare(
    "INSERT INTO library_nodes(uuid,parent_uuid,dir_name,node_type) VALUES('mix',NULL,'Mix','mixtapeList')"
  ).run()
  accessStudioMarkers('mix')
  db.prepare(
    "UPDATE mixtape_projects SET info_json=json_set(COALESCE(info_json,'{}'),'$.editor','studio') WHERE playlist_uuid='mix'"
  ).run()
  appendMixtapeItems(
    'mix',
    [1, 2].map((n) => ({
      filePath: path.join(root, n + '.mp3'),
      info: { studioSourceGrid: base, gainEnvelope: envelope, originalBpm: 120 }
    }))
  )
  lookup.mockResolvedValue(new Map(listMixtapeItems('mix').map((r) => [r.filePath, newer])))
})
afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previousRoot
  await fs.rm(root, { recursive: true, force: true })
})
const request = (
  index: number,
  from: typeof base,
  to: typeof base,
  action: 'library' | 'edit' | 'reset'
) => {
  const row = listMixtapeItems('mix')[index]
  return {
    itemId: row.id,
    filePath: row.filePath,
    expected: revision(from),
    revision: revision(to),
    action,
    grid: to
  }
}
it('keeps the first project grid through library adoption, edits, reset and reopen', async () => {
  expect(await apply('mix', [request(0, base, newer, 'library')])).toBeTruthy()
  expect(await apply('mix', [request(0, newer, manual, 'edit')])).toBeTruthy()
  const rows = () => attachStudioSourceGrids('mix', listMixtapeItems('mix'), new Map(), false)
  const info = () => JSON.parse(rows()[0].infoJson!)
  expect(info()).toMatchObject({
    studioSourceGrid: manual,
    studioOriginalSourceGrid: base,
    originalBpm: 129,
    gridBaseBpm: 129,
    gainEnvelope: envelope
  })
  expect(await apply('mix', [request(0, manual, newer, 'reset')])).toBe(false)
  expect(await apply('mix', [request(0, manual, base, 'reset')])).toBeTruthy()
  expect(info()).toMatchObject({
    studioSourceGrid: base,
    originalBpm: 120,
    gridBaseBpm: 120,
    gainEnvelope: envelope
  })
  expect(JSON.parse(rows()[1].infoJson!)).not.toHaveProperty('studioOriginalSourceGrid')
})
it('rejects stale library, replaced sources, duplicate IDs and mismatched pins atomically', async () => {
  const one = request(0, base, manual, 'edit')
  expect(parseStudioGridUpdates([one, {}])).toEqual([])
  expect(await apply('mix', [one, one])).toBe(false)
  expect(await apply('mix', [{ ...one, filePath: one.filePath + 'x' }])).toBe(false)
  expect(await apply('mix', [{ ...one, action: 'library' }])).toBe(false)
  expect(await apply('mix', [one, request(1, newer, manual, 'edit')])).toBe(false)
  expect(JSON.parse(listMixtapeItems('mix')[0].infoJson!).studioSourceGrid).toEqual(base)
})
it('rolls the entire batch back if the second write fails', async () => {
  getLibraryDb()!.exec(
    "CREATE TRIGGER reject_grid BEFORE UPDATE ON mixtape_items WHEN OLD.id='" +
      listMixtapeItems('mix')[1].id +
      "' BEGIN SELECT RAISE(ABORT, 'grid fault'); END"
  )
  await expect(
    apply('mix', [request(0, base, manual, 'edit'), request(1, base, newer, 'library')])
  ).rejects.toThrow('grid fault')
  expect(JSON.parse(listMixtapeItems('mix')[0].infoJson!).studioSourceGrid).toEqual(base)
})
