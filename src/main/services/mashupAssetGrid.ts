import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import type { ISongInfo } from '../../types/globals'

type GridInfo = Pick<
  ISongInfo,
  'beatGridMap' | 'timeBasisOffsetMs' | 'beatGridAlgorithmVersion' | 'externalBeatGridPreference'
>

// Generated audio is owned by the project assets directory, outside the song list and external
// device caches. Its grid belongs to this particular cut of the audio, shared across occurrences.
export async function readMashupAssetGrid(file: string): Promise<GridInfo | null> {
  try {
    return JSON.parse(await readFile(file + '.grid.json', 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export async function writeMashupAssetGrid(
  file: string,
  info: GridInfo | null,
  shouldPersist: () => boolean
) {
  const target = file + '.grid.json'
  if (!info) {
    if (shouldPersist()) await rm(target, { force: true })
    return
  }
  const tmp = target + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(tmp, JSON.stringify(info), { flag: 'wx' })
    if (shouldPersist()) await rename(tmp, target)
  } finally {
    await rm(tmp, { force: true })
  }
}
