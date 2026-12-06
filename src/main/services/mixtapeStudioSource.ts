import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, stat, unlink } from 'node:fs/promises'
import path from 'node:path'
import { libraryAudioFileExtensions } from '../../shared/audioFormats'
import type { StudioSourceLocation, StudioSourceRequest } from '../../shared/mixtapeStudioSource'
import { getCoreFsDirName } from '../coreLibraries'
import { mainFilePathKey } from '../filePathComparison'
import { getLibraryDb } from '../libraryDb'
import { findLibraryNodeByPath, findSongListRootByPath, loadLibraryNodes } from '../libraryTreeDb'
import { log } from '../log'
import { listMixtapeItemsByItemIds, type MixtapeItemRecord } from '../mixtapeDb'
import { isMixtapeStudioProject } from '../mixtapeProjectTempoDb'
import { findSetItemsByFilePath, listSetItemsByPlaylist } from '../setListDb'
import store from '../store'
import { findSongListRoot, transferTrackCaches } from './cacheMaintenance'
import { getLibraryRootAbs, getMixtapeVaultRootAbs, isUnderPath } from './libraryStemAssetStorage'
import { assertLibraryMergeMutationAllowed } from './libraryMerge/runtime'
import { createLibraryDirectoryCheck } from './managedAudioReferences'
import { readMixtapeSampleDuration } from './mixtapeStudioSampleAssets'

export async function isStudioSourcePresent(filePath: string) {
  try {
    return (await stat(filePath)).isFile()
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw error
  }
}

function originSetItemId(infoJson?: string | null): string | undefined {
  if (!infoJson) return
  try {
    const info: { sourceSetItemId?: unknown } | null = JSON.parse(infoJson)
    if (typeof info?.sourceSetItemId === 'string') return info.sourceSetItemId
  } catch {}
}

export async function findStudioSourceLocation(
  item: MixtapeItemRecord
): Promise<StudioSourceLocation | null> {
  const library = getLibraryRootAbs()
  if (!library) return null
  const { filePath, originPlaylistUuid, infoJson } = item
  const dbRoot = path.dirname(library)
  const nodes = loadLibraryNodes(dbRoot) || []
  const setLists = new Set(
    nodes.filter(({ nodeType }) => nodeType === 'setList').map(({ uuid }) => uuid)
  )
  const resolveSetPath = (value: string) => mainFilePathKey(path.resolve(library, value))
  const sourceKey = mainFilePathKey(filePath)

  if (originPlaylistUuid && setLists.has(originPlaylistUuid)) {
    const matches = listSetItemsByPlaylist(originPlaylistUuid).filter(
      (row) => resolveSetPath(row.filePath) === sourceKey
    )
    const rowKey = originSetItemId(infoJson)
    const match = matches.find(({ id }) => id === rowKey) ?? matches[0]
    if (match) {
      return {
        libraryName: 'SetLibrary',
        songListUUID: originPlaylistUuid,
        filePath,
        rowKey: match.id
      }
    }
  }

  if (isUnderPath(library, filePath)) {
    const listRoot = await findSongListRootByPath(path.dirname(filePath), dbRoot)
    if (listRoot) {
      const libraryName = (['FilterLibrary', 'CuratedLibrary'] as const).find((name) =>
        isUnderPath(path.join(library, getCoreFsDirName(name)), listRoot)
      )
      const node = findLibraryNodeByPath(path.relative(dbRoot, listRoot), dbRoot)
      if (node?.nodeType === 'songList' && libraryName)
        return { libraryName, filePath, songListUUID: node.uuid }
    }
    const recycleRoot = path.join(library, getCoreFsDirName('RecycleBin'))
    if (isUnderPath(recycleRoot, filePath)) {
      const node = findLibraryNodeByPath(path.relative(dbRoot, recycleRoot), dbRoot)
      if (node) return { libraryName: 'RecycleBin', filePath, songListUUID: node.uuid }
    }
  }

  const match = [
    ...findSetItemsByFilePath(filePath),
    ...(isUnderPath(library, filePath)
      ? findSetItemsByFilePath(path.relative(library, filePath))
      : [])
  ].find((row) => setLists.has(row.playlistUuid) && resolveSetPath(row.filePath) === sourceKey)
  return match
    ? { libraryName: 'SetLibrary', filePath, songListUUID: match.playlistUuid, rowKey: match.id }
    : null
}

function getRelinkItem({ playlistId, itemId }: StudioSourceRequest) {
  if (!isMixtapeStudioProject(playlistId)) throw new Error('MIXTAPE_STUDIO_PROJECT_UNAVAILABLE')
  const [item] = listMixtapeItemsByItemIds(playlistId, [itemId])
  if (!item) throw new Error('MIXTAPE_STUDIO_SOURCE_UNAVAILABLE')
  return item
}

export const studioSourceAudioExtensions = () =>
  libraryAudioFileExtensions(store.settingConfig.audioExt)

export async function relinkStudioSource(
  request: StudioSourceRequest,
  expectedPath: string,
  selectedPath: string,
  isEditorOpen: () => boolean
): Promise<'ready' | 'invalid-audio'> {
  assertLibraryMergeMutationAllowed()
  const databaseDir = store.databaseDir
  const library = getLibraryRootAbs()
  const vault = getMixtapeVaultRootAbs()
  const db = getLibraryDb()
  const assertCurrent = () => {
    assertLibraryMergeMutationAllowed()
    if (
      !isEditorOpen() ||
      store.databaseDir !== databaseDir ||
      mainFilePathKey(getRelinkItem(request).filePath) !== mainFilePathKey(expectedPath)
    )
      throw new Error('MIXTAPE_STUDIO_SOURCE_CHANGED')
  }
  assertCurrent()
  if (await isStudioSourcePresent(expectedPath)) return 'ready'
  if (!library || !vault || !db) throw new Error('MIXTAPE_STUDIO_PROJECT_UNAVAILABLE')

  const extension = path.extname(selectedPath).toLowerCase()
  if (!path.isAbsolute(selectedPath) || !studioSourceAudioExtensions().includes(extension))
    return 'invalid-audio'
  const selected = await stat(selectedPath).catch(() => null)
  if (!selected?.isFile() || !(await readMixtapeSampleDuration(selectedPath).catch(() => null)))
    return 'invalid-audio'

  const selectedRoot = await findSongListRoot(path.dirname(selectedPath))
  const reuseManagedFile = selectedRoot && isUnderPath(library, selectedRoot)
  const targetPath = reuseManagedFile ? selectedPath : path.join(vault, randomUUID() + extension)
  let copied = false
  let saved = false
  try {
    if (!reuseManagedFile) {
      const isPhysical = await createLibraryDirectoryCheck(databaseDir)
      if (!(await isPhysical(path.dirname(vault)))) throw new Error('MIXTAPE_VAULT_UNAVAILABLE')
      await mkdir(vault, { recursive: true })
      if (!(await isPhysical(vault))) throw new Error('MIXTAPE_VAULT_UNAVAILABLE')
      await copyFile(selectedPath, targetPath, constants.COPYFILE_EXCL)
      copied = true
    }
    const latest = await stat(selectedPath)
    if (
      latest.ino !== selected.ino ||
      latest.size !== selected.size ||
      latest.ctimeMs !== selected.ctimeMs ||
      latest.mtimeMs !== selected.mtimeMs
    )
      throw new Error('MIXTAPE_STUDIO_SOURCE_CHANGED')
    if (await isStudioSourcePresent(expectedPath)) return 'ready'
    assertCurrent()
    const result = db
      .prepare(
        `UPDATE mixtape_items SET file_path = ?, info_json = json_set(json_remove(
        CASE WHEN json_valid(info_json) THEN info_json ELSE '{}' END,
        '$.stemError', '$.stemReadyAt', '$.stemModel', '$.stemVersion', '$.stemVocalPath',
        '$.stemInstPath', '$.stemBassPath', '$.stemDrumsPath'), '$.stemStatus', 'idle')
      WHERE playlist_uuid = ? AND frkb_file_path_key(file_path) = frkb_file_path_key(?)`
      )
      .run(targetPath, request.playlistId, expectedPath)
    if (!result.changes) throw new Error('MIXTAPE_STUDIO_SOURCE_CHANGED')
    saved = true

    if (copied) {
      const fromRoot = await findSongListRoot(path.dirname(expectedPath))
      await transferTrackCaches({
        mode: 'copy',
        fromRoot,
        toRoot: vault,
        fromPath: expectedPath,
        toPath: targetPath,
        fromStat: { size: selected.size, mtimeMs: selected.mtimeMs }
      }).catch((error) => log.error('[mixtape] Relinked source cache transfer failed', error))
    }
    return 'ready'
  } finally {
    if (copied && !saved)
      await unlink(targetPath).catch((error) => {
        log.error('[mixtape] Relinked source copy cleanup failed', error)
      })
  }
}
