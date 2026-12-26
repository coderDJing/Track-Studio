import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'

export async function readUsbText(file: string): Promise<string | null> {
  try {
    const stat = await fs.lstat(file)
    if (!stat.isFile()) throw new Error('Invalid USB metadata file')
    return await fs.readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

// Recheck the exact bytes after staging, including a change with the same FAT timestamp.
// A failed rename must never unlink the previous user's data.
export async function publishUsbText(
  file: string,
  before: string | null,
  next: string | null,
  check?: () => Promise<void>
) {
  if (next === before) return
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    if (next !== null) {
      await fs.writeFile(tmp, next, { flag: 'wx' })
      if ((await readUsbText(tmp)) !== next) throw new Error('USB staging verification failed')
    }
    await check?.()
    if ((await readUsbText(file)) !== before)
      throw new Error('USB metadata changed during publication')
    if (next === null) await fs.unlink(file)
    else await fs.rename(tmp, file)
    if ((await readUsbText(file)) !== next) throw new Error('USB publication verification failed')
  } finally {
    if (next !== null) await fs.rm(tmp, { force: true }).catch(() => {})
  }
}
