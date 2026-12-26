import type { ISongInfo } from 'src/types/globals'
import { reportCaughtError } from './reportCaughtError'
import { libraryTreeTrackCountMap } from './libraryTreeSort'

export type LocalPlaylistReadOptions = {
  allowViewSnapshot?: boolean
  requireVerified?: boolean
}
type SourceResult = { scanData?: ISongInfo[]; songListUUID?: string }

export function requireScanData(result: SourceResult | null, uuid: string): ISongInfo[] {
  if (
    !Array.isArray(result?.scanData) ||
    (result.songListUUID !== undefined && result.songListUUID !== uuid)
  )
    throw new Error('Playlist source did not return its track list')
  return result.scanData
}

export async function loadLocalPlaylistTracks(
  { uuid, path }: { uuid: string; path: string },
  isCurrent: () => boolean,
  options?: LocalPlaylistReadOptions
) {
  if (options?.allowViewSnapshot) {
    try {
      const knownTrackCount = libraryTreeTrackCountMap[uuid]
      const snapshot = (await window.electron.ipcRenderer.invoke('playlist:fast-open', {
        songListUUID: uuid,
        songListPath: path,
        expectedTrackCount: knownTrackCount,
        requireVerified: options.requireVerified
      })) as { hit?: boolean; items?: ISongInfo[] } | null
      if (!isCurrent()) return []
      const snapshotCountMatches =
        typeof knownTrackCount !== 'number' ||
        (Array.isArray(snapshot?.items) && knownTrackCount === snapshot.items.length)
      if (snapshot?.hit && Array.isArray(snapshot.items) && snapshotCountMatches) {
        return snapshot.items
      }
    } catch (error) {
      if (isCurrent()) reportCaughtError('playlist:fast-open', error)
    }
    if (!isCurrent()) return []
  }
  const fast = (await window.electron.ipcRenderer.invoke('song-search:playlist-fast-load', {
    songListUUID: uuid
  })) as { hit?: boolean; items?: ISongInfo[] }
  if (!isCurrent()) return []
  if (fast?.hit && Array.isArray(fast.items)) return fast.items
  return requireScanData(await window.electron.ipcRenderer.invoke('scanSongList', path, uuid), uuid)
}
