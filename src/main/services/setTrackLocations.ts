import path from 'node:path'
import { stat } from 'node:fs/promises'
import { isNeteasePendingPath, resolveNeteaseSongIdFromPathAliases } from '../../shared/netease'
import type { SetTrackLocation, SetTrackLookup } from '../../shared/setTrackLocations'
import { hashFileSha256 } from '../curatedLibrarySync/hashFile'
import { mainFilePathKey } from '../filePathComparison'
import { getLibraryDb } from '../libraryDb'
import { getSetCustodyDirAbs, resolveSetItemAbsPath } from './setCustody'

type LocationRow = SetTrackLocation & { filePath: string; originPath: string | null }

export async function findSetTrackLocations(query: SetTrackLookup): Promise<SetTrackLocation[]> {
  if (typeof query?.filePath !== 'string') throw new Error('Invalid track path')
  const db = getLibraryDb()
  if (!db) throw new Error('SET database unavailable')
  const rows = db
    .prepare<LocationRow>(
      `
    SELECT i.id AS itemId, i.playlist_uuid AS playlistUuid, n.dir_name AS playlistName,
           i.file_path AS filePath, i.origin_path_snapshot AS originPath,
           ROW_NUMBER() OVER (
             PARTITION BY i.playlist_uuid ORDER BY i.sort_order, i.created_at_ms, i.id
           ) AS position
    FROM set_items i JOIN library_nodes n ON n.uuid = i.playlist_uuid
    WHERE n.node_type = 'setList'
    ORDER BY n.dir_name, i.playlist_uuid, position
  `
    )
    .all()
  // Older SETs can store paths relative to the library. The list exposes absolute paths.
  for (const row of rows) {
    if (!isNeteasePendingPath(row.filePath)) row.filePath = resolveSetItemAbsPath(row.filePath)
  }
  const sourcePath =
    query.filePath && !isNeteasePendingPath(query.filePath) && !query.filePath.includes('://')
      ? resolveSetItemAbsPath(query.filePath)
      : query.filePath
  const source = mainFilePathKey(sourcePath)
  const songId = resolveNeteaseSongIdFromPathAliases(query)
  const custodyPrefix = mainFilePathKey(getSetCustodyDirAbs()).replace(/\/$/, '') + '/external_'
  const sourceName = path.posix.basename(source)
  const matches = new Set<string>()
  const copies = new Set<string>()
  for (const row of rows) {
    const key = mainFilePathKey(row.filePath)
    if (
      (source && key === source) ||
      (songId && resolveNeteaseSongIdFromPathAliases(row) === songId) ||
      (query.icloudRelativePath &&
        key.startsWith(custodyPrefix) &&
        row.originPath === query.icloudRelativePath)
    ) {
      matches.add(key)
    } else if (
      path.isAbsolute(sourcePath) &&
      path.posix.basename(key) === sourceName &&
      (key.startsWith(custodyPrefix) || source.startsWith(custodyPrefix))
    ) {
      copies.add(row.filePath)
    }
  }

  // External imports preserve the filename but store a separate copy. Confirm its contents
  // before linking it to a source; two edits can share both their name and their size.
  if (copies.size) {
    const sourceStat = await stat(sourcePath).catch(() => null)
    let sourceHash: string | undefined
    for (const copy of copies) {
      if (!sourceStat?.isFile()) break
      const key = mainFilePathKey(copy)
      if (matches.has(key)) continue
      const copyStat = await stat(copy).catch(() => null)
      if (!copyStat?.isFile() || sourceStat.size !== copyStat.size) continue
      sourceHash ??= await hashFileSha256(sourcePath)
      if ((await hashFileSha256(copy)) === sourceHash) matches.add(key)
    }
  }
  return rows
    .filter((row) => matches.has(mainFilePathKey(row.filePath)))
    .map(({ itemId, playlistUuid, playlistName, position }) => ({
      itemId,
      playlistUuid,
      playlistName,
      position
    }))
}
