import type { ISongInfo } from '../../types/globals'
import type { SqliteDatabase } from '../libraryDb'
import { stripSetPlaylistOnlySongFields } from './songCacheInfoStorage'

export const SONG_CACHE_SET_FIELDS_PURGED_META_KEY = 'song_cache_set_fields_purged_v1'

function hasTable(db: SqliteDatabase, tableName: string): boolean {
  const row = db
    .prepare<{ name?: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1"
    )
    .get(tableName)
  return Boolean(row?.name)
}

function hasColumn(db: SqliteDatabase, tableName: string, columnName: string): boolean {
  const rows = db.prepare<{ name?: string }>(`PRAGMA table_info(${tableName})`).all()
  return rows.some((row) => row.name === columnName)
}

/**
 * 清理早期 SET 云同步等路径写入目录级缓存与歌单视图快照的 SET 实例专属字段（orderBlockId / setItemId）。
 * 排歌块与 SET 条目 ID 只属于具体某个 SET 歌单的 set_items / set_order_blocks 表，不能留在普通曲库缓存中。
 */
export function purgePollutedSetSongFields(db: SqliteDatabase): void {
  if (!hasTable(db, 'meta')) return
  const flag = db
    .prepare<{ value?: string }>('SELECT value FROM meta WHERE key = ?')
    .get(SONG_CACHE_SET_FIELDS_PURGED_META_KEY)
  if (flag?.value === '1') return

  db.transaction(() => {
    if (hasTable(db, 'song_cache')) {
      db.prepare(
        `UPDATE song_cache
         SET info_json = json_remove(info_json, '$.orderBlockId', '$.setItemId')
         WHERE (INSTR(info_json, '"orderBlockId"') > 0 OR INSTR(info_json, '"setItemId"') > 0)
           AND json_valid(info_json)`
      ).run()
    }

    if (hasTable(db, 'playlist_view_snapshot')) {
      const pollutedSnapshots = db
        .prepare<{ song_list_uuid: string; items_json: string }>(
          `SELECT song_list_uuid, items_json
           FROM playlist_view_snapshot
           WHERE INSTR(items_json, '"orderBlockId"') > 0 OR INSTR(items_json, '"setItemId"') > 0`
        )
        .all()
      if (pollutedSnapshots.length > 0) {
        const updateSnapshot = db.prepare(
          'UPDATE playlist_view_snapshot SET items_json = ? WHERE song_list_uuid = ?'
        )
        for (const snapshot of pollutedSnapshots) {
          try {
            const parsed: unknown = JSON.parse(snapshot.items_json)
            if (!Array.isArray(parsed)) continue
            let changed = false
            const cleaned = parsed.map((item) => {
              if (!item || typeof item !== 'object' || Array.isArray(item)) return item
              const next = stripSetPlaylistOnlySongFields(item as ISongInfo)
              if (next !== item) changed = true
              return next
            })
            if (changed) {
              updateSnapshot.run(JSON.stringify(cleaned), snapshot.song_list_uuid)
            }
          } catch {}
        }
      }
    }

    if (hasTable(db, 'set_items') && hasColumn(db, 'set_items', 'analysis_json')) {
      db.prepare(
        `UPDATE set_items
         SET analysis_json = json_remove(analysis_json, '$.orderBlockId', '$.setItemId')
         WHERE analysis_json IS NOT NULL
           AND (INSTR(analysis_json, '"orderBlockId"') > 0 OR INSTR(analysis_json, '"setItemId"') > 0)
           AND json_valid(analysis_json)`
      ).run()
    }

    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(
      SONG_CACHE_SET_FIELDS_PURGED_META_KEY,
      '1'
    )
  })()
}
