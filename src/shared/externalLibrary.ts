import type { SongBeatGridMapV2 } from './songBeatGridMapV2'
import type { DjSourceRecyclePlan } from './djSourceRecycle'
export type ExternalLibraryKind = 'serato' | 'traktor' | 'engineDj'

export const isExternalLibraryKind = (value: unknown): value is ExternalLibraryKind =>
  value === 'serato' || value === 'traktor' || value === 'engineDj'

export type ExternalLibrarySourceProbe = {
  kind: ExternalLibraryKind
  available: boolean
  legacyEngineVersion?: string
  sourceKey: string
  sourcePath: string
  displayName: string
}

export type ExternalCueKind = 'hotCue' | 'memory' | 'loop' | 'grid'

export type ExternalLibraryCue = {
  kind: ExternalCueKind
  positionMs: number
  endPositionMs?: number
  slot?: number
  name?: string
  bpm?: number
  color?: string
  downbeatBeatOffset?: number
}

export type ExternalLibraryTrack = {
  id: string
  filePath: string
  title?: string
  artist?: string
  album?: string
  genre?: string
  label?: string
  comment?: string
  key?: string
  bpm?: number
  durationSec?: number
  bitrate?: number
  sampleRate?: number
  timeBasisOffsetMs?: number
  fileFormat?: string
  rating?: number
  colorId?: number
  year?: number
  dateAdded?: string
  missing?: boolean
  audioId?: string
  coverPath?: string
  waveformOverview?: Uint8Array
  cues: ExternalLibraryCue[]
}

export type ExternalLibraryPlaylist = {
  id: string
  name: string
  parentId: string | null
  isFolder: boolean
  isSmartPlaylist?: boolean
  smartRulesSupported?: boolean
  trackIds: string[]
  order: number
}

export type ExternalLibraryMutationResponse = {
  ok: boolean
  summary: {
    errorMessage: string
    logPath?: string
    playlistId?: number
    externalId?: string
    parentExternalId?: string
    removedCount?: number
    addedCount?: number
    skippedGridCount?: number
    refreshFailed?: boolean
    mappedMemoryCueCount?: number
    recyclableSourcePaths?: string[]
    recyclePlan?: DjSourceRecyclePlan
    storedPaths?: string[]
    skippedDuplicateCount?: number
  }
}

export type ExternalLibraryPlaylistWriteTarget = {
  mode: 'append'
  externalId: string
  playlistName?: string
}

export type ExternalTrackMetadata = {
  beatGridMap?: SongBeatGridMapV2
  storedPath: string
  title?: string
  artist?: string
  album?: string
  genre?: string
  key?: string
  bpm?: number
  durationSec?: number
  bitrate?: number
  hotCues?: Array<{
    slot: number
    sec: number
    label?: string
    color?: string
    isLoop?: boolean
    loopEndSec?: number
  }>
  memoryCues?: Array<{
    sec: number
    comment?: string
    color?: string
    isLoop?: boolean
    loopEndSec?: number
  }>
}

export type ExternalLibrarySnapshot = {
  kind: ExternalLibraryKind
  rootPath: string
  libraryPath: string
  tracks: ExternalLibraryTrack[]
  playlists: ExternalLibraryPlaylist[]
  warnings: string[]
}

export type ExternalPlaylistMutationRequest = {
  operation:
    | 'create-playlist'
    | 'create-folder'
    | 'rename'
    | 'move'
    | 'delete'
    | 'remove-tracks'
    | 'reorder-tracks'
    | 'write-tracks'
  sourcePath: string
  externalId?: string
  parentExternalId?: string
  name?: string
  rowKeys?: string[]
  targetIndex?: number
  seq?: number
  trackPaths?: string[]
  trackMetadata?: ExternalTrackMetadata[]
  syncMixCues?: boolean
}

export const isSeratoV4SourcePath = (sourcePath: string) =>
  /(?:^|\/)(?:serato|_serato_)\/library$/i.test(sourcePath.replace(/\\/g, '/').replace(/\/+$/, ''))

export function externalDjWriteMenuKind(menu: string): ExternalLibraryKind | undefined {
  switch (menu) {
    case 'library.writeToSeratoPlaylist':
      return 'serato'
    case 'library.writeToTraktorPlaylist':
      return 'traktor'
    case 'library.writeToEngineDjPlaylist':
      return 'engineDj'
  }
}

export type ExternalLibraryImportRequest = {
  kind: ExternalLibraryKind
  path: string
  externalId: string
  targetRootDir: string
  returnStoredPaths?: boolean
  tracks: Array<Omit<ExternalTrackMetadata, 'storedPath'> & { filePath: string }>
}
