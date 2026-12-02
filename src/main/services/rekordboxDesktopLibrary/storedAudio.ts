import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { mainFilePathKey } from '../../filePathComparison'
import { hashFileSha256 } from '../../curatedLibrarySync/hashFile'

// A copy may be shared by overlapping exports before either write finishes.
const pending = new Map<string, number>()
let tail: Promise<unknown> = Promise.resolve()
function serialized<T>(action: () => Promise<T>) {
  const result = tail.then(action)
  tail = result.catch(() => {})
  return result
}

export async function copyExclusive(source: string, dest: string) {
  for (let retries = 0; ; retries++) {
    try {
      await fs.copyFile(source, dest, constants.COPYFILE_EXCL)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code || ''
      if (!['EBUSY', 'EPERM', 'EACCES', 'EAGAIN'].includes(code) || retries >= 5) throw error
      await new Promise((resolve) => setTimeout(resolve, 40 * (retries + 1)))
    }
  }
}

export function stageRekordboxAudio(source: string, directory: string, sourcePaths: Set<string>) {
  return serialized(async () => {
    const { name, ext } = path.parse(source)
    const sourceSize = (await fs.stat(source)).size
    let sourceHash: string | undefined
    for (let n = 0; ; n++) {
      const dest = path.resolve(directory, n ? `${name}(${n})${ext}` : name + ext)
      const key = mainFilePathKey(dest)
      if (sourcePaths.has(key)) continue
      try {
        await copyExclusive(source, dest)
        pending.set(key, 1)
        return dest
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
      const stat = await fs.lstat(dest)
      if (!stat.isFile() || stat.size !== sourceSize) continue
      sourceHash ??= await hashFileSha256(source)
      if ((await hashFileSha256(dest)) !== sourceHash) continue
      const count = pending.get(key)
      if (count) pending.set(key, count + 1)
      return dest
    }
  })
}

export function finishRekordboxStorageWrite(paths: string[]) {
  for (const file of paths) pending.delete(mainFilePathKey(file))
}

export function releaseStagedAudio(paths: string[]) {
  return serialized(async () => {
    const remaining: string[] = []
    for (const file of paths) {
      const key = mainFilePathKey(file)
      const count = pending.get(key)
      if (!count) continue
      if (count > 1) pending.set(key, count - 1)
      else {
        try {
          await fs.rm(file, { force: true })
          pending.delete(key)
        } catch {
          remaining.push(file)
        }
      }
    }
    return remaining
  })
}
