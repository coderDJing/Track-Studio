import { getLibraryDb } from '../libraryDb'

export function updateRenamedPlaylistReferences(
  entries: { item: { filePath: string }; targetPath: string }[]
) {
  const db = getLibraryDb()
  if (!db) throw new Error('Playlist database unavailable')
  db.transaction(() => {
    for (const table of ['mixtape_items', 'set_items']) {
      const find = db.prepare(
        `SELECT id FROM ${table} WHERE frkb_file_path_key(file_path) = frkb_file_path_key(?)`
      )
      const update = db.prepare(`UPDATE ${table} SET file_path = ? WHERE id = ?`)
      // Resolve every row before changing any paths. A target can also be another track's source.
      const changes = entries.flatMap(({ item, targetPath }) =>
        (find.all(item.filePath) as { id: string }[]).map(({ id }) => ({ id, targetPath }))
      )
      for (const { id, targetPath } of changes) update.run(targetPath, id)
    }
  })()
}
