import type { UsbBrowseLibraryType } from './rekordboxSources'

export type PioneerUsbPlaylistImportRequest = {
  rootPath: string
  usbUuid?: string
  libraryType: Exclude<UsbBrowseLibraryType, 'engineLibrary'>
  playlistId: number
  playlistName: string
  playlistUuid: string
}

export type PioneerUsbPlaylistImportResult =
  | { status: 'empty' }
  | { status: 'missing'; count: number; tracks: { position: number; name: string }[] }
  | { status: 'imported'; count: number; unreadableCues: number }
