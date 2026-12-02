import { copyFile, lstat, mkdtemp, realpath, rename, rmdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import { parseFile } from 'music-metadata'

/** Edit a sibling copy so an unsupported format or failed verification cannot damage the original. */
export async function writeReviewedGenre(
  root: string,
  filePath: string,
  expected: string,
  target: string,
  canWrite: () => boolean
) {
  const original = await lstat(filePath)
  const relative = path.relative(await realpath(root), await realpath(filePath))
  if (
    !original.isFile() ||
    !relative ||
    relative === '..' ||
    relative.startsWith('..' + path.sep) ||
    path.isAbsolute(relative)
  ) {
    throw new Error('REVIEW_CHANGED')
  }
  const directory = await mkdtemp(path.join(path.dirname(filePath), '.frkb-genre-'))
  const staged = path.join(directory, path.basename(filePath))
  try {
    await copyFile(filePath, staged)
    const { File, ReadStyle } = await import('node-taglib-sharp')
    const tagFile = File.createFromPath(staged, undefined, ReadStyle.None)
    let genres: string[]
    try {
      const addedTypes = tagFile.tagTypes & ~tagFile.tagTypesOnDisk
      if (addedTypes) tagFile.removeTags(addedTypes)
      genres = tagFile.tag.genres
      if (genres[0]?.replace(/\0+$/u, '').trim() !== expected) throw new Error('REVIEW_CHANGED')
      tagFile.tag.genres = [target, ...genres.slice(1)]
      tagFile.save()
    } finally {
      tagFile.dispose()
    }
    const check = File.createFromPath(staged, undefined, ReadStyle.None)
    try {
      if (
        check.tag.genres.length !== genres.length ||
        check.tag.genres.some(
          (g, i) => g.replace(/\0+$/u, '') !== (i === 0 ? target : genres[i].replace(/\0+$/u, ''))
        )
      ) {
        throw new Error('GENRE_VERIFY_FAILED')
      }
    } finally {
      check.dispose()
    }
    const metadata = await parseFile(staged, { skipCovers: true, duration: false })
    if (metadata.common.genre?.[0] !== target) throw new Error('GENRE_VERIFY_FAILED')
    const latest = await lstat(filePath)
    if (
      !canWrite() ||
      latest.ino !== original.ino ||
      latest.ctimeMs !== original.ctimeMs ||
      latest.size !== original.size
    )
      throw new Error('REVIEW_CHANGED')
    await rename(staged, filePath)
  } finally {
    await unlink(staged).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
    await rmdir(directory)
  }
}
