// Run: pnpm exec vitest run src/main/services/setTrackLocations.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { findSetTrackLocations } from './setTrackLocations'
import { getSetCustodyDirAbs } from './setCustody'
import { buildNeteasePendingPath } from '../../shared/netease'
import store from '../store'

vi.mock('../libraryDb', () => ({ getLibraryDb: () => db }))
vi.mock('../store', () => ({ default: { databaseDir: '' } }))
vi.mock('../coreLibraries', () => ({ getCoreFsDirName: () => 'SetLibrary' }))

let db: InstanceType<typeof Database>
beforeEach(async () => {
  store.databaseDir = await mkdtemp(path.join(tmpdir(), 'set-track-locations-'))
  db = new Database(':memory:')
  db.exec(`CREATE TABLE library_nodes(uuid TEXT, dir_name TEXT, node_type TEXT, parent_uuid TEXT);
    CREATE TABLE set_items(id TEXT, playlist_uuid TEXT, sort_order INTEGER,
      created_at_ms INTEGER, file_path TEXT, origin_path_snapshot TEXT);
    INSERT INTO library_nodes VALUES ('sets', 'SetLibrary', 'library', NULL),
      ('year', '2026', 'dir', 'sets'), ('gigs', 'Gigs', 'dir', 'year'),
      ('a', 'Friday', 'setList', 'sets'), ('b', 'Friday', 'setList', 'gigs');`)
})
afterEach(async () => {
  db.close()
  await rm(store.databaseDir, { recursive: true })
})
const add = (id: string, list: string, order: number, file: string, origin: string | null = null) =>
  db.prepare('INSERT INTO set_items VALUES (?, ?, ?, 0, ?, ?)').run(id, list, order, file, origin)

it('locates repeated tracks in root and nested SETs with the same name, including relative paths', async () => {
  const relative = 'CuratedLibrary/Warmup/Track.mp3'
  const filePath = path.join(store.databaseDir, 'library', relative)
  add('second', 'a', 9, filePath)
  add('other', 'a', 3, 'other.mp3')
  add('first', 'a', 2, relative)
  add('third', 'b', 1, relative)
  const matches = await findSetTrackLocations({ filePath })
  expect(matches.map((r) => [r.playlistUuid, r.itemId, r.position])).toEqual([
    ['a', 'first', 1],
    ['a', 'second', 3],
    ['b', 'third', 1]
  ])
  expect(await findSetTrackLocations({ filePath: 'another.mp3' })).toEqual([])
})

it('finds an external custody copy without confusing same-name same-size edits', async () => {
  const source = path.join(store.databaseDir, 'mix.mp3')
  await writeFile(source, 'AB')
  for (const [id, contents] of [
    ['exact', 'AB'],
    ['edit', 'CD']
  ]) {
    const dir = path.join(getSetCustodyDirAbs(), 'external_' + id, '1')
    const copy = path.join(dir, 'mix.mp3')
    await mkdir(dir, { recursive: true })
    await writeFile(copy, contents)
    add(id, 'a', 1, copy)
  }
  expect((await findSetTrackLocations({ filePath: source })).map((r) => r.itemId)).toEqual([
    'exact'
  ])
})

it('resolves cloud rows without downloading audio', async () => {
  add('pending', 'a', 1, buildNeteasePendingPath('123'))
  add('ready', 'b', 1, 'NeteaseLibrary/.store/123.flac')
  add(
    'cloud',
    'b',
    2,
    path.join(getSetCustodyDirAbs(), 'external_x', '1', 'DJ.wav'),
    'Crate/DJ.wav'
  )
  expect(
    (await findSetTrackLocations({ filePath: '', neteaseSongId: '123' })).map((r) => r.itemId)
  ).toEqual(['pending', 'ready'])
  expect(
    (await findSetTrackLocations({ filePath: '', icloudRelativePath: 'Crate/DJ.wav' })).map(
      (r) => r.itemId
    )
  ).toEqual(['cloud'])
})
