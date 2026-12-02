import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { registerFilePathComparison, mainFilePathKey } from '../filePathComparison'
import {
  ensurePlaylistImportSchema,
  insertImportBatch,
  readImportBatches,
  moveImportMember
} from './playlistImportBatchStore'
import { mergePlaylistImports } from './libraryMerge/playlistImports'

const connections: InstanceType<typeof Database>[] = []
function open() {
  const db = new Database(':memory:')
  connections.push(db)
  registerFilePathComparison(db)
  ensurePlaylistImportSchema(db)
  return db
}
afterEach(() => {
  for (const db of connections.splice(0)) db.close()
})

it('keeps original totals when files leave, are renamed, or are imported again under the same name', () => {
  const db = open()
  insertImportBatch(db, 'one', [], 99)
  insertImportBatch(db, 'one', ['a.wav', 'b.wav'], 100)
  moveImportMember(db, 'one', 'a.wav', 'renamed.wav')
  moveImportMember(db, 'one', 'b.wav')
  insertImportBatch(db, 'one', ['b.wav'], 110)
  insertImportBatch(db, 'two', ['b.wav'], 120)
  const root = path.resolve('inbox')
  expect(readImportBatches(db, 'one', root)).toEqual([
    { id: expect.any(String), startedAt: 110, imported: 1, filePaths: [path.join(root, 'b.wav')] },
    {
      id: expect.any(String),
      startedAt: 100,
      imported: 2,
      filePaths: [path.join(root, 'renamed.wav')]
    }
  ])
  insertImportBatch(db, 'one', ['renamed.wav'], 130)
  expect(readImportBatches(db, 'one', root)[2]).toMatchObject({ imported: 2, filePaths: [] })
})

it('maps playlist identities and final file names when merging a library', () => {
  const sourceDb = open(),
    targetDb = open()
  const sourceAbs = path.resolve('source', 'inbox'),
    targetAbs = path.resolve('target', 'inbox 2')
  insertImportBatch(sourceDb, 'one', ['a.wav', 'gone.wav'], 100)
  const targetFile = path.join(targetAbs, 'renamed.wav')
  mergePlaylistImports({
    sourceDb,
    targetDb,
    sourceRoot: '',
    targetRoot: '',
    sourceNodePaths: [],
    nodeUuidMap: new Map(),
    importPlaylists: [{ sourceUuid: 'one', targetUuid: 'two', sourceAbs, targetAbs }],
    sourceFilePathToTarget: new Map([[mainFilePathKey(path.join(sourceAbs, 'a.wav')), targetFile]])
  })
  expect(readImportBatches(targetDb, 'two', targetAbs)).toEqual([
    { id: expect.any(String), imported: 2, startedAt: 100, filePaths: [targetFile] }
  ])
})
