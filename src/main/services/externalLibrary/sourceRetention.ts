import path from 'node:path'
import { mainFilePathKey } from '../../filePathComparison'
import { readAudioFileVersion } from '../audioCopyIdentity'
import type { DjSourceRecyclePlan } from '../../../shared/djSourceRecycle'

const pathKey = (file: string) => mainFilePathKey(path.resolve(file))
const STAT_CONCURRENCY = 32

const versionIfPresent = (file: string) =>
  readAudioFileVersion(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined
    throw error
  })

export async function captureSourceVersions(sources: string[]) {
  const versions = new Map<string, string>()
  const distinctSources = [...new Map(sources.map((file) => [pathKey(file), file])).values()]
  for (let i = 0; i < distinctSources.length; i += STAT_CONCURRENCY) {
    await Promise.all(
      distinctSources.slice(i, i + STAT_CONCURRENCY).map(async (file) => {
        const info = await versionIfPresent(file).catch(() => undefined)
        if (info) versions.set(pathKey(file), info.version)
      })
    )
  }
  return versions
}

// Originals remain eligible only if the saved playlist contains every confirmed copy.
export async function recyclableSources(
  sources: string[],
  destinations: string[],
  members: string[],
  sourceVersions: ReadonlyMap<string, string>,
  libraryReferences = members
): Promise<DjSourceRecyclePlan['files']> {
  if (!sources.length || sources.length !== destinations.length) return []
  const stored = new Set(members.map(pathKey))
  if (destinations.some((file) => !stored.has(pathKey(file)))) return []

  try {
    const verifiedDestinations = await captureSourceVersions(destinations)
    if (destinations.some((file) => !verifiedDestinations.has(pathKey(file)))) return []
    const references = [
      ...new Map(
        [...destinations, ...members, ...libraryReferences].map((file) => [pathKey(file), file])
      ).values()
    ]
    const referencedPaths = new Set(references.map(pathKey))
    const candidates = new Map<string, { file: string; identity: string }>()
    for (const file of sources) {
      const key = pathKey(file)
      if (referencedPaths.has(key) || candidates.has(key)) continue
      const current = await versionIfPresent(file)
      if (current && sourceVersions.get(key) === current.version)
        candidates.set(key, { file, identity: current.identity })
    }

    // A member with another name can still point to the same file.
    const eligibleIdentities = new Set(Array.from(candidates.values(), ({ identity }) => identity))
    for (let i = 0; i < references.length && eligibleIdentities.size; i += STAT_CONCURRENCY) {
      await Promise.all(
        references.slice(i, i + STAT_CONCURRENCY).map(async (file) => {
          const info = await versionIfPresent(file)
          if (info) eligibleIdentities.delete(info.identity)
        })
      )
    }
    const recyclable: string[] = []
    for (const [key, candidate] of candidates) {
      if (!eligibleIdentities.has(candidate.identity)) continue
      if ((await versionIfPresent(candidate.file))?.version === sourceVersions.get(key))
        recyclable.push(candidate.file)
    }
    if (!recyclable.length) return []
    const currentDestinations = await captureSourceVersions(destinations)
    if (
      destinations.some(
        (file) => currentDestinations.get(pathKey(file)) !== verifiedDestinations.get(pathKey(file))
      )
    )
      return []
    const destinationsBySource = new Map<
      string,
      Map<string, { filePath: string; version: string }>
    >()
    for (const [index, file] of sources.entries()) {
      const key = pathKey(file)
      const stored = destinations[index]
      const storedKey = pathKey(stored)
      const versions = destinationsBySource.get(key) ?? new Map()
      versions.set(storedKey, { filePath: stored, version: verifiedDestinations.get(storedKey)! })
      destinationsBySource.set(key, versions)
    }
    return recyclable.map((filePath) => ({
      filePath,
      version: sourceVersions.get(pathKey(filePath))!,
      destinations: [...destinationsBySource.get(pathKey(filePath))!.values()]
    }))
  } catch {
    return []
  }
}
