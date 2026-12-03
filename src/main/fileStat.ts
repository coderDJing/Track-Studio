import fs from 'node:fs/promises'

export async function statIfPresent(filePath: string) {
  return fs.stat(filePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
}
