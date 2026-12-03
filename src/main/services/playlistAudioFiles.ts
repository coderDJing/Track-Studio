import path from 'node:path'
import { libraryAudioFileExtensions } from '../../shared/audioFormats'
import { collectFilesWithExtensions, type DirectoryScanOptions } from '../nodeTaskUtils'

const audioExtensions = new Set(libraryAudioFileExtensions())

export function isAudioConversionTempFile(filePath: string): boolean {
  const name = path.basename(filePath)
  const targetExtension = path.extname(name)
  if (!name.startsWith('.') || !audioExtensions.has(targetExtension.toLowerCase())) return false
  const beforeExtension = name.slice(0, -targetExtension.length)
  if (!beforeExtension.endsWith('.tmp')) return false
  const sourceName = beforeExtension.slice(1, -'.tmp'.length)
  return audioExtensions.has(path.extname(sourceName).toLowerCase())
}

export async function collectPlaylistAudioFiles(
  directory: string,
  extensions: string[],
  options?: DirectoryScanOptions
) {
  const files = await collectFilesWithExtensions(directory, extensions, options)
  return files.filter((file) => !isAudioConversionTempFile(file))
}
