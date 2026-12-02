import { constants } from 'node:fs'
import { copyFile, mkdir, stat, unlink } from 'node:fs/promises'
import path from 'node:path'
import { hashFileSha256 } from '../../curatedLibrarySync/hashFile'

// Reuse an identical stored copy across playlists. Never overwrite a namesake.
export async function storeEngineAudio(source: string, directory: string, created: string[]) {
  if (!path.isAbsolute(source) || !path.isAbsolute(directory))
    throw new Error('Engine DJ 音频目录无效。')
  await mkdir(directory, { recursive: true })
  const size = (await stat(source)).size
  const { name, ext } = path.parse(source)
  let hash: string | undefined
  for (let ordinal = 0; ; ordinal++) {
    const candidate = path.join(directory, ordinal ? `${name}(${ordinal})${ext}` : name + ext)
    try {
      await copyFile(source, candidate, constants.COPYFILE_EXCL)
      created.push(candidate)
      return candidate
    } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'EEXIST')
        throw error
    }
    const info = await stat(candidate)
    if (!info.isFile() || info.size !== size) continue
    hash ??= await hashFileSha256(source)
    if ((await hashFileSha256(candidate)) === hash) return candidate
  }
}

export async function removeFailedEngineCopies(created: string[]) {
  for (const file of created) await unlink(file)
}
