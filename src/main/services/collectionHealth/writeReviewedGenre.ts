import { chmod, copyFile, lstat, mkdtemp, rename, rmdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import { parseFile } from 'music-metadata'
import type { TrackMetadataRevision } from '../../../shared/trackMetadataEdit'
import { mainFilePathKey } from '../../filePathComparison'
import { log } from '../../log'
import { sameFileRevision } from '../trackFileRevision'
import { resolveReviewedTagPath } from './reviewedTagPath'

/** Edit a sibling copy so an unsupported format or failed verification cannot damage the original. */
export async function writeReviewedGenre(
  root: string,
  filePath: string,
  expected: string,
  target: string,
  canWrite: () => boolean,
  expectedRevision?: TrackMetadataRevision
) {
  const original = await lstat(filePath)
  const canonical = resolveReviewedTagPath(root, filePath)
  if (
    !canWrite() ||
    !original.isFile() ||
    (expectedRevision && !sameFileRevision(original, expectedRevision))
  ) {
    throw new Error('REVIEW_CHANGED')
  }
  const directory = await mkdtemp(path.join(path.dirname(filePath), '.frkb-genre-'))
  const staged = path.join(directory, path.basename(filePath))
  let committed = false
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
    await chmod(staged, original.mode & 0o777)
    const written = await lstat(staged)
    const latest = await lstat(filePath)
    if (
      !canWrite() ||
      mainFilePathKey(resolveReviewedTagPath(root, filePath)) !== mainFilePathKey(canonical) ||
      !sameFileRevision(latest, original)
    )
      throw new Error('REVIEW_CHANGED')
    await rename(staged, filePath)
    committed = true
    return written
  } finally {
    try {
      if (!committed) {
        await unlink(staged).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error
        })
      }
      await rmdir(directory)
    } catch (error) {
      log.error('[collection-health] could not clean up staged genre edit', { directory, error })
    }
  }
}
