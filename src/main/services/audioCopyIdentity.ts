import fs from 'node:fs/promises'
import { mainFilePathKey } from '../filePathComparison'

export async function readAudioFileVersion(file: string, followLinks = true) {
  const stat = followLinks
    ? await fs.stat(file, { bigint: true })
    : await fs.lstat(file, { bigint: true })
  if (!stat.isFile()) return undefined
  const identity = stat.ino
    ? `inode:${stat.dev}:${stat.ino}`
    : `path:${mainFilePathKey(await fs.realpath(file))}`
  return {
    identity,
    dataVersion: `${identity}:${stat.size}:${stat.mtimeNs}`,
    version: `${identity}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`,
    size: stat.size
  }
}
