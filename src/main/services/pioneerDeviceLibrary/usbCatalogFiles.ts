import path from 'node:path'
import { stat } from 'node:fs/promises'

export const pdbName = 'export.pdb',
  extName = 'exportExt.pdb',
  oneName = 'exportLibrary.db',
  baseName = 'exportSyncCore.db'
export const sidecars = ['-wal', '-journal', '-shm']
export const catalogNames = [
  pdbName,
  extName,
  ...[oneName, baseName].flatMap((name) => [name, ...sidecars.map((suffix) => name + suffix)])
]
const readFileRevision = async (filePath: string, optional = false) => {
  try {
    const { size, mtimeMs, ctimeMs, dev, ino } = await stat(filePath)
    return [size, mtimeMs, ctimeMs, dev, ino]
  } catch (error) {
    if (optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export function catalogFileRevisions(directory: string, required?: string) {
  return Promise.all(
    catalogNames.map(async (name) => {
      const file = path.join(directory, name)
      return [file, await readFileRevision(file, file !== required)]
    })
  )
}
