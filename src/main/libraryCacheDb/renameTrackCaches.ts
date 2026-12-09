import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { getLibraryDb } from '../libraryDb'
import store from '../store'
import { resolveFilePathInput, resolveListRootInput } from './pathResolvers'
import { ensureCoverIndexMigrated } from './coverIndex'
import { ensureSongCacheMigrated } from './songCache'
import { markPlaylistViewSnapshotContentStale } from './playlistViewSnapshot'

type Change = { fromPath: string; toPath: string }
type Root = NonNullable<ReturnType<typeof resolveListRootInput>>

function cacheKeys(root: Root, filePath: string) {
  const file = resolveFilePathInput(root.abs, filePath)
  if (!file) throw new Error('Invalid track cache path')
  const keys = [[root.key, file.key]]
  if (file.keyRaw) keys.push([root.key, file.keyRaw])
  if (root.legacyAbs && file.legacyAbs) {
    keys.push([root.legacyAbs, file.legacyAbs])
    if (root.abs !== root.legacyAbs || file.abs !== file.legacyAbs) keys.push([root.abs, file.abs])
  }
  return keys
}

// All files in a connected rename component are in the same directory.
export async function renameTrackCaches(listRoot: string | null, changes: Change[]) {
  const db = getLibraryDb()
  if (!db) throw new Error('Track cache database unavailable')
  const root = listRoot && resolveListRootInput(listRoot)
  if (root) {
    await ensureSongCacheMigrated(db, listRoot)
    await ensureCoverIndexMigrated(db, listRoot)
  }
  const moves = changes.map((change) => ({
    ...change,
    stagingKey: randomUUID(),
    sources: root ? cacheKeys(root, change.fromPath) : [],
    targets: root ? cacheKeys(root, change.toPath) : []
  }))
  const stagingRoot = 'batch-rename:' + randomUUID()
  db.transaction(() => {
    if (store.databaseDir) {
      const libraryRoot = path.join(store.databaseDir, 'library')
      const moveStem = db.prepare(`UPDATE library_stem_assets SET file_path = ?, updated_at_ms = ?
        WHERE frkb_file_path_key(library_root) = frkb_file_path_key(?)
        AND frkb_file_path_key(file_path) = frkb_file_path_key(?)`)
      const now = Date.now()
      for (const move of moves) moveStem.run(move.stagingKey, now, libraryRoot, move.fromPath)
      for (const move of moves) moveStem.run(move.toPath, now, libraryRoot, move.stagingKey)
    }
    if (!root) return
    for (const table of [
      'song_cache',
      'cover_index',
      'waveform_cache',
      'compact_visual_waveform_cache',
      'unified_display_waveform_cache',
      'waveform_surface_cache',
      'mixtape_waveform_cache',
      'mixtape_raw_waveform_cache',
      'mixtape_stem_waveform_cache',
      'collection_health_ignored'
    ]) {
      const moveRows = db.prepare(`UPDATE OR IGNORE ${table} SET list_root = ?, file_path = ?
        WHERE list_root = ? AND file_path = ?`)
      const finishMove = db.prepare(`UPDATE ${table} SET list_root = ?, file_path = ?
        WHERE list_root = ? AND file_path = ?`)
      const remove = db.prepare(`DELETE FROM ${table} WHERE list_root = ? AND file_path = ?`)
      for (const move of moves) {
        for (const [rootKey, fileKey] of move.sources) {
          moveRows.run(stagingRoot, move.stagingKey, rootKey, fileKey)
          // Prefer canonical rows when equivalent legacy keys are also present.
          remove.run(rootKey, fileKey)
        }
      }
      for (const move of moves) {
        for (const [rootKey, fileKey] of move.targets) remove.run(rootKey, fileKey)
        finishMove.run(...move.targets[0], stagingRoot, move.stagingKey)
      }
    }
    const updateInfo = db.prepare(`UPDATE song_cache SET info_json =
      json_set(info_json, '$.filePath', ?, '$.fileName', ?)
      WHERE list_root = ? AND file_path = ? AND json_valid(info_json)`)
    for (const move of moves)
      updateInfo.run(move.toPath, path.basename(move.toPath), ...move.targets[0])
  })()
  if (root) markPlaylistViewSnapshotContentStale(root.key)
}
