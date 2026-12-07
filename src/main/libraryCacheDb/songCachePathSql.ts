/** 查询与表达式索引必须复用同一 SQL；macOS 保留大小写。 */
export const normalizedSongCachePathSql = (
  expression: string,
  caseInsensitive = process.platform === 'win32'
): string =>
  `REPLACE(frkb_file_path_key_mode(${expression}, ${caseInsensitive ? 1 : 0}), '/', '\\')`

const INFO_PATH = "CASE WHEN json_valid(info_json) THEN json_extract(info_json, '$.filePath') END"
export const SONG_CACHE_INFO_PATH_SQL = normalizedSongCachePathSql(INFO_PATH)

type IndexDatabase = {
  prepare: (sql: string) => { get: (name: string) => unknown }
  exec: (sql: string) => unknown
}

type PathIndex = { name: string; expressions: string[] }

export const ensureSongCachePathIndexes = (
  db: IndexDatabase,
  caseInsensitive = process.platform === 'win32'
) => {
  const normalize = (expression: string) => normalizedSongCachePathSql(expression, caseInsensitive)
  ensurePathIndexes(db, 'song_cache', [
    { name: 'idx_song_cache_file_normalized', expressions: [normalize('file_path')] },
    {
      name: 'idx_song_cache_root_file_normalized',
      expressions: [normalize('list_root'), normalize('file_path')]
    },
    { name: 'idx_song_cache_info_file_path_normalized', expressions: [normalize(INFO_PATH)] }
  ])
}

export const ensureCollectionHealthPathIndexes = (
  db: IndexDatabase,
  caseInsensitive = process.platform === 'win32'
) => {
  const root = normalizedSongCachePathSql('list_root', caseInsensitive)
  for (const table of [
    'collection_health_probes',
    'collection_health_integrity',
    'collection_health_album_identity',
    'collection_health_ignored'
  ]) {
    ensurePathIndexes(db, table, [{ name: `idx_${table}_root_normalized`, expressions: [root] }])
  }
}

export function ensureRecycleBinPathIndex(db: IndexDatabase) {
  ensurePathIndexes(db, 'recycle_bin_records', [
    {
      name: 'idx_recycle_bin_path_deleted_at',
      expressions: [normalizedSongCachePathSql('file_path'), 'deleted_at_ms DESC']
    }
  ])
}

export function ensureImportMemberPathIndex(db: IndexDatabase) {
  ensurePathIndexes(db, 'playlist_import_members', [
    {
      name: 'idx_import_member_path',
      expressions: ['playlist_uuid', normalizedSongCachePathSql('relative_path')]
    }
  ])
}

// 索引记录建库时的大小写模式，跨平台打开时只重建表达式已变化的索引。
function ensurePathIndexes(db: IndexDatabase, table: string, indexes: PathIndex[]): void {
  for (const index of indexes) {
    const existing = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?")
      .get(index.name)
    const expected = `(${index.expressions.join(',')})`.replace(/\s+/g, '')
    if (
      existing &&
      typeof existing === 'object' &&
      'sql' in existing &&
      typeof existing.sql === 'string' &&
      !existing.sql.replace(/\s+/g, '').includes(expected)
    ) {
      db.exec(`DROP INDEX ${index.name}`)
    }
    db.exec(`CREATE INDEX IF NOT EXISTS ${index.name} ON ${table}(${index.expressions.join(',')})`)
  }
}
