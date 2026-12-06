export type StudioSourceRequest = { playlistId: string; itemId: string }

export type StudioSourceLocation = {
  libraryName: 'FilterLibrary' | 'CuratedLibrary' | 'SetLibrary' | 'RecycleBin'
  songListUUID: string
  filePath: string
  rowKey?: string
}

export type StudioSourceResult =
  'located' | 'missing' | 'managed' | 'unavailable' | 'ready' | 'cancelled' | 'invalid-audio'
