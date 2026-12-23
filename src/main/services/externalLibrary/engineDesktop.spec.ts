import { engineSmartlistMembers } from './engineSmartlists'
import { createSongBeatGridMapV2FromClips } from '../../../shared/songBeatGridMapV2'
import {
  encodeEngineBeatGrid,
  decodeEnginePerformance,
  encodeEngineOverview,
  decodeEngineOverview
} from './enginePerformance'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { deflateSync } from 'node:zlib'
import { unpack } from '../engineDj/performance'
import { mkdtemp, mkdir, rm, writeFile, readdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { mutateEngineDesktop } from './engineDesktopWriter'
import { readEngineDesktop, hydrateEngineTracks, orderedEngineRows } from './engineDesktop'
import {
  buildExternalLibraryBrowserTree,
  buildExternalLibraryBrowserTracks,
  getPlaylistNumericId
} from './browserAdapter'
import { assertEngineClosed } from './engineDesktopPresence'

vi.mock('./engineDesktopPresence', () => ({ assertEngineClosed: vi.fn(async () => {}) }))
const temp: string[] = []
afterEach(async () => {
  vi.clearAllMocks()
  await Promise.all(temp.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})
async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-desktop-engine-'))
  temp.push(dir)
  const root = path.join(dir, 'Engine Library'),
    storageDir = path.join(dir, 'storage')
  await mkdir(path.join(root, 'Database2'), { recursive: true })
  const sourcePath = path.join(root, 'Database2', 'm.db')
  const db = new DatabaseSync(sourcePath)
  db.exec(`CREATE TABLE Information(uuid TEXT,schemaVersionMajor INTEGER,schemaVersionMinor INTEGER,schemaVersionPatch INTEGER);
    INSERT INTO Information VALUES('desktop',3,0,2);
    CREATE TABLE AlbumArt(id INTEGER PRIMARY KEY,hash BLOB);
    CREATE TABLE Track(id INTEGER PRIMARY KEY,path TEXT UNIQUE,filename,title,artist,album,genre,label,comment,key,bpm,bpmAnalyzed,length,bitrate,year,dateAdded,fileType,isAvailable,albumArtId,fileBytes,dateCreated,isAnalyzed,isMetadataImported,originDatabaseUuid,originTrackId);
    CREATE TABLE PerformanceData(trackId INTEGER PRIMARY KEY,trackData,beatData,quickCues,loops);
    CREATE TRIGGER performance AFTER INSERT ON Track BEGIN INSERT INTO PerformanceData(trackId) VALUES(new.id); END;
    CREATE TABLE Playlist(id INTEGER PRIMARY KEY,title,parentListId,isPersisted,nextListId,lastEditTime,isExplicitlyExported,UNIQUE(parentListId,title),UNIQUE(parentListId,nextListId));
    CREATE TRIGGER before_list BEFORE INSERT ON Playlist BEGIN UPDATE Playlist SET nextListId=-(1+nextListId) WHERE parentListId=NEW.parentListId AND nextListId=NEW.nextListId; END;
    CREATE TRIGGER after_list AFTER INSERT ON Playlist BEGIN UPDATE Playlist SET nextListId=NEW.id WHERE parentListId=NEW.parentListId AND nextListId=-(1+NEW.nextListId); END;
    CREATE TRIGGER delete_list AFTER DELETE ON Playlist BEGIN UPDATE Playlist SET nextListId=OLD.nextListId WHERE nextListId=OLD.id; DELETE FROM Playlist WHERE parentListId=OLD.id; END;
    CREATE TABLE PlaylistEntity(id INTEGER PRIMARY KEY,listId REFERENCES Playlist(id) ON DELETE CASCADE,trackId,databaseUuid,nextEntityId,membershipReference,UNIQUE(listId,databaseUuid,trackId));
    CREATE TRIGGER remove_entry BEFORE DELETE ON PlaylistEntity BEGIN UPDATE PlaylistEntity SET nextEntityId=OLD.nextEntityId WHERE listId=OLD.listId AND nextEntityId=OLD.id; END;
  `)
  db.close()
  const mutate = (request: Omit<Parameters<typeof mutateEngineDesktop>[0], 'sourcePath'>) =>
    mutateEngineDesktop({ ...request, sourcePath })
  const create = async (name: string, parentExternalId?: string) =>
    (await mutate({ operation: 'create-playlist', name, parentExternalId })).externalId!
  return { root, sourcePath, dir, storageDir, mutate, create }
}

async function audio(dir: string, name: string) {
  const bytes = Buffer.alloc(44 + 16000)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8000, 24)
  bytes.writeUInt32LE(16000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(16000, 40)
  const file = path.join(dir, name)
  await writeFile(file, bytes)
  return file
}

describe('Engine DJ desktop', () => {
  it('keeps nested playlists selectable and moves siblings without breaking the linked list', async () => {
    const { mutate, sourcePath, create } = await fixture()
    const first = await create('A'),
      second = await create('B'),
      child = await create('Child', first)
    await mutate({ operation: 'move', externalId: second, parentExternalId: first, seq: 1 })
    await expect(
      mutate({ operation: 'move', externalId: first, parentExternalId: child })
    ).rejects.toThrow()
    await mutate({ operation: 'rename', externalId: child, name: 'C' })
    const tree = buildExternalLibraryBrowserTree(await readEngineDesktop(sourcePath)).treeNodes
    expect(tree[1]).toMatchObject({
      isFolder: false,
      acceptsChildPlaylists: true,
      children: [{ name: 'B' }, { name: 'C' }]
    })
    await mutate({ operation: 'delete', externalId: first })
    expect((await readEngineDesktop(sourcePath)).playlists).toEqual([])
  })
  it('preserves smartlist parents and mixed sibling order across rename, move and delete', async () => {
    const { sourcePath, create, mutate } = await fixture()
    const a = await create('A'),
      ab = await create('AB'),
      leaf = await create('Leaf', a)
    const db = new DatabaseSync(sourcePath)
    db.exec(`CREATE TABLE Smartlist(listUuid PRIMARY KEY,title,parentPlaylistPath,nextPlaylistPath,nextListUuid,rules,
      UNIQUE(parentPlaylistPath,nextPlaylistPath,nextListUuid));
      CREATE VIEW PlaylistPath AS WITH RECURSIVE paths(id,path) AS (
        SELECT id,title||';' FROM Playlist WHERE parentListId=0 UNION ALL
        SELECT p.id,paths.path||p.title||';' FROM Playlist p JOIN paths ON p.parentListId=paths.id
      ) SELECT * FROM paths;
      INSERT INTO Smartlist VALUES('intro','Intro','','A;','','{}'),
        ('inner','Inner','A;','A;Leaf;','','{}'),('tail','Tail','AB;','','','{}')`)
    db.close()
    const names = async (parent: string | null) =>
      (await readEngineDesktop(sourcePath)).playlists
        .filter((p) => p.parentId === parent)
        .map((p) => p.name)
    await mutate({ operation: 'rename', externalId: a, name: 'New' })
    expect(await names(null)).toEqual(['Intro', 'New', 'AB'])
    expect(await names(a)).toEqual(['Inner', 'Leaf'])
    await mutate({ operation: 'move', externalId: a, parentExternalId: ab, seq: 2 })
    expect(await names(null)).toEqual(['Intro', 'AB'])
    expect(await names(ab)).toEqual(['Tail', 'New'])
    expect(await names(a)).toEqual(['Inner', 'Leaf'])
    await expect(mutate({ operation: 'delete', externalId: a })).rejects.toThrow('包含智能歌单')
    await mutate({ operation: 'delete', externalId: leaf })
    expect(await names(a)).toEqual(['Inner'])
  })
  it('round-trips audio, markers, reorders, duplicate imports and library-only drops', async () => {
    const { mutate, sourcePath, dir, storageDir, create } = await fixture()
    const externalId = await create('Set'),
      other = await create('Other')
    const a = await audio(dir, 'A.wav'),
      b = await audio(dir, 'B.wav')
    const add = {
      operation: 'write-tracks' as const,
      externalId,
      storageDir,
      trackPaths: [a, b],
      trackMetadata: [
        {
          storedPath: a,
          key: '8A',
          hotCues: [{ slot: 2, sec: 0.25, label: '副歌', color: '#ff3030' }],
          memoryCues: [{ sec: 0.5, isLoop: true, loopEndSec: 0.75 }]
        }
      ]
    }
    expect(await mutate(add)).toMatchObject({ addedCount: 2 })
    expect(await mutate(add)).toMatchObject({ addedCount: 0, skippedDuplicateCount: 2 })
    expect(await readdir(storageDir)).toHaveLength(2)
    const snap = await readEngineDesktop(sourcePath)
    const tracks = hydrateEngineTracks(sourcePath, snap.tracks)
    const playlistId = getPlaylistNumericId({ id: externalId })
    const rows = buildExternalLibraryBrowserTracks({ ...snap, tracks }, playlistId).tracks
    expect(rows[0]).toMatchObject({
      key: 'Am',
      filePath: path.join(storageDir, 'A.wav'),
      hotCues: [{ slot: 2, sec: 0.25, color: '#ff3030', label: '副歌' }],
      memoryCues: [{ isLoop: true, loopEndSec: 0.75 }]
    })
    await mutate({
      operation: 'reorder-tracks',
      externalId,
      targetIndex: 2,
      rowKeys: [rows[0].rowKey]
    })
    await expect(
      mutate({ operation: 'remove-tracks', externalId, rowKeys: [rows[0].rowKey] })
    ).rejects.toThrow()
    const next = buildExternalLibraryBrowserTracks(
      await readEngineDesktop(sourcePath),
      playlistId
    ).tracks
    expect(next.map((t) => t.fileName)).toEqual(['B.wav', 'A.wav'])
    await mutate({
      operation: 'write-tracks',
      externalId: other,
      sourcePlaylistId: playlistId,
      trackPaths: [next[0].filePath]
    })
    await mutate({ operation: 'remove-tracks', externalId, rowKeys: [next[0].rowKey] })
    await expect(
      mutate({
        operation: 'write-tracks',
        externalId: other,
        sourcePlaylistId: playlistId,
        trackPaths: [next[0].filePath]
      })
    ).rejects.toThrow()
    expect((await readEngineDesktop(sourcePath)).tracks).toHaveLength(2)
  })
  it('maps additional memory cues to free pads and rolls back imports that cannot fit', async () => {
    const { mutate, sourcePath, dir, storageDir, create } = await fixture()
    const externalId = await create('Cues')
    const file = await audio(dir, 'Two memories.wav')
    const hotCues = [{ slot: 0, sec: 0.1, label: 'Original' }]
    const memoryCues = [
      { sec: 0.2 },
      { sec: 0.3, comment: 'Build', color: '#ff3030' },
      { sec: 0.4, comment: 'Drop' }
    ]
    const request = {
      operation: 'write-tracks' as const,
      externalId,
      storageDir,
      trackPaths: [file],
      trackMetadata: [{ storedPath: file, hotCues, memoryCues }]
    }
    await expect(
      mutate({
        ...request,
        trackMetadata: [{ storedPath: file, hotCues, memoryCues: Array(9).fill({ sec: 0.2 }) }]
      })
    ).rejects.toThrow('空闲 Hot Cue')
    expect(await readdir(storageDir)).toEqual([])
    expect((await readEngineDesktop(sourcePath)).tracks).toEqual([])
    expect(await mutate(request)).toMatchObject({ addedCount: 1, mappedMemoryCueCount: 2 })
    const { tracks } = await readEngineDesktop(sourcePath)
    expect(hydrateEngineTracks(sourcePath, tracks)[0].cues).toMatchObject([
      { kind: 'hotCue', slot: 0, positionMs: 100, name: 'Original' },
      { kind: 'hotCue', slot: 1, positionMs: 300, name: 'Build', color: '#ff3030' },
      { kind: 'hotCue', slot: 2, positionMs: 400, name: 'Drop' },
      { kind: 'memory', positionMs: 200 }
    ])
    const retry = await mutate(request)
    expect(retry.skippedDuplicateCount).toBe(1)
    expect(retry.mappedMemoryCueCount).toBeUndefined()
  })
  it('round-trips a tempo change and nonzero bar phase using the native beat banks', () => {
    const clips = [
      { startSec: 0, anchorSec: 0.125, bpm: 120, downbeatBeatOffset: 1 },
      { startSec: 4.125, anchorSec: 4.125, bpm: 100, downbeatBeatOffset: 1 }
    ]
    const map = createSongBeatGridMapV2FromClips(clips, 'manual')
    const beatData = encodeEngineBeatGrid(map, 44100, 441000)
    expect(decodeEnginePerformance({ beatData }).cues).toEqual([
      { kind: 'grid', positionMs: 125, bpm: 120, downbeatBeatOffset: 1 },
      { kind: 'grid', positionMs: 4125, bpm: 100, downbeatBeatOffset: 1 }
    ])
  })
  it('preserves silence, peak amplitude and frequency bands across the 1024 native columns', () => {
    const levels = Uint8Array.of(0, 128, 255)
    const surface = {
      surfaceKind: 'listPreview' as const,
      version: 1,
      parameterVersion: 1,
      duration: 3,
      sampleRate: 44100,
      detailRate: 1,
      overviewRate: 1,
      colorRateDivisor: 1,
      bodyRateDivisor: 1,
      detailPeakTop: levels,
      detailPeakBottom: levels,
      overviewTop: levels,
      overviewBottom: levels,
      detailBody: levels,
      colorIndex: levels,
      colorLow: Uint8Array.of(255, 255, 0),
      colorMid: Uint8Array.of(255, 0, 255),
      colorHigh: levels,
      colorRed: levels,
      colorGreen: levels,
      colorBlue: levels
    }
    const preview = decodeEngineOverview(encodeEngineOverview(surface, 132300), 3)!
    expect(preview.nativeColorSource).toBe('engineDj')
    expect(preview.colorLow).toHaveLength(1024)
    expect([
      preview.colorLow[0],
      preview.colorLow[512],
      preview.colorMid[1023],
      preview.colorHigh[512]
    ]).toEqual([0, 128, 255, 64])
  })
  it('opens nested smartlists, reevaluates native rules and treats values literally', async () => {
    const { sourcePath, create } = await fixture()
    const parent = await create('Sets')
    const db = new DatabaseSync(sourcePath)
    db.exec(`CREATE TABLE Smartlist(listUuid,title,parentPlaylistPath,nextPlaylistPath,nextListUuid,rules);
      CREATE VIEW PlaylistPath AS SELECT id,title || ';' AS path FROM Playlist;
      INSERT INTO Track(id,title,bpmAnalyzed,path) VALUES(1,'Summer Mix',128,'1.wav'),(2,'Winter Mix',99,'2.wav'),(3,'Live',129,'3.wav')`)
    const insert = db.prepare("INSERT INTO Smartlist VALUES(?,?,'Sets;','','',?)")
    const rules = [
      { v: '2.21.0', col: 'title', con: 'LIKE', param: "'%Mix%'" },
      { v: '2.21.0', col: 'ROUND(bpmAnalyzed)', con: 'BETWEEN', param: '120 AND 130' }
    ]
    insert.run('one', 'Summer', JSON.stringify({ rv: 2, match: 'all', rules }))
    expect(engineSmartlistMembers(db, '', 'one')).toEqual(['1'])
    db.exec('UPDATE Track SET bpmAnalyzed=125 WHERE id=2')
    expect(engineSmartlistMembers(db, '', 'one')).toEqual(['1', '2'])
    const update = db.prepare("UPDATE Smartlist SET rules=? WHERE listUuid='one'")
    for (const v of ['2.21.1', '2.21.2', '3.0.0', '3.0.1', '3.0.2', '3.0.3']) {
      update.run(
        JSON.stringify({ rv: 2, match: 'all', rules: rules.map((rule) => ({ ...rule, v })) })
      )
      expect(engineSmartlistMembers(db, '', 'one')).toEqual(['1', '2'])
    }
    for (const invalid of [{ col: 'unknownColumn' }, { con: 'unknownOp' }, { v: '3.x' }]) {
      const rule = { ...rules[0], v: '3.0.3', ...invalid }
      update.run(JSON.stringify({ rv: 2, match: 'all', rules: [rule] }))
      expect(() => engineSmartlistMembers(db, '', 'one')).toThrow(
        'ENGINE_SMARTLIST_RULES_UNSUPPORTED'
      )
    }
    update.run(JSON.stringify({ rv: 2, match: 'all', rules }))
    insert.run('invalid', 'Future', JSON.stringify({ rv: 8, match: 'all', rules }))
    expect(() => engineSmartlistMembers(db, '', 'invalid')).toThrow()
    insert.run(
      'quoted',
      'Quoted',
      JSON.stringify({
        rv: 1,
        match: 'one',
        rules: [{ v: '2.20.0', col: 'title', con: '=', param: "'x\' OR 1=1 --'" }]
      })
    )
    expect(engineSmartlistMembers(db, '', 'quoted')).toEqual([])
    db.close()
    const { treeNodes } = buildExternalLibraryBrowserTree(await readEngineDesktop(sourcePath))
    expect(treeNodes.find((p) => p.externalId === parent)?.children?.[0]).toMatchObject({
      name: 'Summer',
      isSmartPlaylist: true,
      canBrowseSmartPlaylist: true
    })
  })
  it('uses inline performance data in Database2 schema v2', async () => {
    const { sourcePath, dir, storageDir, create, mutate } = await fixture()
    const db = new DatabaseSync(sourcePath)
    db.exec(
      'UPDATE Information SET schemaVersionMajor=2,schemaVersionMinor=21; DROP TRIGGER performance; DROP TABLE PerformanceData; ALTER TABLE Track ADD COLUMN beatData BLOB; ALTER TABLE Track ADD COLUMN trackData BLOB; ALTER TABLE Track ADD COLUMN quickCues BLOB; ALTER TABLE Track ADD COLUMN loops BLOB'
    )
    db.close()
    const externalId = await create('Set')
    const file = await audio(dir, 'V2.wav')
    await mutate({
      operation: 'write-tracks',
      externalId,
      storageDir,
      trackPaths: [file],
      trackMetadata: [{ storedPath: file, hotCues: [{ slot: 7, sec: 0.2 }] }]
    })
    const { tracks } = await readEngineDesktop(sourcePath)
    expect(hydrateEngineTracks(sourcePath, tracks)[0].cues).toMatchObject([
      { kind: 'hotCue', slot: 7, positionMs: 200 }
    ])
  })
  it('rolls back new files and refuses writes while the desktop app is running', async () => {
    const { mutate, sourcePath, dir, storageDir, create } = await fixture()
    const externalId = await create('Set')
    const a = await audio(dir, 'A.wav')
    await expect(
      mutate({
        operation: 'write-tracks',
        externalId,
        storageDir,
        trackPaths: [a, path.join(dir, 'missing.wav')]
      })
    ).rejects.toThrow()
    expect(await readdir(storageDir)).toEqual([])
    expect((await readEngineDesktop(sourcePath)).tracks).toEqual([])
    vi.mocked(assertEngineClosed).mockRejectedValueOnce(new Error('Engine DJ'))
    await expect(create('Blocked')).rejects.toThrow('Engine DJ')
    expect((await readEngineDesktop(sourcePath)).playlists).toHaveLength(1)
  })
  it('detects disconnected entries instead of guessing their order', () => {
    expect(() =>
      orderedEngineRows([
        { id: 1, next: 0 },
        { id: 2, next: 2 }
      ])
    ).toThrow()
  })
})

it('allows a playlist edit while audio is staged outside the Engine write transaction', async () => {
  const { sourcePath, dir, storageDir, create, mutate } = await fixture()
  const target = await create('Target')
  const file = await audio(dir, 'Background.wav')
  let prepared!: () => void
  let continueImport!: () => void
  const entered = new Promise<void>((resolve) => {
    prepared = resolve
  })
  const hold = new Promise<void>((resolve) => {
    continueImport = resolve
  })
  const importJob = mutateEngineDesktop(
    {
      sourcePath,
      operation: 'write-tracks',
      externalId: target,
      storageDir,
      trackPaths: [file]
    },
    async () => {
      prepared()
      await hold
      throw new Error('Audio analysis cancelled')
    }
  )
  const failed = expect(importJob).rejects.toThrow('Audio analysis cancelled')
  await entered
  try {
    await expect(
      mutate({ operation: 'rename', externalId: target, name: 'Renamed target' })
    ).resolves.toMatchObject({ externalId: target })
  } finally {
    continueImport()
  }
  await failed
  expect(await readdir(storageDir)).toEqual([])
  expect((await readEngineDesktop(sourcePath)).playlists[0].name).toBe('Renamed target')
})

it('keeps audio committed to a second Engine database when the first import rolls back', async () => {
  const a = await fixture()
  const b = await fixture()
  const aTarget = await a.create('First')
  const bTarget = await b.create('Second')
  const file = await audio(a.dir, 'Shared.wav')
  let prepared!: () => void
  let releaseImport!: () => void
  const entered = new Promise<void>((resolve) => {
    prepared = resolve
  })
  const hold = new Promise<void>((resolve) => {
    releaseImport = resolve
  })
  const request = {
    operation: 'write-tracks' as const,
    storageDir: a.storageDir,
    trackPaths: [file]
  }
  const importJob = mutateEngineDesktop(
    { ...request, sourcePath: a.sourcePath, externalId: aTarget },
    async () => {
      prepared()
      await hold
      throw new Error('First import failed')
    }
  )
  const failed = expect(importJob).rejects.toThrow('First import failed')
  await entered
  try {
    await expect(b.mutate({ ...request, externalId: bTarget })).resolves.toMatchObject({
      addedCount: 1
    })
  } finally {
    releaseImport()
  }
  await failed
  expect(await readdir(a.storageDir)).toEqual(['Shared.wav'])
  expect((await readEngineDesktop(b.sourcePath)).tracks[0].filePath).toBe(
    path.join(a.storageDir, 'Shared.wav')
  )
})

it('updates performance mix cues on an existing Engine track when syncMixCues is enabled', async () => {
  const { sourcePath, dir, storageDir, create, mutate } = await fixture()
  const firstList = await create('Original')
  const file = await audio(dir, 'Existing.wav')
  await mutate({
    operation: 'write-tracks',
    externalId: firstList,
    storageDir,
    trackPaths: [file]
  })
  const storedPath = (await readEngineDesktop(sourcePath)).tracks[0].filePath

  const setList = await create('Mixtape Set')
  await mutate({
    operation: 'write-tracks',
    externalId: setList,
    storageDir,
    trackPaths: [storedPath],
    syncMixCues: true,
    trackMetadata: [
      {
        storedPath,
        hotCues: [
          { slot: 5, sec: 0.5, label: 'MIX-IN', color: '#28e214' },
          { slot: 6, sec: 1.5, label: 'MIX-OUT', color: '#e62828' }
        ],
        memoryCues: [{ sec: 0.5, comment: 'MIX-IN', color: '#28e214' }]
      }
    ]
  })

  const snapshot = await readEngineDesktop(sourcePath)
  expect(snapshot.tracks).toHaveLength(1)
  expect(hydrateEngineTracks(sourcePath, snapshot.tracks)[0].cues).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'hotCue', slot: 5, positionMs: 500, name: 'MIX-IN' }),
      expect.objectContaining({ kind: 'hotCue', slot: 6, positionMs: 1500, name: 'MIX-OUT' })
    ])
  )
})

it.each([
  [0, 44],
  [1, 44],
  [2, 44],
  [3, 68],
  [4, 68]
])('chooses a compatible trackData size for an empty 3.0.%i library', async (patch, size) => {
  const { sourcePath, dir, storageDir, create, mutate } = await fixture()
  const db = new DatabaseSync(sourcePath)
  db.prepare('UPDATE Information SET schemaVersionPatch=?').run(patch)
  db.close()
  const externalId = await create('First')
  const file = await audio(dir, 'Sample.wav')
  await mutate({
    operation: 'write-tracks',
    storageDir,
    externalId,
    trackPaths: [file],
    trackMetadata: [{ storedPath: file, hotCues: [{ slot: 1, sec: 0.4 }] }]
  })
  const saved = new DatabaseSync(sourcePath, { readOnly: true })
  try {
    expect(
      unpack(saved.prepare('SELECT trackData FROM PerformanceData').get()?.trackData)
    ).toHaveLength(size)
  } finally {
    saved.close()
  }
})

it.each([44, 68])(
  'preserves a %i-byte native record and saved loops during a Mixtape cue sync',
  async (length) => {
    const { sourcePath, dir, storageDir, create, mutate } = await fixture()
    const externalId = await create('Mix')
    const file = await audio(dir, 'Original.wav')
    const other = await audio(dir, 'New.wav')
    await mutate({
      operation: 'write-tracks',
      storageDir,
      externalId,
      trackPaths: [file],
      trackMetadata: [
        { storedPath: file, memoryCues: [{ sec: 0.25, isLoop: true, loopEndSec: 0.5 }] }
      ]
    })

    const native = Buffer.alloc(length, 0x2a)
    native.writeDoubleBE(8000)
    native.writeBigInt64BE(8000n, 8)
    native.writeInt32BE(1, 16)
    const header = Buffer.alloc(4)
    header.writeUInt32BE(length)
    const original = Buffer.concat([header, deflateSync(native)])
    const db = new DatabaseSync(sourcePath)
    db.prepare('UPDATE PerformanceData SET trackData=? WHERE trackId=1').run(original)
    const loops = db.prepare('SELECT loops FROM PerformanceData WHERE trackId=1').get()?.loops
    db.close()
    await mutate({
      operation: 'write-tracks',
      storageDir,
      externalId,
      trackPaths: [file, other],
      syncMixCues: true,
      trackMetadata: [file, other].map((storedPath) => ({
        storedPath,
        hotCues: [{ slot: 5, sec: 0.5, label: 'MIX-IN' }]
      }))
    })
    const check = new DatabaseSync(sourcePath, { readOnly: true })
    try {
      const rows = check
        .prepare('SELECT trackData,loops FROM PerformanceData ORDER BY trackId')
        .all()
      expect(rows[0].trackData).toEqual(new Uint8Array(original))
      expect(rows[0].loops).toEqual(loops)
      expect(unpack(rows[1].trackData)).toHaveLength(length)
    } finally {
      check.close()
    }
    const { tracks } = await readEngineDesktop(sourcePath)
    expect(hydrateEngineTracks(sourcePath, tracks)[0].cues).toContainEqual(
      expect.objectContaining({ kind: 'hotCue', slot: 5, positionMs: 500, name: 'MIX-IN' })
    )
  }
)

it('rolls back audio and reports the database version when a native performance row is missing', async () => {
  const { sourcePath, dir, storageDir, create, mutate } = await fixture()
  const externalId = await create('Mix')
  const file = await audio(dir, 'Missing.wav')
  const db = new DatabaseSync(sourcePath)
  db.exec('UPDATE Information SET schemaVersionPatch=3; DROP TRIGGER performance')
  db.close()
  await expect(
    mutate({
      operation: 'write-tracks',
      storageDir,
      externalId,
      trackPaths: [file],
      trackMetadata: [{ storedPath: file, hotCues: [{ slot: 1, sec: 0.5 }] }]
    })
  ).rejects.toThrow(/分析记录.*3\.0\.3.*m\.db/)
  expect((await readEngineDesktop(sourcePath)).tracks).toHaveLength(0)
  expect(await readdir(storageDir)).toEqual([])
})

it('accepts compatible new versions and rejects incompatible tables with the full version', async () => {
  const { sourcePath, create } = await fixture()
  const db = new DatabaseSync(sourcePath)
  db.exec('UPDATE Information SET schemaVersionMajor=4,schemaVersionMinor=1,schemaVersionPatch=7')
  db.close()
  await create('Compatible')
  const incomplete = new DatabaseSync(sourcePath)
  incomplete.exec('ALTER TABLE Playlist DROP COLUMN lastEditTime')
  incomplete.close()
  await expect(create('Blocked')).rejects.toThrow(/Playlist.*lastEditTime.*4\.1\.7.*m\.db/)
  expect((await readEngineDesktop(sourcePath)).playlists.map((item) => item.name)).toEqual([
    'Compatible'
  ])
})
