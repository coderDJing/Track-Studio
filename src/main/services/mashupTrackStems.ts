import { copyFile, mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, join } from 'node:path'
import type { PreparedMashupTrack } from '../../shared/mixtapeMashupTrack'
import {
  resolveMixtapeStemModelByProfile,
  type MixtapeStemProfile
} from '../../shared/mixtapeStemProfiles'
import { mashupStemPaths, mashupStemRoles } from './mashupAssetPaths'
import { resolveStemCacheDir } from './mixtapeStemSeparationShared'
import { runStemSeparation } from './mixtapeStemSeparationRun'

type Stems = NonNullable<PreparedMashupTrack['stems']>
const preparing = new Map<string, Promise<Stems>>()
async function complete(dir: string, profile: MixtapeStemProfile): Promise<Stems | undefined> {
  if (!dir) return
  const paths = mashupStemRoles.map((role) => join(dir, role + '.wav'))
  try {
    const stats = await Promise.all(paths.map((p) => stat(p)))
    if (stats.every((s) => s.isFile() && s.size > 44)) return mashupStemPaths(dir, profile)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export async function prepareMashupTrackStems(filePath: string, profile: MixtapeStemProfile) {
  const model = resolveMixtapeStemModelByProfile(profile)
  const params = { filePath, model, stemMode: '4stems' as const }
  const dir = filePath + '.stems-' + profile
  const active = preparing.get(dir)
  if (active) return active
  const job = (async () => {
    const existing = await complete(dir, profile)
    if (existing) return existing
    const cache = await resolveStemCacheDir(params)
    await mkdir(dirname(dir), { recursive: true })
    const tmp = await mkdtemp(dir + '.tmp-')
    try {
      if (await complete(cache, profile)) {
        await Promise.all(
          mashupStemRoles.map((role) =>
            copyFile(
              join(cache, role + '.wav'),
              join(tmp, role + '.wav'),
              constants.COPYFILE_FICLONE
            )
          )
        )
      } else await runStemSeparation({ ...params, window: { directory: tmp, preview: false } })
      if (!(await complete(tmp, profile))) throw Error('MIXTAPE_MATCH_STEMS_INCOMPLETE')
      try {
        await rename(tmp, dir)
      } catch (error) {
        if (!(await complete(dir, profile))) throw error
      }
      const stems = await complete(dir, profile)
      if (!stems) throw Error('MIXTAPE_MATCH_STEMS_INCOMPLETE')
      return stems
    } finally {
      await rm(tmp, { force: true, recursive: true })
    }
  })()
  preparing.set(dir, job)
  try {
    return await job
  } finally {
    preparing.delete(dir)
  }
}
