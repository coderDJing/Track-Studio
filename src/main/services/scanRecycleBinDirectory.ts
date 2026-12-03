import fs from 'node:fs/promises'
import path from 'node:path'

export const scanRecycleBinDirectory = async (rootPath: string) => {
  const filePaths: string[] = []
  const directories: string[] = []
  const rootStat = await fs.lstat(rootPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!rootStat) return { rootExists: false, filePaths, directories }
  if (!rootStat.isDirectory()) throw new Error(`Expected recycle bin directory: ${rootPath}`)
  const pending = [rootPath]
  while (pending.length > 0) {
    const current = pending.pop()
    if (!current) continue
    const entries = await fs.readdir(current, { withFileTypes: true })
    for (const entry of entries) {
      const entryPath = path.join(current, entry.name)
      if (entry.isDirectory()) {
        pending.push(entryPath)
        directories.push(entryPath)
      } else if (entry.isFile()) {
        filePaths.push(entryPath)
      }
    }
  }
  return { rootExists: true, filePaths, directories }
}
