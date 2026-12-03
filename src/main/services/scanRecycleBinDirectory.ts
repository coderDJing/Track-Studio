import fs from 'node:fs/promises'
import path from 'node:path'
import { readAudioFileVersion } from './audioCopyIdentity'
import { assertRecycleBinDirectory } from './recycleBinFile'

export const scanRecycleBinDirectory = async (rootPath: string, captureVersions: boolean) => {
  const filePaths: string[] = []
  const versions = new Map<string, string>()
  const directories: string[] = []
  const rootStat = await fs.lstat(rootPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!rootStat) return { filePaths, directories, versions }
  if (!rootStat.isDirectory()) throw new Error(`Expected recycle bin directory: ${rootPath}`)
  const pending = [rootPath]
  while (pending.length > 0) {
    const current = pending.pop()
    if (!current) continue
    await assertRecycleBinDirectory(current, rootPath)
    const entries = await fs.readdir(current, { withFileTypes: true })
    for (const entry of entries) {
      const entryPath = path.join(current, entry.name)
      if (entry.isDirectory()) {
        pending.push(entryPath)
        directories.push(entryPath)
      } else if (entry.isFile()) {
        if (!captureVersions) {
          filePaths.push(entryPath)
          continue
        }
        const file = await readAudioFileVersion(entryPath, false).catch(
          (error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return undefined
            throw error
          }
        )
        if (file) {
          filePaths.push(entryPath)
          versions.set(entryPath, file.version)
        }
      }
    }
  }
  return { filePaths, directories, versions }
}
