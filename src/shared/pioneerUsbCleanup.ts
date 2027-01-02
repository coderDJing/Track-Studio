export const cleanupKinds = [
  'unassigned',
  'orphan',
  'analysis',
  'artwork',
  'directory',
  'backup',
  'cache',
  'issue'
] as const
export type UsbCleanupKind = (typeof cleanupKinds)[number]
export type UsbCleanupSource = { rootPath: string; usbUuid: string }
export type UsbCleanupIssue =
  | 'missingAudio'
  | 'missingAnalysis'
  | 'invalidAnalysis'
  | 'mismatchedAnalysis'
  | 'missingArtwork'
  | 'invalidArtwork'
  | 'invalidDatabase'
  | 'unreadable'
  | 'protected'
export type UsbCleanupIssueTrack = { title: string; artist?: string; audioPath?: string }
export type UsbCleanupItem = {
  id: string
  kind: UsbCleanupKind
  /** Display path relative to the volume, with / separators. */
  path: string
  bytes: number
  issue?: UsbCleanupIssue
  /** An empty list means the catalog artwork record has no track references. */
  issueTracks?: UsbCleanupIssueTrack[]
  /** Present only for a missing companion of an indexed primary. */
  artworkPrimary?: string
  detail?: string
  title?: string
  artist?: string
  durationSec?: number
  libraryType?: 'deviceLibrary' | 'oneLibrary'
  trackId?: number
  analyzePath?: string
  artworkPath?: string
  hasCue?: boolean
  playCount?: number
  history?: { name: string; date?: string }[]
}
export type UsbCleanupProgress = {
  runId: string
  phase: 'library' | 'files' | 'verify' | 'commit' | 'repair' | 'identify' | 'restoreMedia'
  checked: number
  total?: number
  items?: UsbCleanupItem[]
}
export type UsbCleanupReport = {
  items: UsbCleanupItem[]
  totalBytes: number
  freeBytes: number
  complete: boolean
}
export type UsbCleanupRequest = UsbCleanupSource & { runId: string }
export type UsbCleanupSelection = UsbCleanupRequest & { ids: string[] }
export type UsbCleanupPlaylist = UsbCleanupSelection & {
  playlistId?: number
  playlistName: string
  libraryType: 'oneLibrary' | 'deviceLibrary'
}
export type UsbCleanupPlan = {
  token: string
  files: number
  bytes: number
  localBytes?: number
  historyEntries: number
  paths: string[]
}
export type UsbCleanupResponse<T> = { ok: true; result: T } | { ok: false; error: string }

export type UsbArtworkGroup = {
  id: string
  tracks: UsbCleanupIssueTrack[]
  items: UsbCleanupItem[]
  supported: boolean
}
export type UsbArtworkPreviewRequest = { runId: string; id: string; chooseFile?: boolean }
export type UsbArtworkPreview =
  | { status: 'missing' | 'invalid' | 'conflict' }
  | {
      status: 'ready'
      source: 'embedded' | 'file'
      token: string
      dataUrl: string
      paths: string[]
    }
export type UsbArtworkApplyRequest = {
  runId: string
  selections: { id: string; token: string }[]
}
export type UsbArtworkApplied = { groups: number; files: number }

export type UsbMediaRepairSkip =
  | 'noCandidate'
  | 'ambiguous'
  | 'catalog'
  | 'analysis'
  | 'waveform'
  | 'decode'
  | 'noArtwork'
  | 'conflict'
  | 'unsupported'
export type UsbMediaRepairPreview = {
  token: string
  renames: { from: string; to: string }[]
  artwork: { path: string; source: 'embedded' | 'library' | 'companion' }[]
  skipped: { path: string; reason: UsbMediaRepairSkip }[]
}
export type UsbMediaRepairApplied = { renamed: number; created: number }

/** Only standard exported JPEGs have a known companion name and dimensions. */
export const isUsbArtworkTarget = (relative: string) =>
  /^PIONEER\/(?:rekordbox\/)?Artwork\/(?:\d+\/)?[abc]\d+\.jpg$/i.test(relative)

/** The libraries can reuse image IDs for unrelated songs. Match complete sets
 * of audio paths, never titles or the numeric part of an artwork filename. */
export function groupArtworkIssues(items: readonly UsbCleanupItem[]): UsbArtworkGroup[] {
  const groups = new Map<string, UsbArtworkGroup>()
  for (const item of items) {
    const tracks = item.issueTracks
    if (item.kind !== 'issue' || item.issue !== 'missingArtwork' || !tracks?.length) continue
    const owners = tracks.map((t) => t.audioPath?.toLowerCase().normalize('NFC')).sort()
    const supported = owners.every(Boolean) && isUsbArtworkTarget(item.artworkPrimary ?? item.path)
    const key = supported ? JSON.stringify(owners) : item.id
    const group = groups.get(key)
    if (group) group.items.push(item)
    else groups.set(key, { id: item.id, tracks, items: [item], supported })
  }
  return [...groups.values()]
}
