import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import type { PioneerUsbWriteOperation } from '../../../shared/pioneerUsbWrite'
import { engineDatabasePath, legacyEngineDatabasePath } from './database'
import { stageEngineWrite } from './write'
import { readPerformance } from './performance'
import { encodeEngineCues } from '../externalLibrary/enginePerformance'
import { commitUsbFiles, optionalUsbFileHash } from '../pioneerDeviceLibrary/usbWriteFiles'

describe('Engine USB writes', () => {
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
  it('refuses stale writes to an old drive without creating a new database', async () => {
    const legacy = legacyEngineDatabasePath(root)
    await fs.rename(target, legacy)
    const db = new DatabaseSync(legacy)
    db.exec(
      'UPDATE Information SET schemaVersionMajor=1, schemaVersionMinor=18, schemaVersionPatch=0'
    )
    db.close()
    const original = await fs.readFile(legacy)
    await expect(prepare({ kind: 'delete-tracks', trackIds: [1] })).rejects.toThrow(
      /Engine PRIME 1\.x.*1\.18\.0/
    )
    expect(await fs.readFile(legacy)).toEqual(original)
    expect(await fs.readdir(stage)).toEqual([])
    await expect(fs.stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it.each(['rekordbox', 'Engine PRIME'])('retains the audio file alongside %s', async (kind) => {
    const audio = path.join(root, 'Engine Library', 'Music', 'one.mp3')
    const other =
      kind === 'rekordbox'
        ? path.join(root, 'PIONEER', 'rekordbox', 'export.pdb')
        : legacyEngineDatabasePath(root)
    await fs.mkdir(path.dirname(audio), { recursive: true })
    await fs.mkdir(path.dirname(other), { recursive: true })
    await fs.writeFile(audio, 'shared audio')
    await fs.writeFile(other, 'another library')
    const write = await prepare({ kind: 'delete-tracks', trackIds: [1] })
    expect(write.summary.preservedSharedFileCount).toBe(1)
    await write.commit()
    expect(await fs.readFile(audio, 'utf8')).toBe('shared audio')
    expect(await fs.readFile(other, 'utf8')).toBe('another library')
  })

  // Real Database2 layout transitions: v2 exposes a view, v3 stores a separate row.
  // Active Loop first appears in 2.20.1. 3.0.3 adds offline streaming metadata.
  function addPerformance(version: string) {
    const [major, minor, patch] = version.split('.').map(Number)
    const db = new DatabaseSync(target)
    try {
      db.prepare(
        'UPDATE Information SET schemaVersionMajor=?,schemaVersionMinor=?,schemaVersionPatch=?'
      ).run(major, minor, patch)
      db.exec('ALTER TABLE Track ADD COLUMN isPerfomanceDataOfPackedTrackChanged INTEGER')
      const fields = ['trackData', 'beatData', 'quickCues', 'loops']
      if (version !== '2.18.0') fields.push('activeOnLoadLoops')
      if (major === 2) {
        for (const field of fields) db.exec(`ALTER TABLE Track ADD COLUMN ${field}`)
        db.exec(
          `CREATE VIEW PerformanceData AS SELECT id AS trackId,${fields.join(',')} FROM Track`
        )
      } else {
        db.exec(`CREATE TABLE PerformanceData(trackId INTEGER PRIMARY KEY,${fields.join(',')});
          INSERT INTO PerformanceData(trackId) VALUES(1)`)
      }
      if (version === '3.0.3') {
        db.exec(`CREATE TABLE OfflineStreamingMetadata(
          trackId INTEGER PRIMARY KEY REFERENCES Track(id) ON DELETE CASCADE, productId TEXT);
          INSERT INTO OfflineStreamingMetadata VALUES(1,'preserve')`)
      }
      const cues = encodeEngineCues(
        { storedPath: 'Music/one.mp3' },
        44100,
        441000,
        0,
        major === 2 ? 44 : 68
      )
      const table = major === 2 ? 'Track' : 'PerformanceData'
      const key = major === 2 ? 'id' : 'trackId'
      db.prepare(`UPDATE ${table} SET trackData=?,quickCues=?,loops=? WHERE ${key}=1`).run(
        cues.trackData,
        cues.quickCues,
        cues.loops
      )
    } finally {
      db.close()
    }
  }

  it.each([
    '2.18.0',
    '2.20.1',
    '2.20.2',
    '2.20.3',
    '2.21.0',
    '2.21.1',
    '2.21.2',
    '3.0.0',
    '3.0.1',
    '3.0.2',
    '3.0.3',
    // Unlisted minor and patch releases with compatible layouts.
    '2.22.4',
    '3.1.17'
  ])('round-trips cues without changing schema %s', async (version) => {
    addPerformance(version)
    const activeLoop = version !== '2.18.0'
    const write = await prepare({
      kind: 'set-cues',
      trackId: 1,
      hotCues: [{ slot: 2, sec: 1 }],
      memoryCues: [{ sec: 3, loopEndSec: 4, activeLoop }]
    })
    await write.commit()
    const db = new DatabaseSync(target, { readOnly: true })
    try {
      const table = version.startsWith('2.') ? 'Track' : 'PerformanceData'
      expect(readPerformance(db, table, 1)).toMatchObject({
        hotCues: [{ slot: 2, sec: 1 }],
        memoryCues: [{ sec: 3, loopEndSec: 4, activeLoop }]
      })
      const info = db.prepare('SELECT * FROM Information').get()!
      expect(
        [info.schemaVersionMajor, info.schemaVersionMinor, info.schemaVersionPatch].join('.')
      ).toBe(version)
      if (version === '3.0.3')
        expect(db.prepare('SELECT productId FROM OfflineStreamingMetadata').get()?.productId).toBe(
          'preserve'
        )
    } finally {
      db.close()
    }
  })

  it('rejects only the unsupported Active Loop flag on 2.18.0, leaving the drive untouched', async () => {
    addPerformance('2.18.0')
    const before = await optionalUsbFileHash(target)
    await expect(
      prepare({
        kind: 'set-cues',
        trackId: 1,
        hotCues: [{ slot: 2, sec: 1 }],
        memoryCues: [{ sec: 3, loopEndSec: 4, activeLoop: true }]
      })
    ).rejects.toThrow(/Active Loop.*2\.18\.0.*m\.db/)
    expect(await optionalUsbFileHash(target)).toBe(before)
  })

  it('checks the actual song edit without requiring an unrelated grid or cue layout', async () => {
    const filePath = path.join(root, 'Engine Library', 'Music', 'one.mp3')
    await fs.mkdir(path.dirname(filePath))
    await fs.writeFile(filePath, 'audio')
    const db = new DatabaseSync(target)
    db.exec(`UPDATE Information SET schemaVersionPatch=3;
      ALTER TABLE Track ADD COLUMN comment TEXT;
      ALTER TABLE Track ADD COLUMN isPerfomanceDataOfPackedTrackChanged INTEGER;
      CREATE TABLE PerformanceData(trackId INTEGER PRIMARY KEY, otherData BLOB)`)
    db.close()
    const source = {
      rootPath: root,
      libraryType: 'engineLibrary',
      usbUuid: 'drive',
      trackId: 1
    } as const
    const write = await stageEngineWrite(
      root,
      { ...source, operation: { kind: 'shift-grid', trackId: 1, offsetMs: 0 } },
      stage,
      optionalUsbFileHash,
      {
        request: {
          source,
          filePath,
          edit: { kind: 'set-energy-comment', commentTag: '[E82 D76]' }
        },
        result: { filePath }
      }
    )
    const staged = new DatabaseSync(write.replacements[0].staged, { readOnly: true })
    try {
      expect(staged.prepare('SELECT comment FROM Track WHERE id=1').get()?.comment).toBe(
        '[E82 D76]'
      )
    } finally {
      staged.close()
    }
    await expect(prepare({ kind: 'shift-grid', trackId: 1, offsetMs: 5 })).rejects.toThrow(
      /PerformanceData.*beatData.*3\.0\.3/
    )
  })

  it('uses the history database version while checking identity against the main database', async () => {
    const history = engineDatabasePath(root, 'hm.db')
    const db = new DatabaseSync(history)
    db.exec(`CREATE TABLE Information(uuid,schemaVersionMajor,schemaVersionMinor,schemaVersionPatch);
      INSERT INTO Information VALUES('history',3,0,3);
      CREATE TABLE Historylist(id INTEGER PRIMARY KEY,title,isDeleted,editTime);
      INSERT INTO Historylist VALUES(1,'Gig',0,0);
      CREATE TABLE HistorylistEntity(id INTEGER PRIMARY KEY,listId,trackId,startTime);
      INSERT INTO HistorylistEntity VALUES(1,1,22,100)`)
    db.close()
    const before = await optionalUsbFileHash(target)
    const op = { kind: 'delete-history', historyId: 1, expectedName: 'Gig' } as const
    await expect(prepare(op, 'history')).rejects.toThrow(/设备已更换.*3\.0\.3.*hm\.db/)
    const write = await prepare(op)
    await write.commit()
    expect(await optionalUsbFileHash(target)).toBe(before)
    const saved = new DatabaseSync(history, { readOnly: true })
    try {
      expect(saved.prepare('SELECT isDeleted FROM Historylist').get()?.isDeleted).toBe(1)
    } finally {
      saved.close()
    }
  })

  it('does not publish deletions if a variant lacks the native cascade or link triggers', async () => {
    const before = await optionalUsbFileHash(target)
    await expect(
      prepare({ kind: 'delete-playlist', playlistId: 1, deleteExclusiveTracks: false })
    ).rejects.toThrow(/关联记录.*3\.0\.2/)
    await expect(prepare({ kind: 'delete-tracks', trackIds: [2] })).rejects.toThrow(
      /顺序记录不完整.*3\.0\.2/
    )
    expect(await optionalUsbFileHash(target)).toBe(before)
  })

  it.each([
    [
      'CREATE TRIGGER changeVersion AFTER UPDATE ON Playlist BEGIN UPDATE Information SET schemaVersionPatch=4; END',
      /曲库版本或标识发生变化.*3\.0\.2/
    ],
    [
      'ALTER TABLE PlaylistEntity DROP COLUMN nextEntityId',
      /PlaylistEntity.*nextEntityId.*3\.0\.2/
    ],
    ['UPDATE Information SET schemaVersionPatch=NULL', /版本信息.*3\.0\.\?/],
    ['ALTER TABLE Information DROP COLUMN schemaVersionMinor', /版本信息.*3\.\?\.2/],
    ['DELETE FROM Information', /版本记录.*版本 未知/],
    ['INSERT INTO Information SELECT * FROM Information', /版本记录.*版本 未知/]
  ] as const)('protects the drive on incompatible layouts (%s)', async (sql, error) => {
    const db = new DatabaseSync(target)
    db.exec(sql)
    db.close()
    const before = await optionalUsbFileHash(target)
    await expect(prepare({ kind: 'reorder', playlistId: 1, trackIds: [2, 1] })).rejects.toThrow(
      error
    )
    expect(await optionalUsbFileHash(target)).toBe(before)
  })
})
