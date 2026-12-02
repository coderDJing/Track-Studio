import { randomUUID } from 'node:crypto'
import type { ExternalLibraryImportRequest } from '../../../shared/externalLibrary'
import {
  cleanupCopiedTracks,
  copyTracksToRekordboxDesktopStorage
} from '../rekordboxDesktopLibrary/storage'

export function copyExternalLibraryImport(
  request: ExternalLibraryImportRequest,
  reportProgress: Parameters<typeof copyTracksToRekordboxDesktopStorage>[1]['reportProgress']
) {
  const { externalId, targetRootDir, tracks } = request
  if (
    !externalId ||
    !Array.isArray(tracks) ||
    !tracks.length ||
    tracks.some((track) => typeof track?.filePath !== 'string' || !track.filePath.trim())
  ) {
    throw new Error('请选择目标歌单和有效的曲目。')
  }
  return copyTracksToRekordboxDesktopStorage(
    {
      targetRootDir,
      tracks: tracks.map(({ filePath, title }) => ({ filePath, displayName: title }))
    },
    { jobId: `external-library-copy-${randomUUID()}`, reportProgress }
  )
}

export async function cleanupExternalLibraryImport(paths: string[], errorMessage: string) {
  if (!paths.length) return errorMessage
  const remaining = await cleanupCopiedTracks(paths)
  return remaining.length
    ? `${errorMessage}。无法清理本次复制的文件：${remaining.join('、')}`
    : errorMessage
}
