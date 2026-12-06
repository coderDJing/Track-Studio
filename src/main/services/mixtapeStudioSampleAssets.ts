import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, rename, stat, unlink } from 'node:fs/promises'
import path from 'node:path'
import { readMixtapeSampleClips, SAMPLE_MIN_LENGTH } from '../../shared/mixtapeSampleClips'
import { getLibraryDb } from '../libraryDb'
import { log } from '../log'
import { accessMixtapeSampleClips, isMixtapeStudioProject } from '../mixtapeProjectTempoDb'
import store from '../store'
import { getMixtapeVaultRootAbs } from './libraryStemAssetStorage'
import { assertLibraryMergeMutationAllowed } from './libraryMerge/runtime'
import { createLibraryDirectoryCheck } from './managedAudioReferences'

type SampleRequest = Parameters<typeof accessMixtapeSampleClips>[0]

export async function readMixtapeSampleDuration(filePath: string): Promise<number> {
  if (
    typeof filePath !== 'string' ||
    !path.isAbsolute(filePath) ||
    !(await stat(filePath)).isFile()
  )
    throw new Error('MIXTAPE_SAMPLE_INVALID_FILE')
  const { parseFile } = await import('music-metadata')
  const { format } = await parseFile(filePath, { duration: true, skipCovers: true })
  if (!Number.isFinite(format.duration) || !format.duration || !format.numberOfChannels)
    throw new Error('MIXTAPE_SAMPLE_INVALID_AUDIO')
  return format.duration
}

export function listMixtapeStudioSampleAssets(playlistId: string): string[] {
  return (
    getLibraryDb()
      ?.prepare<{ file_path: string }>(
        `SELECT asset.value AS file_path FROM mixtape_projects AS project,
           json_each(CASE WHEN json_valid(project.info_json) THEN project.info_json END,
                     '$.studioSampleAssets') AS asset
         WHERE project.playlist_uuid = ? AND asset.type = 'text'`
      )
      .all(playlistId)
      .map((row) => row.file_path) ?? []
  )
}

export async function importMixtapeStudioSamples(payload: SampleRequest, ids: string[]) {
  const project = payload.playlistId?.trim()
  if (!project || !isMixtapeStudioProject(project))
    throw new Error('MIXTAPE_SAMPLE_PROJECT_UNAVAILABLE')
  const before = new Set(readMixtapeSampleClips(payload.before).map((clip) => clip.id))
  const after = readMixtapeSampleClips(payload.after)
  const incoming = new Set(ids)
  const imports = after.filter((clip) => incoming.has(clip.id))
  if (
    !Array.isArray(payload.after) ||
    after.length !== payload.after.length ||
    imports.length !== incoming.size ||
    imports.some(({ id, trackId, externalSource }) => before.has(id) || trackId || !externalSource)
  ) {
    throw new Error('MIXTAPE_SAMPLE_CLIPS_INVALID')
  }

  const vault = getMixtapeVaultRootAbs()
  if (!vault) throw new Error('MIXTAPE_VAULT_UNAVAILABLE')
  const isPhysicalDirectory = await createLibraryDirectoryCheck(store.databaseDir)
  if (!(await isPhysicalDirectory(path.dirname(vault))))
    throw new Error('MIXTAPE_VAULT_UNAVAILABLE')
  await mkdir(vault, { recursive: true })
  if (!(await isPhysicalDirectory(vault))) throw new Error('MIXTAPE_VAULT_UNAVAILABLE')
  const directory = path.join(vault, 'samples')
  await mkdir(directory, { recursive: true })
  if (!(await isPhysicalDirectory(directory))) throw new Error('MIXTAPE_VAULT_UNAVAILABLE')

  const copies = new Map<string, string>()
  const created = new Set<string>()
  try {
    for (const clip of imports) {
      const source = clip.externalSource
      if (!source) throw new Error('MIXTAPE_SAMPLE_CLIPS_INVALID')
      let filePath = copies.get(source.filePath)
      if (!filePath) {
        if (!path.isAbsolute(source.filePath)) throw new Error('MIXTAPE_SAMPLE_INVALID_FILE')
        const original = await stat(source.filePath)
        if (!original.isFile()) throw new Error('MIXTAPE_SAMPLE_INVALID_FILE')
        const key = randomUUID()
        const extension = path.extname(source.filePath).toLowerCase()
        if (!/^\.[a-z0-9]{1,10}$/.test(extension)) throw new Error('MIXTAPE_SAMPLE_INVALID_AUDIO')
        const staged = path.join(directory, `.${key}.import${extension}`)
        filePath = path.join(directory, key + extension)
        await copyFile(source.filePath, staged, constants.COPYFILE_EXCL)
        created.add(staged)
        const latest = await stat(source.filePath)
        if (original.size !== latest.size || original.mtimeMs !== latest.mtimeMs)
          throw new Error('MIXTAPE_SAMPLE_FILE_CHANGED')
        const duration = await readMixtapeSampleDuration(staged)
        if (duration < SAMPLE_MIN_LENGTH || duration !== source.durationSec)
          throw new Error('MIXTAPE_SAMPLE_DURATION')
        await rename(staged, filePath)
        created.delete(staged)
        created.add(filePath)
        copies.set(source.filePath, filePath)
      }
      clip.externalSource = {
        ...source,
        label: source.label || path.basename(source.filePath),
        filePath
      }
    }
    assertLibraryMergeMutationAllowed()
    if (!isMixtapeStudioProject(project) || getMixtapeVaultRootAbs() !== vault)
      throw new Error('MIXTAPE_SAMPLE_PROJECT_UNAVAILABLE')
    return accessMixtapeSampleClips({ ...payload, after }, [...created])
  } catch (error) {
    await Promise.all(
      [...created].map((file) =>
        unlink(file).catch((failure) =>
          log.error('[mixtape] could not discard sample copy', failure)
        )
      )
    )
    throw error
  }
}
