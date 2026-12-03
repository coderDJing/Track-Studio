import fs from 'node:fs/promises'
import path from 'node:path'
import { isPathInside } from '../curatedLibrarySync/paths'
import { readAudioFileVersion } from './audioCopyIdentity'

export async function assertRecycleBinDirectory(directory: string, recycleRoot: string) {
  if (!path.isAbsolute(directory) || !isPathInside(directory, recycleRoot)) {
    throw new Error('The file is outside the recycle bin')
  }
  const [root, canonicalRoot, canonicalParent] = await Promise.all([
    fs.lstat(recycleRoot),
    fs.realpath(recycleRoot),
    fs.realpath(directory)
  ])
  if (!root.isDirectory() || !isPathInside(canonicalParent, canonicalRoot)) {
    throw new Error('The file is outside the recycle bin')
  }
}

export async function checkRecycleBinFile(filePath: string, recycleRoot: string) {
  if (!path.isAbsolute(filePath) || !isPathInside(path.dirname(filePath), recycleRoot)) {
    throw new Error('The file is outside the recycle bin')
  }
  const stat = await fs.lstat(filePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!stat) return null
  await assertRecycleBinDirectory(path.dirname(filePath), recycleRoot)
  if (!stat.isFile()) throw new Error('The recycle bin entry is not a regular file')
  return stat
}

export async function unlinkRecycleBinFile(
  filePath: string,
  recycleRoot: string,
  expectedVersion: string
) {
  await assertRecycleBinDirectory(path.dirname(filePath), recycleRoot)
  const current = await readAudioFileVersion(filePath, false)
  if (current?.version !== expectedVersion) throw new Error('The recycle bin file changed')
  await fs.unlink(filePath)
}
