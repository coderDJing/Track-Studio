import { constants, type Stats } from 'node:fs'
import fs from 'node:fs/promises'

const linkUnavailable = new Set(['EXDEV', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EPERM'])

export async function moveFileWithoutOverwrite(source: string, target: string, stat: Stats) {
  let copied = false
  try {
    await fs.link(source, target)
  } catch (error) {
    if (!linkUnavailable.has((error as NodeJS.ErrnoException).code || '')) throw error
    await fs.copyFile(source, target, constants.COPYFILE_EXCL)
    copied = true
  }

  try {
    if (copied) await fs.utimes(target, stat.atime, stat.mtime)
    const current = await fs.lstat(source)
    if (
      current.dev !== stat.dev ||
      current.ino !== stat.ino ||
      current.size !== stat.size ||
      current.mtimeMs !== stat.mtimeMs
    ) {
      throw new Error('The source changed while it was being restored')
    }
    await fs.unlink(source)
  } catch (error) {
    try {
      await fs.unlink(target)
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        `Restore could not remove the source or clean up the copy at ${target}`
      )
    }
    throw error
  }
}
