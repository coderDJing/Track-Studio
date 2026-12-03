import { constants, type Stats } from 'node:fs'
import fs from 'node:fs/promises'

const linkUnavailable = new Set(['EXDEV', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EPERM'])

export async function moveFileWithoutOverwrite(
  source: string,
  target: string,
  stat: Stats,
  beforeUnlink?: () => void | Promise<void>
) {
  let copied = false
  try {
    await fs.link(source, target)
  } catch (error) {
    if (!linkUnavailable.has((error as NodeJS.ErrnoException).code || '')) throw error
    await fs.copyFile(source, target, constants.COPYFILE_EXCL)
    copied = true
  }

  let ownedTarget: Stats | undefined
  try {
    ownedTarget = await fs.lstat(target)
    if (copied) await fs.utimes(target, stat.atime, stat.mtime)
    if (beforeUnlink) await beforeUnlink()
    const current = await fs.lstat(source)
    if (
      current.dev !== stat.dev ||
      current.ino !== stat.ino ||
      current.size !== stat.size ||
      current.mtimeMs !== stat.mtimeMs ||
      (copied && current.ctimeMs !== stat.ctimeMs)
    ) {
      throw new Error('The source changed during the move')
    }
    await fs.unlink(source)
  } catch (error) {
    try {
      const currentTarget = await fs.lstat(target).catch((statError: NodeJS.ErrnoException) => {
        if (statError.code === 'ENOENT') return undefined
        throw statError
      })
      if (
        ownedTarget &&
        currentTarget?.dev === ownedTarget.dev &&
        currentTarget.ino === ownedTarget.ino
      )
        await fs.unlink(target)
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        `Could not remove the source or clean up the copy at ${target}`
      )
    }
    throw error
  }
}
