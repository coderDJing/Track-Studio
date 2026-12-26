import type { SqliteDatabase } from '../../libraryDb'

/** 单曲与体检共用的派生结果。摘要与绘图数据分列，打开体检时不读取频谱。 */
export function ensureQualityCacheSchema(db: SqliteDatabase) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS audio_quality_cache (
      file_path_key TEXT PRIMARY KEY,
      version INTEGER NOT NULL,
      revision TEXT NOT NULL,
      summary TEXT NOT NULL,
      details TEXT NOT NULL,
      spectrum BLOB NOT NULL
    );
  `)
}
