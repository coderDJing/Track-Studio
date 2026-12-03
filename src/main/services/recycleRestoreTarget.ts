import fs from 'node:fs/promises'
import path from 'node:path'
import { getCoreFsDirName } from '../coreLibraries'
import { isPathInside, sameAbsPath, toPosixRelative } from '../curatedLibrarySync/paths'
import { findLibraryNodeByPath, loadLibraryNodes } from '../libraryTreeDb'
import { readUuidMarker } from '../libraryTreeDbHelpers'
import type { RecycleBinRecord } from '../recycleBinDb'

function ignoreMissingDirectory(error: NodeJS.ErrnoException) {
  if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
  throw error
}

export async function captureRecyclePlaylistUuid(dbRoot: string, relativePath: string | null) {
  if (!relativePath || path.isAbsolute(relativePath) || path.win32.isAbsolute(relativePath))
    return null
  const node = findLibraryNodeByPath(path.join('library', relativePath), dbRoot)
  if (node?.nodeType !== 'songList') return null
  const directory = path.resolve(dbRoot, 'library', relativePath)
  if (!isPathInside(directory, path.join(dbRoot, 'library'))) return null
  return (await readUuidMarker(directory).catch(() => null)) === node.uuid ? node.uuid : null
}

function playlistPathByUuid(uuid: string, dbRoot: string) {
  const nodesById = new Map((loadLibraryNodes(dbRoot) ?? []).map((node) => [node.uuid, node]))
  let node = nodesById.get(uuid)
  if (node?.nodeType !== 'songList') return null
  const pathParts: string[] = []
  const visited = new Set<string>()
  while (node && node.nodeType !== 'root') {
    if (
      visited.has(node.uuid) ||
      !node.dirName ||
      node.dirName === '.' ||
      node.dirName === '..' ||
      path.basename(node.dirName) !== node.dirName
    )
      return null
    pathParts.push(node.dirName)
    visited.add(node.uuid)
    node = node.parentUuid ? nodesById.get(node.parentUuid) : undefined
  }
  return node ? path.join(...pathParts.reverse()) : null
}

export async function resolveRecycleRestoreTarget(params: {
  record: RecycleBinRecord
  dbRoot: string
  recycleRoot: string
  targetPlaylistUuid?: string
}) {
  const { record, dbRoot, recycleRoot, targetPlaylistUuid } = params
  const libraryRoot = path.join(dbRoot, 'library')
  const uuid = targetPlaylistUuid ?? record.originalPlaylistUuid
  const recordedPath = record.originalPlaylistPath
  const relativePath = uuid ? playlistPathByUuid(uuid, dbRoot) : recordedPath
  if (!relativePath || (!path.isAbsolute(relativePath) && path.win32.isAbsolute(relativePath)))
    return null
  const directory = path.resolve(
    libraryRoot,
    path.isAbsolute(relativePath) ? relativePath : toPosixRelative(relativePath)
  )
  if (
    !isPathInside(directory, libraryRoot) ||
    sameAbsPath(directory, libraryRoot) ||
    isPathInside(directory, recycleRoot)
  )
    return null
  if (
    targetPlaylistUuid &&
    !(['FilterLibrary', 'CuratedLibrary'] as const).some((library) =>
      isPathInside(directory, path.join(libraryRoot, getCoreFsDirName(library)))
    )
  )
    return null

  const canonicalLibrary = await fs.realpath(libraryRoot)
  const canonical = await fs.realpath(directory).catch(ignoreMissingDirectory)
  if (
    !canonical ||
    !isPathInside(canonical, canonicalLibrary) ||
    sameAbsPath(canonical, canonicalLibrary) ||
    isPathInside(canonical, path.join(canonicalLibrary, path.basename(recycleRoot)))
  )
    return null
  const identity = await fs.stat(canonical, { bigint: true }).catch(ignoreMissingDirectory)
  if (!identity?.isDirectory() || (uuid && (await readUuidMarker(canonical)) !== uuid)) return null
  const libraryDirectory = path.join(libraryRoot, path.relative(canonicalLibrary, canonical))
  const playlistPath = toPosixRelative(path.relative(libraryRoot, directory))
  return {
    directory: libraryDirectory,
    playlistPath,
    async verify() {
      const [currentCanonical, currentLibraryDirectory] = await Promise.all([
        fs.realpath(directory).catch(ignoreMissingDirectory),
        fs.realpath(libraryDirectory).catch(ignoreMissingDirectory)
      ])
      if (
        !currentCanonical ||
        !currentLibraryDirectory ||
        !sameAbsPath(currentCanonical, canonical) ||
        !sameAbsPath(currentLibraryDirectory, canonical)
      )
        return false
      const current = await fs.stat(canonical, { bigint: true }).catch(ignoreMissingDirectory)
      return Boolean(
        current?.isDirectory() &&
        current.dev === identity.dev &&
        current.ino === identity.ino &&
        (!uuid || (await readUuidMarker(canonical)) === uuid)
      )
    }
  }
}
