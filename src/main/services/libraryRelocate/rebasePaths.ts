import { lstatSync } from 'node:fs'
import path from 'node:path'
import { registerFilePathComparison } from '../../filePathComparison'
import { getLibraryDbPath, type SqliteDatabase } from '../../libraryDb'
import { cuePathKey, SET_BASE_KEY } from '../../setLibrarySync/trackedCues'
import { isPathInside, toRelativePathKey } from './paths'
import { LibraryRelocateError, type VerifiedLibraryFiles } from './types'

// exFAT 等卷不能精确保留原 mtime。只接续内容已逐字节核对、且原缓存仍匹配的记录。
const rebaseCacheTimes = (db: SqliteDatabase, sourcePath: string, files: VerifiedLibraryFiles) => {
  db.function(
    'relocated_mtime',
    { deterministic: true },
    (root: unknown, name: unknown, size: unknown, mtime: unknown) => {
      if (typeof root !== 'string' || typeof name !== 'string' || typeof mtime !== 'number')
        return null
      const key = toRelativePathKey(sourcePath, path.resolve(sourcePath, root, name))
      const pair = files.get(key)
      if (!pair || pair.source.size !== size || Math.abs(pair.source.mtimeMs - mtime) > 1)
        return null
      return Math.abs(pair.dest.mtimeMs - mtime) < 1 ? null : pair.dest.mtimeMs
    }
  )
  for (const table of [
    'song_cache',
    'unified_display_waveform_cache',
    'waveform_surface_cache',
    'compact_visual_waveform_cache',
    'waveform_cache',
    'mixtape_waveform_cache',
    'mixtape_raw_waveform_cache'
  ]) {
    const next = 'relocated_mtime(list_root, file_path, size, mtime_ms)'
    db.exec(`UPDATE ${table} SET mtime_ms = ${next} WHERE ${next} IS NOT NULL`)
  }
}

const rebaseSetCues = (
  db: SqliteDatabase,
  sourcePath: string,
  destPath: string,
  files?: VerifiedLibraryFiles
) => {
  const row = db
    .prepare<{ value: string }>('SELECT value FROM meta WHERE key = ?')
    .get(SET_BASE_KEY)
  if (!row) return
  const base: unknown = JSON.parse(row.value)
  if (!base || typeof base !== 'object' || !('cueFiles' in base)) return
  const cues = base.cueFiles
  if (!cues || typeof cues !== 'object') return
  const records = cues as Record<string, unknown>
  let changed = false
  for (const { file_path } of db
    .prepare<{ file_path: string }>('SELECT DISTINCT file_path FROM set_items')
    .iterate()) {
    const source = path.resolve(sourcePath, 'library', file_path)
    if (!isPathInside(source, sourcePath)) continue
    const oldKey = cuePathKey(source)
    const record = records[oldKey]
    if (!record || typeof record !== 'object' || !('signature' in record)) continue
    const pair = files?.get(toRelativePathKey(sourcePath, source))
    if (pair && record.signature === pair.source.signature) record.signature = pair.dest.signature
    const dest = path.join(destPath, path.relative(sourcePath, source))
    records[cuePathKey(dest)] = record
    delete records[oldKey]
    changed = true
  }
  if (changed)
    db.prepare('UPDATE meta SET value = ? WHERE key = ?').run(JSON.stringify(base), SET_BASE_KEY)
}

/** 只在目标库通过文件校验或整体改名后执行。事务可重试，不打开主进程的共享连接。 */
export const rebaseRelocatedPaths = (
  sourcePath: string,
  destPath: string,
  files?: VerifiedLibraryFiles
): void => {
  const dbPath = getLibraryDbPath(destPath)
  const stat = lstatSync(dbPath, { throwIfNoEntry: false })
  if (!stat) {
    if (files?.has(toRelativePathKey(destPath, dbPath))) {
      throw new LibraryRelocateError('VERIFY_FAILED', '目标数据库在校验后丢失，保留原曲库')
    }
    return
  }
  if (!stat.isFile()) throw new LibraryRelocateError('UNSUPPORTED_ENTRY', dbPath)
  const Database = require('better-sqlite3') as typeof import('better-sqlite3')
  const db = new Database(dbPath, { fileMustExist: true })
  try {
    registerFilePathComparison(db)
    db.function('relocated_path', { deterministic: true }, (value: unknown) => {
      if (
        typeof value !== 'string' ||
        !path.isAbsolute(value) ||
        !isPathInside(value, sourcePath)
      ) {
        return null
      }
      return path.join(destPath, path.relative(sourcePath, value))
    })
    db.transaction(() => {
      rebaseSetCues(db, sourcePath, destPath, files)
      if (files) rebaseCacheTimes(db, sourcePath, files)
      for (const table of ['set_items', 'mixtape_items']) {
        db.exec(`UPDATE ${table}
          SET file_path = COALESCE(relocated_path(file_path), file_path),
              origin_path_snapshot = COALESCE(relocated_path(origin_path_snapshot), origin_path_snapshot)
          WHERE relocated_path(file_path) IS NOT NULL OR relocated_path(origin_path_snapshot) IS NOT NULL`)
      }
      // 只改路径字段，保留曲名、注释中的文本和库外引用。
      for (const [table, column] of [
        ['set_items', 'analysis_json'],
        ['mixtape_items', 'info_json'],
        ['song_cache', 'info_json']
      ]) {
        const next = `relocated_path(json_extract(${column}, '$.filePath'))`
        db.exec(`UPDATE ${table}
          SET ${column} = json_set(${column}, '$.filePath', ${next})
          WHERE CASE WHEN json_valid(${column}) THEN ${next} IS NOT NULL END`)
      }
      // 展示快照含旧绝对路径，下次打开歌单时从磁盘重建。
      db.exec('DELETE FROM playlist_view_snapshot')
    })()
  } finally {
    db.close()
  }
}
