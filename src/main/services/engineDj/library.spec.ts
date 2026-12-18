import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { engineDatabasePath, readEngineIdentity } from './database'
import { readEngineTracks, readEngineTree } from './library'

describe('Engine DJ USB browsing', () => {
  let root: string
  let writer: DatabaseSync
  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), 'frkb-engine-test-')))
    mkdirSync(path.dirname(engineDatabasePath(root)), { recursive: true })
    mkdirSync(path.join(root, 'Music'))
    writeFileSync(path.join(root, 'Music', '现场.wav'), '')
    writer = new DatabaseSync(engineDatabasePath(root))
    writer.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE Information(uuid TEXT);
      INSERT INTO Information VALUES ('usb');
      CREATE TABLE Playlist(id INTEGER PRIMARY KEY, parentListId INTEGER, nextListId INTEGER, title TEXT);
      INSERT INTO Playlist VALUES (1,0,0,'Set'),(2,1,0,'Warmup');
      CREATE TABLE Track(id INTEGER PRIMARY KEY, path, title, filename, length, artist, album, label, genre, comment, bitrate, bpmAnalyzed, bpm, year, key, originDatabaseUuid, originTrackId);
      INSERT INTO Track(id,path,title,key,bpmAnalyzed,length) VALUES
        (1,'../Music/现场.wav','First',0,128.5,75),(2,'../Music/missing.wav','Last',1,124,60),
        (3,'../../outside.wav','Outside',NULL,NULL,0);
      CREATE TABLE PlaylistEntity(id INTEGER PRIMARY KEY, listId INTEGER, trackId INTEGER, databaseUuid TEXT, nextEntityId INTEGER);
      INSERT INTO PlaylistEntity VALUES (1,2,2,'usb',0),(2,2,1,'usb',1),(3,1,1,'usb',0);
    `)
  })
  afterEach(() => {
    writer.close()
    rmSync(root, { recursive: true, force: true })
  })
  it('reads outstanding WAL pages, nested playlists and the same track in two lists', () => {
    expect(readEngineIdentity(root)).toBe('usb')
    const tree = readEngineTree(root).treeNodes
    expect(tree[0].isAllTracks).toBe(true)
    expect(tree[1].children?.map((n) => n.id)).toEqual([1, 2])
    const { tracks } = readEngineTracks(root, 2)
    expect(tracks.map((t) => t.title)).toEqual(['First', 'Last'])
    expect(tracks[0]).toMatchObject({
      filePath: path.join(root, 'Music', '现场.wav'),
      fileMissing: false,
      key: 'C',
      bpm: 128.5,
      duration: '01:15'
    })
    expect(tracks[1]).toMatchObject({
      filePath: path.join(root, 'Music', 'missing.wav'),
      fileMissing: true
    })
    expect(readEngineTracks(root, 1).tracks[0].trackId).toBe(tracks[0].trackId)
    expect(readEngineTracks(root, tree[0].id).tracks[2]).toMatchObject({
      filePath: '',
      fileMissing: true
    })
  })
  it('opens checkpointed WAL databases without creating sidecar files on the drive', () => {
    writer.close()
    const directory = path.dirname(engineDatabasePath(root))
    expect(readdirSync(directory)).toEqual(['m.db'])
    try {
      expect(readEngineIdentity(root)).toBe('usb')
      expect(readEngineTracks(root, 2).tracks).toHaveLength(2)
      expect(readdirSync(directory)).toEqual(['m.db'])
    } finally {
      writer = new DatabaseSync(engineDatabasePath(root))
    }
  })
  it('resolves foreign references by their origin, even when local IDs collide', () => {
    writer.exec(
      "UPDATE Track SET originDatabaseUuid='other', originTrackId=2 WHERE id=1; UPDATE PlaylistEntity SET databaseUuid='other' WHERE id=1"
    )
    expect(readEngineTracks(root, 2).tracks.map((t) => t.title)).toEqual(['First', 'First'])
  })
  it('rejects damaged order chains instead of returning a partial playlist', () => {
    writer.exec('UPDATE PlaylistEntity SET nextEntityId=2 WHERE id=1')
    expect(() => readEngineTracks(root, 2)).toThrow('顺序记录不完整')
  })
  it('aggregates and deduplicates tracks across descendant playlists for a folder node', () => {
    const tree = readEngineTree(root).treeNodes
    const folder = tree[1]
    expect(folder.isFolder).toBe(true)
    expect(folder.id).toBe(-1)
    const { tracks, playlistName } = readEngineTracks(root, folder.id)
    expect(playlistName).toBe('Set')
    expect(tracks.map((t) => t.title)).toEqual(['First', 'Last'])
    expect(tracks.map((t) => t.entryIndex)).toEqual([1, 2])
  })
})
