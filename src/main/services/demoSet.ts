import path from 'node:path'
import fs from 'node:fs'
import { getCoreFsDirName } from '../coreLibraries'
import { findLibraryNodeByPath, insertLibraryNode } from '../libraryTreeDb'
import { appendSetItems } from '../setListDb'
import { getLibraryDb } from '../libraryDb'

export type DemoSetSource = { filePath: string; originPlaylistUuid: string }

// Reference only the files copied by this initialization. Never scan an existing
// library into a demo, duplicate audio, or repopulate a demo the user edited.
export function seedDemoSet(dirPath: string, sources: DemoSetSource[]) {
  if (sources.length < 2) return
  const parentPath = path.join('library', getCoreFsDirName('SetLibrary'))
  const parent = findLibraryNodeByPath(parentPath, dirPath)
  const db = getLibraryDb()
  const dirName = 'House · Demo SET'
  const uuid = 'setLibraryDemo1'
  const folder = path.join(dirPath, parentPath, dirName)
  if (
    !parent ||
    !db ||
    fs.existsSync(folder) ||
    findLibraryNodeByPath(path.join(parentPath, dirName), dirPath)
  )
    return
  if (
    db
      .prepare('SELECT uuid FROM library_nodes WHERE uuid=? OR parent_uuid=? LIMIT 1')
      .get(uuid, parent.uuid)
  )
    return
  if (!sources.every((item) => fs.statSync(item.filePath).isFile())) return
  fs.mkdirSync(folder)
  try {
    db.transaction(() => {
      if (
        !insertLibraryNode(
          { uuid, parentUuid: parent.uuid, dirName, nodeType: 'setList', order: 1 },
          dirPath
        ) ||
        appendSetItems(uuid, sources).length !== sources.length
      )
        throw new Error('Unable to initialize demo SET')
    })()
  } catch (error) {
    fs.rmdirSync(folder)
    throw error
  }
}
