import confirm from '@renderer/components/confirmDialog'
import libraryUtils from '@renderer/utils/libraryUtils'
import { openUsbImport } from '@renderer/utils/openUsbImport'
import { t } from '@renderer/utils/translate'
import { sortByPlaylistTrackNumber } from '@shared/playlistTrackOrder'
import type { ISongInfo } from 'src/types/globals'
import { loadSetPlaylistSongs, type UsbPlaylistSource } from './libraryContextMenuHelpers'

type PlaylistScan = {
  songListUUID?: string
  scanData?: ISongInfo[]
  perf?: { skippedCount: number; failedCount: number }
}

async function loadPlaylist({ type, uuid }: UsbPlaylistSource): Promise<ISongInfo[] | null> {
  // SET rows already carry the stored performance order, including repeated tracks.
  if (type === 'setList') return loadSetPlaylistSongs(uuid, { requireComplete: true })
  const path = libraryUtils.findDirPathByUuid(uuid)
  if (!path) return null
  const scan: PlaylistScan | null = await window.electron.ipcRenderer.invoke(
    'scanSongList',
    path,
    uuid
  )
  if (
    scan?.songListUUID !== uuid ||
    !Array.isArray(scan.scanData) ||
    scan.perf?.failedCount !== 0 ||
    scan.perf.skippedCount !== 0
  )
    return null
  return sortByPlaylistTrackNumber(scan.scanData)
}

const unavailable = (song: ISongInfo) =>
  song?.fileMissing ||
  song?.neteasePendingDownload ||
  song?.qqMusicDownloadActive ||
  typeof song?.filePath !== 'string' ||
  !/^(?:[a-z]:[\\/]|\/(?![\\/]))/i.test(song.filePath)

async function readFiles(source: UsbPlaylistSource) {
  const songs = await loadPlaylist(source).catch(() => null)
  if (!songs || songs.some(unavailable)) return null
  return songs.map((song) => song.filePath)
}

export async function handleUsbPlaylistExport(
  source: UsbPlaylistSource,
  runtime: { isProgressing: boolean },
  confirmTaskBusy: () => Promise<void>
) {
  if (runtime.isProgressing) return confirmTaskBusy()
  runtime.isProgressing = true
  try {
    const filePaths = await readFiles(source)
    if (!filePaths?.length) {
      await confirm({
        title: t('usbImport.menu'),
        content: [t(filePaths ? 'usbImport.emptySource' : 'usbImport.incompleteSource')],
        confirmShow: false
      })
      return
    }
    await openUsbImport({
      filePaths,
      sourcePlaylistName: source.name,
      // The main process verifies the files, but only the source knows if the list changed.
      verifySource: async () => {
        const current = await readFiles(source)
        return (
          current?.length === filePaths.length && current.every((file, i) => file === filePaths[i])
        )
      }
    })
  } finally {
    runtime.isProgressing = false
  }
}
