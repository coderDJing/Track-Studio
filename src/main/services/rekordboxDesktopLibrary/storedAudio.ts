import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { mainFilePathKey } from '../../filePathComparison'
import { hashFileSha256 } from '../../curatedLibrarySync/hashFile'
import { readAudioFileVersion } from '../audioCopyIdentity'

// A copy may be shared by overlapping exports before either write finishes.
type StagedAudio = { identity: string; version: string; count: number; paths: Set<string> }
const pendingByIdentity = new Map<string, StagedAudio>()
const pendingByPath = new Map<string, StagedAudio>()

const pathKey = async (file: string) => {
  const directory = await fs.realpath(path.dirname(file)).catch(() => path.dirname(file))
  return mainFilePathKey(path.join(directory, path.basename(file)))
}

const associatePath = (key: string, entry: StagedAudio) => {
  entry.paths.add(key)
  pendingByPath.set(key, entry)
}

const forget = (entry: StagedAudio) => {
  for (const key of entry.paths) pendingByPath.delete(key)
  if (pendingByIdentity.get(entry.identity) === entry) pendingByIdentity.delete(entry.identity)
}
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

export function stageRekordboxAudio(
  source: string,
  directory: string,
  protectedSources: ReadonlySet<string> = new Set()
) {
  return serialized(async () => {
    const { name, ext } = path.parse(source)
    const original = await readAudioFileVersion(source)
    if (!original) throw new Error(`音频文件不存在：${source}`)
    let sourceHash: string | undefined
    for (let n = 0; ; n++) {
      const dest = path.resolve(directory, n ? `${name}(${n})${ext}` : name + ext)
      const key = await pathKey(dest)
      if (protectedSources.has(key)) continue
      const held = pendingByPath.get(key)
      if (!held) {
        try {
          await copyExclusive(source, dest)
          const saved = await readAudioFileVersion(dest, false)
          if (!saved) throw new Error(`无法确认已复制的音频：${dest}`)
          const entry: StagedAudio = { ...saved, count: 1, paths: new Set() }
          pendingByIdentity.set(saved.identity, entry)
          associatePath(key, entry)
          const current = await readAudioFileVersion(source).catch(() => undefined)
          if (current?.version !== original.version) {
            await releaseInSerial([dest])
            throw new Error(`复制期间源音频发生变化：${source}`)
          }
          return dest
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        }
      }
      const saved = await readAudioFileVersion(dest, false).catch(() => undefined)
      if (!saved || saved.size !== original.size || protectedSources.has(saved.identity)) continue
      if (held && held.version !== saved.version) continue
      sourceHash ??= await hashFileSha256(source)
      if ((await hashFileSha256(dest)) !== sourceHash) continue
      const current = await readAudioFileVersion(dest, false).catch(() => undefined)
      if (current?.version !== saved.version) continue
      if ((await readAudioFileVersion(source))?.version !== original.version)
        throw new Error(`复制期间源音频发生变化：${source}`)
      const staged = pendingByIdentity.get(saved.identity)
      if (staged?.version === saved.version) {
        staged.count += 1
        associatePath(key, staged)
      }
      return dest
    }
  })
}

export function finishRekordboxStorageWrite(paths: string[]) {
  return serialized(async () => {
    for (const file of paths) {
      const entry = pendingByPath.get(await pathKey(file))
      if (entry) forget(entry)
    }
  })
}

async function releaseInSerial(paths: string[]) {
  const remaining: string[] = []
  for (const file of paths) {
    const entry = pendingByPath.get(await pathKey(file))
    if (!entry) continue
    if (entry.count > 1) {
      entry.count -= 1
      continue
    }
    try {
      const current = await readAudioFileVersion(file, false).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return undefined
          throw error
        }
      )
      if (current?.version === entry.version) await fs.rm(file, { force: true })
      forget(entry)
    } catch {
      remaining.push(file)
    }
  }
  return remaining
}

export function releaseStagedAudio(paths: string[]) {
  return serialized(() => releaseInSerial(paths))
}
