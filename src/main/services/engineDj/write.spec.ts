import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import type { PioneerUsbWriteOperation } from '../../../shared/pioneerUsbWrite'
import { engineDatabasePath } from './database'
import { stageEngineWrite } from './write'
import { commitUsbFiles, optionalUsbFileHash } from '../pioneerDeviceLibrary/usbWriteFiles'

describe('Engine USB playlist writes', () => {
  let root: string
  let stage: string
  let target: string
  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-test-engine-')))
    stage = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-test-stage-'))
    target = engineDatabasePath(root)
    await fs.mkdir(path.dirname(target), { recursive: true })
    const db = new DatabaseSync(target)
    db.exec(`
      CREATE TABLE Information(uuid,schemaVersionMajor,schemaVersionMinor,schemaVersionPatch);
      INSERT INTO Information VALUES('drive',3,0,2);
      CREATE TABLE Playlist(id INTEGER PRIMARY KEY,title,parentListId,nextListId,lastEditTime);
      INSERT INTO Playlist VALUES(1,'Set',0,0,0);
      CREATE TABLE Track(id INTEGER PRIMARY KEY,path,originTrackId,originDatabaseUuid);
      INSERT INTO Track VALUES(1,'Music/one.mp3',12,'desktop'),(2,'Music/two.mp3',11,'desktop');
      CREATE TABLE PlaylistEntity(id INTEGER PRIMARY KEY,listId,trackId,databaseUuid,nextEntityId,membershipReference);
      INSERT INTO PlaylistEntity VALUES(20,1,12,'desktop',21,0),(21,1,11,'desktop',0,0);
      CREATE TABLE PreparelistEntity(trackId);
    `)
    db.close()
  })
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
    await fs.rm(stage, { recursive: true, force: true })
  })
  async function prepare(operation: PioneerUsbWriteOperation, usbUuid = 'drive') {
    const expected = new Map<string, string | null>()
    const result = await stageEngineWrite(
      root,
      { rootPath: root, libraryType: 'engineLibrary', operation, usbUuid },
      stage,
      async (file) => {
        const hash = await optionalUsbFileHash(file)
        expected.set(file, hash)
        return hash
      }
    )
    for (const file of result.deletions) expected.set(file, await optionalUsbFileHash(file))
    return {
      ...result,
      commit: () => commitUsbFiles(root, result.replacements, result.deletions, expected, true)
    }
  }
  it('preserves foreign membership identity and reopens the requested order', async () => {
    const write = await prepare({ kind: 'reorder', playlistId: 1, trackIds: [2, 1] })
    await write.commit()
    const db = new DatabaseSync(target, { readOnly: true })
    try {
      expect(
        db.prepare('SELECT nextEntityId,databaseUuid,trackId FROM PlaylistEntity WHERE id=21').get()
      ).toMatchObject({ nextEntityId: 20, databaseUuid: 'desktop', trackId: 11 })
    } finally {
      db.close()
    }
  })
  it('rejects a replaced device, active transaction or stale preview', async () => {
    const op = { kind: 'reorder', playlistId: 1, trackIds: [2, 1] } as const
    const request = { ...op, trackIds: [...op.trackIds] }
    await expect(prepare(request, 'other')).rejects.toThrow('更换')
    const write = await prepare(request)
    await fs.writeFile(target + '-journal', 'external transaction')
    await expect(write.commit()).rejects.toThrow('变化')
    await expect(prepare(request)).rejects.toThrow('活动事务')
  })
  it('retains the audio file when another library format is present', async () => {
    const audio = path.join(root, 'Engine Library', 'Music', 'one.mp3')
    const pioneer = path.join(root, 'PIONEER', 'rekordbox', 'export.pdb')
    await fs.mkdir(path.dirname(audio), { recursive: true })
    await fs.mkdir(path.dirname(pioneer), { recursive: true })
    await fs.writeFile(audio, 'shared audio')
    await fs.writeFile(pioneer, 'another library')
    const write = await prepare({ kind: 'delete-tracks', trackIds: [1] })
    expect(write.summary.preservedSharedFileCount).toBe(1)
    await write.commit()
    expect(await fs.readFile(audio, 'utf8')).toBe('shared audio')
    expect(await fs.readFile(pioneer, 'utf8')).toBe('another library')
  })
})
