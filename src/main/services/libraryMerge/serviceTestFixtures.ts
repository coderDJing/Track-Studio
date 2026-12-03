import { afterEach } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readManifestFile, writeManifest } from '../../databaseManifest'

type SqliteDatabase = InstanceType<typeof import('better-sqlite3')>

const Database = require('better-sqlite3') as typeof import('better-sqlite3')
const tempRoots: string[] = []

export const makeRoot = async (name: string): Promise<string> => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), `frkb-library-merge-${name}-`))
  tempRoots.push(root)
  await fs.mkdir(path.join(root, 'library'), { recursive: true })
  const db = new Database(path.join(root, 'FRKB.database.sqlite'))
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE fingerprints (mode TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (mode, hash));
      CREATE TABLE song_cache (
        list_root TEXT NOT NULL,
        file_path TEXT NOT NULL,
        size INTEGER NOT NULL,
        mtime_ms INTEGER NOT NULL,
        info_json TEXT NOT NULL,
        PRIMARY KEY (list_root, file_path)
      );
      CREATE TABLE cover_index (
        list_root TEXT NOT NULL,
        file_path TEXT NOT NULL,
        hash TEXT NOT NULL,
        ext TEXT NOT NULL,
        PRIMARY KEY (list_root, file_path)
      );
      CREATE TABLE mixtape_items (
        id TEXT PRIMARY KEY,
        playlist_uuid TEXT NOT NULL,
        file_path TEXT NOT NULL,
        mix_order INTEGER NOT NULL,
        origin_playlist_uuid TEXT,
        origin_path_snapshot TEXT,
        info_json TEXT,
        created_at_ms INTEGER NOT NULL,
        FOREIGN KEY (playlist_uuid) REFERENCES library_nodes(uuid) ON DELETE CASCADE
      );
      CREATE TABLE mixtape_projects (
        playlist_uuid TEXT PRIMARY KEY,
        mix_mode TEXT NOT NULL DEFAULT 'stem',
        stem_mode TEXT NOT NULL DEFAULT '4stems',
        stem_profile TEXT NOT NULL DEFAULT 'quality',
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        info_json TEXT,
        FOREIGN KEY (playlist_uuid) REFERENCES library_nodes(uuid) ON DELETE CASCADE
      );
      CREATE TABLE mixtape_waveform_cache (list_root TEXT PRIMARY KEY);
      CREATE TABLE mixtape_raw_waveform_cache (list_root TEXT PRIMARY KEY);
      CREATE TABLE mixtape_stem_assets (list_root TEXT PRIMARY KEY);
      CREATE TABLE mixtape_stem_waveform_cache (list_root TEXT PRIMARY KEY);
      CREATE TABLE library_stem_assets (library_root TEXT PRIMARY KEY);
      CREATE TABLE set_items (
        id TEXT PRIMARY KEY,
        playlist_uuid TEXT NOT NULL,
        file_path TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        origin_playlist_uuid TEXT,
        origin_path_snapshot TEXT,
        analysis_json TEXT,
        created_at_ms INTEGER NOT NULL,
        FOREIGN KEY (playlist_uuid) REFERENCES library_nodes(uuid) ON DELETE CASCADE
      );
      CREATE TABLE recycle_bin_records (
        file_path TEXT PRIMARY KEY,
        deleted_at_ms INTEGER NOT NULL,
        original_playlist_path TEXT,
        original_file_name TEXT,
        source_type TEXT
      );
      CREATE TABLE library_nodes (
        uuid TEXT PRIMARY KEY,
        parent_uuid TEXT,
        dir_name TEXT NOT NULL,
        node_type TEXT NOT NULL,
        sort_order INTEGER,
        FOREIGN KEY (parent_uuid) REFERENCES library_nodes(uuid) ON DELETE CASCADE
      );
      PRAGMA user_version = 35;
    `)
    const insertNode = db.prepare(
      'INSERT INTO library_nodes (uuid, parent_uuid, dir_name, node_type, sort_order) VALUES (?, ?, ?, ?, ?)'
    )
    insertNode.run('root', null, 'library', 'root', 1)
    for (const [name, order] of [
      ['FilterLibrary', 1],
      ['CuratedLibrary', 2],
      ['SetLibrary', 3],
      ['MixtapeLibrary', 4],
      ['RecordingLibrary', 5],
      ['RecycleBin', 6]
    ] as const) {
      insertNode.run(`${name}-uuid`, 'root', name, 'library', order)
      await fs.mkdir(path.join(root, 'library', name), { recursive: true })
    }
  } finally {
    db.close()
  }
  await writeManifest(root, '1.2.1')
  return root
}

export const openDb = (root: string): SqliteDatabase =>
  new Database(path.join(root, 'FRKB.database.sqlite'), { fileMustExist: true })

export const updateManifest = async (
  root: string,
  changes: Record<string, unknown>
): Promise<void> => {
  const manifestPath = path.join(root, 'FRKB.database.frkbdb')
  const manifest = await readManifestFile(manifestPath)
  await fs.writeFile(manifestPath, `${JSON.stringify({ ...manifest, ...changes })}\n`, 'utf8')
}

export const addSongList = async (params: {
  root: string
  parentName: string
  playlistName: string
  fileName: string
  content: string
  withCache?: boolean
  coreLibraryName?: 'FilterLibrary' | 'CuratedLibrary'
}) => {
  const coreLibraryName = params.coreLibraryName || 'FilterLibrary'
  const db = openDb(params.root)
  try {
    const core = db
      .prepare(
        'SELECT uuid FROM library_nodes WHERE parent_uuid IS NOT NULL AND dir_name = ? LIMIT 1'
      )
      .get(coreLibraryName) as { uuid: string }
    const existingDirectory = db
      .prepare('SELECT uuid FROM library_nodes WHERE parent_uuid = ? AND dir_name = ? LIMIT 1')
      .get(core.uuid, params.parentName) as { uuid: string } | undefined
    const directoryUuid =
      existingDirectory?.uuid || `${params.parentName}-dir-${Math.random().toString(16).slice(2)}`
    const playlistUuid = `${params.playlistName}-list-${Math.random().toString(16).slice(2)}`
    if (!existingDirectory) {
      db.prepare(
        'INSERT INTO library_nodes (uuid, parent_uuid, dir_name, node_type, sort_order) VALUES (?, ?, ?, ?, ?)'
      ).run(directoryUuid, core.uuid, params.parentName, 'dir', 100)
    }
    db.prepare(
      'INSERT INTO library_nodes (uuid, parent_uuid, dir_name, node_type, sort_order) VALUES (?, ?, ?, ?, ?)'
    ).run(playlistUuid, directoryUuid, params.playlistName, 'songList', 100)
    const songListRoot = path.join(
      params.root,
      'library',
      coreLibraryName,
      params.parentName,
      params.playlistName
    )
    await fs.mkdir(songListRoot, { recursive: true })
    const filePath = path.join(songListRoot, params.fileName)
    await fs.writeFile(filePath, params.content, 'utf8')
    const stat = await fs.stat(filePath)
    if (params.withCache) {
      db.prepare(
        'INSERT INTO song_cache (list_root, file_path, size, mtime_ms, info_json) VALUES (?, ?, ?, ?, ?)'
      ).run(
        path.join('library', coreLibraryName, params.parentName, params.playlistName),
        params.fileName,
        stat.size,
        stat.mtimeMs,
        JSON.stringify({ filePath, bpm: 126, key: '8A', hotCues: [{ start: 1 }] })
      )
      db.prepare('INSERT INTO fingerprints (mode, hash) VALUES (?, ?)').run(
        'file',
        `hash-${params.fileName}`
      )
      db.prepare(
        'INSERT INTO cover_index (list_root, file_path, hash, ext) VALUES (?, ?, ?, ?)'
      ).run(
        path.join('library', coreLibraryName, params.parentName, params.playlistName),
        params.fileName,
        `cover-${params.fileName}`,
        '.jpg'
      )
    }
    return { songListRoot, filePath, playlistUuid }
  } finally {
    db.close()
  }
}

export const addEmptySongList = async (params: {
  root: string
  parentName: string
  playlistName: string
}) => {
  const db = openDb(params.root)
  try {
    const filter = db
      .prepare(
        'SELECT uuid FROM library_nodes WHERE parent_uuid IS NOT NULL AND dir_name = ? LIMIT 1'
      )
      .get('FilterLibrary') as { uuid: string }
    const directoryUuid = `empty-dir-${Math.random().toString(16).slice(2)}`
    const playlistUuid = `empty-list-${Math.random().toString(16).slice(2)}`
    db.prepare(
      'INSERT INTO library_nodes (uuid, parent_uuid, dir_name, node_type, sort_order) VALUES (?, ?, ?, ?, ?)'
    ).run(directoryUuid, filter.uuid, params.parentName, 'dir', 100)
    db.prepare(
      'INSERT INTO library_nodes (uuid, parent_uuid, dir_name, node_type, sort_order) VALUES (?, ?, ?, ?, ?)'
    ).run(playlistUuid, directoryUuid, params.playlistName, 'songList', 100)
    const songListRoot = path.join(
      params.root,
      'library',
      'FilterLibrary',
      params.parentName,
      params.playlistName
    )
    await fs.mkdir(songListRoot, { recursive: true })
    return { songListRoot, playlistUuid }
  } finally {
    db.close()
  }
}

export const addSetList = async (params: {
  root: string
  playlistName: string
  fileName: string
  content: string
}) => {
  const db = openDb(params.root)
  try {
    const core = db
      .prepare('SELECT uuid FROM library_nodes WHERE dir_name = ? LIMIT 1')
      .get('SetLibrary') as { uuid: string }
    const playlistUuid = `set-list-${Math.random().toString(16).slice(2)}`
    db.prepare(
      'INSERT INTO library_nodes (uuid, parent_uuid, dir_name, node_type, sort_order) VALUES (?, ?, ?, ?, ?)'
    ).run(playlistUuid, core.uuid, params.playlistName, 'setList', 100)
    await fs.mkdir(path.join(params.root, 'library', 'SetLibrary', params.playlistName), {
      recursive: true
    })
    const custodyDir = path.join(params.root, 'library', 'SetLibrary', '__set_custody__')
    await fs.mkdir(custodyDir, { recursive: true })
    const filePath = path.join(custodyDir, params.fileName)
    await fs.writeFile(filePath, params.content, 'utf8')
    db.prepare(
      `INSERT INTO set_items (
        id, playlist_uuid, file_path, sort_order, origin_playlist_uuid,
        origin_path_snapshot, analysis_json, created_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `set-item-${Math.random().toString(16).slice(2)}`,
      playlistUuid,
      filePath,
      1,
      null,
      null,
      JSON.stringify({ bpm: 124, hotCues: [{ start: 1 }] }),
      Date.now()
    )
    return { playlistUuid, filePath }
  } finally {
    db.close()
  }
}

export const addMixtapeList = async (params: {
  root: string
  playlistName: string
  fileName: string
  content: string
}) => {
  const db = openDb(params.root)
  try {
    const core = db
      .prepare('SELECT uuid FROM library_nodes WHERE dir_name = ? LIMIT 1')
      .get('MixtapeLibrary') as { uuid: string }
    const playlistUuid = `mixtape-list-${Math.random().toString(16).slice(2)}`
    db.prepare(
      'INSERT INTO library_nodes (uuid, parent_uuid, dir_name, node_type, sort_order) VALUES (?, ?, ?, ?, ?)'
    ).run(playlistUuid, core.uuid, params.playlistName, 'mixtapeList', 100)
    await fs.mkdir(path.join(params.root, 'library', 'MixtapeLibrary', params.playlistName), {
      recursive: true
    })
    const vaultDir = path.join(params.root, 'library', 'MixtapeLibrary', '.mixtape_vault')
    await fs.mkdir(vaultDir, { recursive: true })
    const filePath = path.join(vaultDir, params.fileName)
    await fs.writeFile(filePath, params.content, 'utf8')
    db.prepare(
      `INSERT INTO mixtape_items (
        id, playlist_uuid, file_path, mix_order, origin_playlist_uuid,
        origin_path_snapshot, info_json, created_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `mixtape-item-${Math.random().toString(16).slice(2)}`,
      playlistUuid,
      filePath,
      1,
      null,
      null,
      JSON.stringify({ filePath, gain: 1, stemStatus: 'ready', stemVocalPath: '/stale/vocal.wav' }),
      Date.now()
    )
    db.prepare(
      `INSERT INTO mixtape_projects (
        playlist_uuid, mix_mode, stem_mode, stem_profile, created_at_ms, updated_at_ms, info_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      playlistUuid,
      'stem',
      '4stems',
      'quality',
      Date.now(),
      Date.now(),
      JSON.stringify({ bpm: 128 })
    )
    return { playlistUuid, filePath }
  } finally {
    db.close()
  }
}

afterEach(async () => {
  await Promise.all(
    tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))
  )
})
