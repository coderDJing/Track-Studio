import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { mainFilePathKey } from '../../filePathComparison'
import { readImportBatches } from '../playlistImportBatchStore'
import type { LibraryMergeRowTransformContext } from './rowTransforms'

export function mergePlaylistImports(context: LibraryMergeRowTransformContext) {
  const { sourceDb, targetDb, sourceFilePathToTarget, importPlaylists } = context
  if (
    !importPlaylists ||
    !sourceDb
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='playlist_import_batches'")
      .get()
  )
    return 0
  const header = targetDb.prepare('INSERT INTO playlist_import_batches VALUES (?, ?, ?, ?)')
  const member = targetDb.prepare('INSERT OR IGNORE INTO playlist_import_members VALUES (?, ?, ?)')
  let copied = 0
  for (const playlist of importPlaylists) {
    for (const batch of readImportBatches(
      sourceDb,
      playlist.sourceUuid,
      playlist.sourceAbs
    ).reverse()) {
      const id = randomUUID()
      header.run(id, playlist.targetUuid, batch.startedAt, batch.imported)
      copied++
      for (const file of batch.filePaths) {
        const target = sourceFilePathToTarget.get(mainFilePathKey(file))
        if (!target) continue
        const name = path.relative(playlist.targetAbs, target)
        if (!name || name === '..' || name.startsWith('..' + path.sep) || path.isAbsolute(name))
          continue
        member.run(playlist.targetUuid, name.split(path.sep).join('/'), id)
      }
    }
  }
  return copied
}
