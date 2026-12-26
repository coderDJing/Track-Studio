import type { IPioneerPlaylistTreeNode, ISongInfo } from 'src/types/globals'
import type {
  UsbCleanupItem,
  UsbCleanupPlaylist,
  UsbCleanupResponse,
  UsbCleanupSelection
} from '@shared/pioneerUsbCleanup'
import { applySetCueChoice, markedSetRows } from '@shared/setCueSelection'
import selectSongListDialog from '@renderer/components/selectSongListDialog'
import { notifyFilterLibraryReceivedSongs } from '@renderer/composables/userGuideBridge'
import { writeHorizontalBrowseBeatGrid } from '@renderer/composables/horizontalBrowse/horizontalBrowseDetailGridPersistence'
import { RendererFilePathMap, sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { appendExternalSongsToSet } from '@renderer/utils/setCustody'
import { chooseSetCueRows } from '@renderer/utils/setCueSelection'
import { copySongCueDefinitionsToTargets } from '@renderer/utils/songCueTransfer'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import { cleanupSource, type CleanupDrive } from './usbCleanupMedia'

export type LocalTarget = 'FilterLibrary' | 'CuratedLibrary' | 'SetLibrary'
export type PlaylistChoice = Pick<UsbCleanupPlaylist, 'playlistId' | 'playlistName'>
export type PlaylistOption = { id: number; name: string; path: string }

export function cleanupPlaylistMode(tracks: readonly UsbCleanupItem[], drive: CleanupDrive) {
  if (!tracks.length || tracks.some((row) => row.issue) || drive.libraryType === 'engineLibrary')
    return null
  if (tracks.every((row) => row.kind === 'orphan' && !!row.analyzePath))
    return { recovery: true, libraryType: drive.libraryType }
  const type = tracks[0].libraryType
  if (
    !type ||
    !tracks.every(
      (row) =>
        row.kind === 'unassigned' && row.libraryType === type && row.trackId && row.trackId > 0
    )
  )
    return null
  return { recovery: false, libraryType: type }
}

export function cleanupPlaylistOptions(
  nodes: readonly IPioneerPlaylistTreeNode[]
): PlaylistOption[] {
  const options: PlaylistOption[] = []
  function walk(items: readonly IPioneerPlaylistTreeNode[], parent: string) {
    for (const row of items) {
      if (
        row.isAllTracks ||
        row.isHistory ||
        row.isPlayHistory ||
        row.isPlayHistoryNotice ||
        row.isSmartPlaylist ||
        row.readOnly
      )
        continue
      const path = parent ? parent + ' / ' + row.name : row.name
      if (row.isFolder) walk(row.children ?? [], path)
      else if (row.id > 0) options.push({ id: row.id, name: row.name, path })
    }
  }
  walk(nodes, '')
  return options
}

export async function loadCleanupPlaylists(
  drive: CleanupDrive,
  libraryType: UsbCleanupPlaylist['libraryType']
) {
  const response: { treeNodes: IPioneerPlaylistTreeNode[] } =
    await window.electron.ipcRenderer.invoke(
      'pioneer-device-library:load-tree',
      drive.path,
      libraryType,
      drive.usbUuid
    )
  return cleanupPlaylistOptions(response.treeNodes)
}

export async function addCleanupTracks(payload: UsbCleanupPlaylist) {
  const response: UsbCleanupResponse<void> = await window.electron.ipcRenderer.invoke(
    'pioneer-device-library:cleanup-add',
    payload
  )
  if (!response.ok) throw Error(response.error)
}

async function resolveTracks(request: UsbCleanupSelection) {
  const response: UsbCleanupResponse<ISongInfo[]> = await window.electron.ipcRenderer.invoke(
    'pioneer-device-library:cleanup-resolve',
    request
  )
  if (!response.ok) throw Error(response.error)
  if (
    response.result.length !== request.ids.length ||
    response.result.some((song) => !song.filePath || song.fileMissing)
  ) {
    throw Error(t('usbCleanupMedia.stale'))
  }
  return response.result
}

type CopyResult = {
  movedEntries: Array<{ sourcePath: string; targetPath: string }>
  failed: number
}

export async function copyCleanupTracks(
  drive: CleanupDrive,
  runId: string,
  ids: string[],
  target: LocalTarget
) {
  const choice = await selectSongListDialog({ libraryName: target, actionMode: 'copy' })
  if (choice === 'cancel') return 0
  const request = { ...cleanupSource(drive, runId), ids }
  const songs = await resolveTracks(request)
  if (target === 'SetLibrary') {
    const marked = markedSetRows(songs)
    let selected = songs
    if (marked.length) {
      const inherit = await chooseSetCueRows(marked, songs.length)
      if (!inherit) return 0
      // The device may have changed while the Cue selection dialog was open.
      const verified = await resolveTracks(request)
      if (
        verified.some((song, index) => !sameRendererFilePath(song.filePath, songs[index].filePath))
      )
        throw Error(t('usbCleanupMedia.stale'))
      selected = applySetCueChoice(verified, inherit)
    }
    const inserted = await appendExternalSongsToSet(
      {
        playlistUuid: choice.uuid,
        items: selected.map((song) => ({ song, originPathSnapshot: drive.path }))
      },
      true
    )
    if (inserted.length !== songs.length)
      throw Error(t('usbCleanupMedia.partial', { copied: inserted.length, total: songs.length }))
    return inserted.length
  }
  const destination = libraryUtils.findDirPathByUuid(choice.uuid)
  if (!destination) throw Error(t('library.notExistOnDisk'))
  const { movedEntries, failed }: CopyResult = await window.electron.ipcRenderer.invoke(
    'moveSongsToDir',
    songs.map((song) => song.filePath),
    destination,
    {
      mode: 'copy',
      returnSummary: true,
      curatedArtistNames: songs.map((song) => song.artist ?? '')
    }
  )
  // A partial copy must not shift cues onto a neighbouring track.
  const byPath = new RendererFilePathMap(songs.map((song) => [song.filePath, song] as const))
  const entries = movedEntries.map(({ sourcePath, targetPath }) => ({
    sourceSong: byPath.get(sourcePath),
    targetFilePath: targetPath
  }))
  if (entries.length) {
    try {
      await copySongCueDefinitionsToTargets(entries)
      for (const { sourceSong, targetFilePath } of entries) {
        if (sourceSong?.beatGridMap)
          await writeHorizontalBrowseBeatGrid(
            targetFilePath,
            sourceSong.beatGridMap,
            true,
            sourceSong.timeBasisOffsetMs
          )
      }
    } catch (error) {
      throw new Error(t('usbCleanupMedia.metadataFailed', { count: entries.length }), {
        cause: error
      })
    } finally {
      emitter.emit('playlistContentChanged', { uuids: [choice.uuid] })
      if (target === 'FilterLibrary') notifyFilterLibraryReceivedSongs()
    }
  }
  if (failed || entries.length !== songs.length)
    throw Error(t('usbCleanupMedia.partial', { copied: entries.length, total: songs.length }))
  return entries.length
}
