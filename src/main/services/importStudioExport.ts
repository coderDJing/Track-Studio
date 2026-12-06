import { constants } from 'node:fs'
import { copyFile, lstat, mkdtemp, open, realpath, rm, unlink } from 'node:fs/promises'
import path from 'node:path'
import { buildMixCueSheet } from '../../shared/mixtapeCueSheet'
import type { StudioExportImportRequest } from '../../shared/mixtapeStudioExport'
import { getCoreFsDirName } from '../coreLibraries'
import { mainFilePathKey } from '../filePathComparison'
import { findLibraryNodeByPath } from '../libraryTreeDb'
import { readUuidMarker } from '../libraryTreeDbHelpers'
import store from '../store'
import { resolveLibraryPath } from '../utils'
import { readAudioFileVersion } from './audioCopyIdentity'
import { isUnderPath } from './libraryStemAssetStorage'
import { assertLibraryMergeMutationAllowed } from './libraryMerge/runtime'
import { createLibraryDirectoryCheck } from './managedAudioReferences'
import type { StudioExportFile } from './mixtapeStudioExports'
import { moveFileWithoutOverwrite } from './moveFileWithoutOverwrite'

export async function prepareStudioExportImport(
  source: StudioExportFile,
  request: Extract<StudioExportImportRequest, { action: 'copy' }>
) {
  const { databaseDir } = source
  const { songListUUID, songListPath } = request
  const assertLibrary = () => {
    assertLibraryMergeMutationAllowed()
    if (store.databaseDir !== databaseDir) throw Error('MIXTAPE_EXPORT_LIBRARY_CHANGED')
  }
  assertLibrary()
  const target = resolveLibraryPath(songListPath)
  const verifyNode = () => {
    const node = findLibraryNodeByPath(target.mappedPath, databaseDir)
    return node?.nodeType === 'songList' && node.uuid === songListUUID
  }
  const supported = (['FilterLibrary', 'CuratedLibrary'] as const).some((library) =>
    isUnderPath(path.join(databaseDir, 'library', getCoreFsDirName(library)), target.absPath)
  )
  if (!supported || !verifyNode()) return { status: 'invalid-playlist' as const }
  const isPhysicalDirectory = await createLibraryDirectoryCheck(databaseDir)
  const directory = await lstat(target.absPath, { bigint: true }).catch(() => null)
  const verifyDestination = async () => {
    assertLibrary()
    const current = await lstat(target.absPath, { bigint: true }).catch(() => null)
    return Boolean(
      directory?.isDirectory() &&
      current?.isDirectory() &&
      current.dev === directory.dev &&
      current.ino === directory.ino &&
      verifyNode() &&
      (await isPhysicalDirectory(target.absPath)) &&
      (await readUuidMarker(target.absPath)) === songListUUID
    )
  }
  const verifySource = async () =>
    (await readAudioFileVersion(source.filePath, false).catch(() => null))?.version ===
    source.version
  if (!(await verifyDestination())) return { status: 'invalid-playlist' as const }
  if (!(await verifySource())) return { status: 'changed' as const }

  async function copy() {
    if (!(await verifyDestination())) throw Error('MIXTAPE_EXPORT_PLAYLIST_CHANGED')
    if (!(await verifySource())) throw Error('MIXTAPE_EXPORT_FILE_CHANGED')
    if (
      mainFilePathKey(await realpath(path.dirname(source.filePath))) ===
      mainFilePathKey(await realpath(target.absPath))
    )
      return source.filePath

    const staging = await mkdtemp(path.join(target.absPath, '.frkb-export-import-'))
    const audio = path.join(staging, 'audio.tmp')
    try {
      await copyFile(source.filePath, audio, constants.COPYFILE_EXCL)
      if (!(await verifySource())) throw Error('MIXTAPE_EXPORT_FILE_CHANGED')
      const stat = await lstat(audio)
      const { name, ext } = path.parse(source.filePath)
      for (let index = 0; ; index++) {
        if (!(await verifyDestination())) throw Error('MIXTAPE_EXPORT_PLAYLIST_CHANGED')
        const fileName = index === 0 ? name : `${name} (${index})`
        const filePath = path.join(target.absPath, fileName + ext)
        const cuePath = path.join(target.absPath, fileName + '.cue')
        let ownsCue = false
        try {
          if (source.chapters?.length) {
            const text = buildMixCueSheet(path.basename(filePath), source.chapters)
            if (!text) throw Error('MIXTAPE_EXPORT_INVALID_CUE')
            const cue = await open(cuePath, 'wx')
            ownsCue = true
            try {
              await cue.writeFile(text, 'utf8')
            } finally {
              await cue.close()
            }
          }
          await moveFileWithoutOverwrite(audio, filePath, stat, async () => {
            if (!(await verifyDestination())) throw Error('MIXTAPE_EXPORT_PLAYLIST_CHANGED')
          })
          return filePath
        } catch (error) {
          if (ownsCue) await unlink(cuePath)
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        }
      }
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  }
  return { status: 'ready' as const, sourcePath: source.filePath, target, copy }
}
