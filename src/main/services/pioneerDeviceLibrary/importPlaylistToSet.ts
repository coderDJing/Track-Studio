import { prepareUsbSetCueImport } from '../setCueImport'
import path from 'node:path'
import type {
  PioneerUsbPlaylistImportRequest,
  PioneerUsbPlaylistImportResult
} from '../../../shared/pioneerUsbPlaylistImport'
import { appendSetCustodyItems, type SetCustodyProgress } from '../appendSetCustodyItems'
import { attachPioneerPlaylistRuntime, loadPioneerPlaylistTracksByDrivePath } from './tree'
import { readPioneerUsbSourceRevision } from './usbSourceRevision'
import { withPioneerUsbRead } from './usbWrite'

export async function importPioneerUsbPlaylistToSet(
  request: PioneerUsbPlaylistImportRequest,
  onProgress: (progress: SetCustodyProgress) => void
): Promise<PioneerUsbPlaylistImportResult> {
  if (
    !request ||
    typeof request.rootPath !== 'string' ||
    !path.isAbsolute(request.rootPath) ||
    (request.libraryType !== 'deviceLibrary' && request.libraryType !== 'oneLibrary') ||
    !Number.isInteger(request.playlistId) ||
    request.playlistId <= 0 ||
    request.playlistId > 0xffffffff ||
    typeof request.playlistName !== 'string' ||
    typeof request.playlistUuid !== 'string' ||
    !request.playlistUuid ||
    (request.usbUuid !== undefined && typeof request.usbUuid !== 'string')
  ) {
    throw new Error('Invalid rekordbox USB playlist import request')
  }

  const { rootPath, usbUuid, playlistId, libraryType, playlistUuid } = request
  const readRevision = () =>
    readPioneerUsbSourceRevision(rootPath, libraryType, usbUuid || '', { allowUnidentified: true })
  const assertRevision = async (expected: string) => {
    if (!expected || (await readRevision()) !== expected) {
      throw new Error('Rekordbox USB library changed or was disconnected')
    }
  }

  const prepared = await withPioneerUsbRead(rootPath, async () => {
    const revision = await readRevision()
    if (!revision) throw new Error('Rekordbox USB library changed or was disconnected')
    const { tracks, trackTotal, playlistName, partial } =
      await loadPioneerPlaylistTracksByDrivePath(rootPath, playlistId, libraryType, {
        includeRuntime: false,
        includeMissingEntries: true
      })
    if (playlistName !== request.playlistName.trim()) {
      throw new Error('Rekordbox USB playlist changed')
    }
    if (partial) throw new Error('Device Library 只能部分读取，请先修复曲库')
    const missing = tracks
      .filter((track) => track.fileMissing)
      .map((track) => ({ position: track.entryIndex, name: track.title || track.fileName }))
    const missingCount = missing.length + Math.max(0, trackTotal - tracks.length)
    if (missingCount) return { status: 'missing' as const, count: missingCount, tracks: missing }
    if (!tracks.length) return { status: 'empty' as const }

    const ordered = tracks.slice().sort((a, b) => a.entryIndex - b.entryIndex)
    const songs = await attachPioneerPlaylistRuntime(rootPath, ordered, { includeCues: true })
    await assertRevision(revision)
    return { status: 'ready' as const, revision, songs, playlistName }
  })
  if (prepared.status !== 'ready') return prepared

  const originPathSnapshot = prepared.playlistName
    ? `${rootPath} / ${prepared.playlistName}`
    : rootPath
  const selection = prepareUsbSetCueImport(prepared.songs, rootPath, request.cueAnswer)
  if (selection.status === 'choose-cues') return selection
  const inserted = await appendSetCustodyItems(
    {
      playlistUuid,
      items: selection.songs.map((song) => ({
        song: {
          ...song,
          cover: null,
          bitrate: song.bitrate,
          beatGridSource: song.beatGridMap?.source
        },
        originPathSnapshot
      }))
    },
    onProgress,
    () => withPioneerUsbRead(rootPath, () => assertRevision(prepared.revision))
  )
  const unreadableCues = prepared.songs.filter(
    (song) => !Array.isArray(song.hotCues) || !Array.isArray(song.memoryCues)
  ).length
  return { status: 'imported', count: inserted.length, unreadableCues }
}
