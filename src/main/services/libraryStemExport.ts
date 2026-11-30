import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { TrackVersionStemId } from '../../shared/trackVersions'
import { getLibraryAbsRoot, isPathInside } from '../curatedLibrarySync/paths'
import { findLibraryNodeByPath } from '../libraryTreeDb'
import { log } from '../log'
import { tryBeginLibraryMaintenanceMutation } from './libraryMerge/mutationGate'
import { beginPlaylistViewSnapshotMutationByPaths } from './playlistViewSnapshotService'
import { recordGeneratedTrackVersions } from './trackVersions'

const createUniqueExportPath = async (
  base: string,
  extension: string,
  create: (candidate: string) => Promise<void>
): Promise<string> => {
  for (let index = 0; index < 10_000; index += 1) {
    const candidate = `${base}${index === 0 ? '' : ` (${index + 1})`}${extension}`
    try {
      await create(candidate)
      return candidate
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new Error('STEM_EXPORT_NAME_EXHAUSTED')
}

export const exportLibraryStems = async (params: {
  sourceFilePath: string
  sourceName: string
  destinationRoot: string
  stems: ReadonlyArray<{ id: TrackVersionStemId; filePath: string }>
  separateFolder: boolean
}): Promise<string[]> => {
  const destinationRoot = await fs.realpath(params.destinationRoot)
  const libraryRoot = getLibraryAbsRoot()
  const inLibrary = isPathInside(destinationRoot, libraryRoot)
  const releaseLibraryMutation = inLibrary ? tryBeginLibraryMaintenanceMutation() : undefined
  if (inLibrary && !releaseLibraryMutation) throw new Error('LIBRARY_MERGE_IN_PROGRESS')

  let releasePlaylistMutation: (() => void) | undefined
  let createdDirectory: string | undefined
  const exported: Array<{ filePath: string; kind: `stem-${TrackVersionStemId}` }> = []
  try {
    if (inLibrary) {
      releasePlaylistMutation = beginPlaylistViewSnapshotMutationByPaths([
        path.join(destinationRoot, params.sourceName)
      ])
    }
    const isSongList =
      libraryRoot &&
      inLibrary &&
      findLibraryNodeByPath(path.relative(libraryRoot, destinationRoot))?.nodeType === 'songList'
    // 库树会把有子目录的路径识别为文件夹，歌单内直接保存音频。
    if (params.separateFolder && !isSongList) {
      createdDirectory = await createUniqueExportPath(
        path.join(destinationRoot, `${params.sourceName}_stems`),
        '',
        (candidate) => fs.mkdir(candidate)
      )
    }
    const outputDir = createdDirectory ?? destinationRoot
    for (const stem of params.stems) {
      const filePath = await createUniqueExportPath(
        path.join(outputDir, `${params.sourceName}_${stem.id}`),
        '.wav',
        (candidate) => fs.copyFile(stem.filePath, candidate, constants.COPYFILE_EXCL)
      )
      exported.push({ filePath, kind: `stem-${stem.id}` })
    }
    if (inLibrary) await recordGeneratedTrackVersions(params.sourceFilePath, exported)
    return exported.map(({ filePath }) => filePath)
  } catch (error) {
    await Promise.all(
      exported.map(({ filePath }) =>
        fs.rm(filePath, { force: true }).catch((failure: unknown) => {
          log.error('[stem-export] remove uncommitted file failed', { filePath, error: failure })
        })
      )
    )
    if (createdDirectory) {
      await fs.rmdir(createdDirectory).catch((failure: unknown) => {
        if ((failure as NodeJS.ErrnoException).code !== 'ENOENT') {
          log.error('[stem-export] remove export directory failed', {
            directory: createdDirectory,
            error: failure
          })
        }
      })
    }
    throw error
  } finally {
    releasePlaylistMutation?.()
    releaseLibraryMutation?.()
  }
}
