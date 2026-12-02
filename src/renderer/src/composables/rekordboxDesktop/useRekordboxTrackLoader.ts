import { isExternalLibraryKind, type ExternalLibraryKind } from '@shared/externalLibrary'
import { buildRekordboxSourceChannel } from '@shared/rekordboxSources'
import type { RekordboxSourceKind, RekordboxSourceLibraryType } from '@shared/rekordboxSources'
import type { IPioneerPlaylistTrack } from '../../../../types/globals'

export type DjPlaylistSourceKind = RekordboxSourceKind | ExternalLibraryKind

export const loadRekordboxPlaylistTracks = async ({
  sourceKind,
  playlistId,
  sourceRootPath,
  sourceLibraryType
}: {
  sourceKind: DjPlaylistSourceKind
  playlistId: number
  sourceRootPath?: string
  sourceLibraryType?: RekordboxSourceLibraryType | ''
}): Promise<{ tracks?: IPioneerPlaylistTrack[] }> => {
  if (isExternalLibraryKind(sourceKind)) {
    return window.electron.ipcRenderer.invoke('external-library:load-playlist-tracks', {
      kind: sourceKind,
      path: sourceRootPath,
      playlistId,
      fresh: true
    })
  }
  if (sourceKind === 'desktop') {
    return (await window.electron.ipcRenderer.invoke(
      buildRekordboxSourceChannel('desktop', 'load-playlist-tracks'),
      playlistId
    )) as { tracks?: IPioneerPlaylistTrack[] }
  }

  const rootPath = String(sourceRootPath || '').trim()
  if (!rootPath) return { tracks: [] }
  return (await window.electron.ipcRenderer.invoke(
    buildRekordboxSourceChannel('usb', 'load-playlist-tracks'),
    rootPath,
    playlistId,
    sourceLibraryType || undefined
  )) as { tracks?: IPioneerPlaylistTrack[] }
}
