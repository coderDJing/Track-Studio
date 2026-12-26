import { getLibraryDb } from '../../libraryDb'
import { mainFilePathKey } from '../../filePathComparison'
import { markPlaylistViewSnapshotContentStale } from '../../libraryCacheDb/playlistViewSnapshot'
import { normalizeSongHotCues } from '../../../shared/hotCues'
import { normalizeSongMemoryCues } from '../../../shared/memoryCues'
import type { CueSet } from '../../../shared/duplicateCueMerge'
import type { LibraryTrack } from './libraryTracks'
import { emitSongHotCuesUpdated } from '../songHotCueEvents'
import { emitSongMemoryCuesUpdated } from '../songMemoryCueEvents'

const dbForCues = () => {
  const db = getLibraryDb()
  if (!db) throw Error('cue-database-unavailable')
  return db
}

function parseCues(json: string): CueSet {
  const info: unknown = JSON.parse(json)
  if (!info || typeof info !== 'object' || Array.isArray(info)) throw Error('invalid-song-info')
  const fields = info as Record<string, unknown>
  const hotCues = normalizeSongHotCues(fields.hotCues)
  const memoryCues = normalizeSongMemoryCues(fields.memoryCues)
  for (const [raw, normalized] of [
    [fields.hotCues, hotCues],
    [fields.memoryCues, memoryCues]
  ] as const) {
    if (raw == null) continue
    if (!Array.isArray(raw) || normalized.length !== raw.length) throw Error('invalid-cues')
    // A missing or invalid endpoint must not silently turn a loop into a point
    // when that copy is merged and sent to the recycle bin.
    const loops = raw.filter(
      (c: unknown) => c && typeof c === 'object' && 'isLoop' in c && c.isLoop
    )
    if (loops.length !== normalized.filter((c) => c.isLoop).length) throw Error('invalid-cues')
  }
  return { hotCues, memoryCues }
}

function readStoredCues(track: LibraryTrack, expected?: string): CueSet {
  const db = dbForCues()
  const row = db
    .prepare<{ info_json: string }>(
      'SELECT info_json FROM song_cache WHERE list_root = ? AND file_path = ?'
    )
    .get(track.listRoot, track.filePath)
  if (!row) throw Error('missing-song-cache')
  const checked = (json: string) => {
    const set = parseCues(json)
    if (expected !== undefined && JSON.stringify(set) !== expected)
      throw Error('cue-readback-failed')
    return set
  }
  const result = checked(row.info_json)
  const items = db
    .prepare<{ info_json: string | null }>(
      'SELECT info_json FROM mixtape_items WHERE frkb_file_path_key(file_path) = ?'
    )
    .all(mainFilePathKey(track.absFilePath))
  for (const item of items) {
    const set = checked(item.info_json ?? '{}')
    for (const key of ['hotCues', 'memoryCues'] as const) {
      if (
        set[key].length &&
        result[key].length &&
        JSON.stringify(set[key]) !== JSON.stringify(result[key])
      )
        throw Error('divergent-cue-definitions')
    }
    if (set.hotCues.length) result.hotCues = set.hotCues
    if (set.memoryCues.length) result.memoryCues = set.memoryCues
  }
  return result
}

export function readDuplicateCues(track: LibraryTrack): CueSet | null {
  try {
    return readStoredCues(track)
  } catch {
    return null
  }
}

export function writeDuplicateCues(track: LibraryTrack, cues: CueSet, verifyInputs: () => void) {
  const db = dbForCues()
  const hot = JSON.stringify(cues.hotCues)
  const memory = JSON.stringify(cues.memoryCues)
  const patch = "json_set(COALESCE(info_json, '{}'), '$.hotCues', json(?), '$.memoryCues', json(?))"
  db.transaction(() => {
    verifyInputs()
    const hit = db
      .prepare(
        'UPDATE song_cache SET info_json = ' + patch + ' WHERE list_root = ? AND file_path = ?'
      )
      .run(hot, memory, track.listRoot, track.filePath)
    if (hit.changes !== 1) throw Error('missing-keeper')
    db.prepare(
      'UPDATE mixtape_items SET info_json = ' + patch + ' WHERE frkb_file_path_key(file_path) = ?'
    ).run(hot, memory, mainFilePathKey(track.absFilePath))
    readStoredCues(track, JSON.stringify(cues))
  })()
  track.duplicateCues = cues
  markPlaylistViewSnapshotContentStale(track.listRoot)
  emitSongHotCuesUpdated({ filePath: track.absFilePath, hotCues: cues.hotCues })
  emitSongMemoryCuesUpdated({ filePath: track.absFilePath, memoryCues: cues.memoryCues })
}
