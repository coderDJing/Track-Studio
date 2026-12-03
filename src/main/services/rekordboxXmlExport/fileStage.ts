import { constants } from 'node:fs'
import { copyFile, mkdir, stat, rmdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import type {
  RekordboxXmlExportPreparedTrack,
  RekordboxXmlExportSourceVersion,
  RekordboxXmlExportStagedTrack
} from './types'
import { sanitizePathSegment } from './validate'

const isAlreadyOccupied = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'EEXIST'

export const createUniqueExportDirectory = async (targetRootDir: string, directoryName: string) => {
  const baseName = sanitizePathSegment(directoryName, 'Track Studio Rekordbox Export')
  for (let counter = 0; ; counter += 1) {
    const candidate = path.join(targetRootDir, counter ? `${baseName} (${counter})` : baseName)
    try {
      await mkdir(candidate)
      return candidate
    } catch (error) {
      if (!isAlreadyOccupied(error)) throw error
    }
  }
}

export const readExportSourceVersion = async (
  filePath: string
): Promise<RekordboxXmlExportSourceVersion> => {
  const version = await stat(filePath, { bigint: true })
  if (!version.isFile()) throw new Error(`源曲目不是普通文件：${filePath}`)
  return version
}

export const assertExportSourceUnchanged = async (track: RekordboxXmlExportPreparedTrack) => {
  const before = track.sourceVersion
  const after = await readExportSourceVersion(track.sourcePath)
  if (
    before.dev !== after.dev ||
    before.ino !== after.ino ||
    before.size !== after.size ||
    before.mtimeNs !== after.mtimeNs ||
    before.ctimeNs !== after.ctimeNs
  ) {
    throw new Error(`源曲目在导出期间发生变化，请重新导出：${track.sourcePath}`)
  }
}

const copyToUniqueFilePath = async (
  track: RekordboxXmlExportPreparedTrack,
  targetDirPath: string
) => {
  const ext = path.extname(track.sourcePath)
  const sourceName = sanitizePathSegment(path.basename(track.sourcePath, ext), 'track')
  const baseName = sanitizePathSegment(track.displayName, sourceName)
  for (let counter = 0; ; counter += 1) {
    const candidate = path.join(
      targetDirPath,
      counter ? `${baseName} (${counter})${ext}` : `${baseName}${ext}`
    )
    try {
      await copyFile(track.sourcePath, candidate, constants.COPYFILE_EXCL)
      return candidate
    } catch (error) {
      if (!isAlreadyOccupied(error)) throw error
    }
  }
}

export const stageTrackFiles = async (params: {
  tracks: RekordboxXmlExportPreparedTrack[]
  exportDirPath: string
  stagedTracks: RekordboxXmlExportStagedTrack[]
  throwIfCancelled: () => void
  onTrackDone: (done: number, total: number) => Promise<void>
}) => {
  const { tracks, exportDirPath, stagedTracks, throwIfCancelled, onTrackDone } = params
  for (let index = 0; index < tracks.length; index += 1) {
    const track = tracks[index]
    throwIfCancelled()
    await assertExportSourceUnchanged(track)
    const outputPath = await copyToUniqueFilePath(track, exportDirPath)
    stagedTracks.push({ ...track, trackId: index + 1, outputPath })
    await assertExportSourceUnchanged(track)
    await onTrackDone(index + 1, tracks.length)
  }
}

export const removeStagedExportFiles = async (exportDirPath: string, outputPaths: string[]) => {
  const errors: string[] = []
  for (const outputPath of outputPaths) {
    try {
      await unlink(outputPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') errors.push(String(error))
    }
  }
  if (exportDirPath) {
    try {
      await rmdir(exportDirPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') errors.push(String(error))
    }
  }
  return errors
}
