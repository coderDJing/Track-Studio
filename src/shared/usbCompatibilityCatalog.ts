import type { ISongInfo } from '../types/globals'

export type Library = 'deviceLibrary' | 'oneLibrary'
export type CatalogSource = {
  rootPath: string
  usbUuid: string
  libraryType: Library
  playlistId?: number
}

export type CatalogEntry = {
  trackId: number
  /** Zero-based. Absence means the analysis file could not be verified. */
  hotCueSlots?: number[]
  analyzePath?: string
  artworkPath?: string
  bpm?: number
  ambiguous?: boolean
}

export type CatalogTrack = {
  /** Normalized volume-relative audio path, independent of either catalog's numeric IDs. */
  id: string
  path: string
  title: string
  artist: string
  durationSec?: number
  entries: Partial<Record<Library, CatalogEntry>>
}

export type CatalogList = {
  id: number
  libraryType: Library
  name: string
  folders: string[]
  /** In playlist order, including repeated plays of the same audio. */
  trackIds: string[]
}

export type ListDiff = {
  status: 'missing' | 'order' | 'content' | 'uncertain' | 'same'
  deviceLibrary?: number
  oneLibrary?: number
  missingFromDevice: string[]
  missingFromOne: string[]
  reordered: string[]
}

export type Catalog = {
  tracks: CatalogTrack[]
  playlists: CatalogList[]
  libraries: Library[]
  differences: ListDiff[]
  errors: string[]
  revision?: string
  totals?: Partial<Record<Library, { tracks: number; playlists: number }>>
}

export type ResolvedTrack = {
  id: string
  deviceLibrary?: ISongInfo
  oneLibrary?: ISongInfo
  comparison: 'same' | 'different' | 'unknown' | 'single'
  bytes: number
}
