export type LibraryMergeMode = 'copy' | 'delete-source'
export type LibraryMergeScope = 'full' | 'curated'
export type LibraryMergeDuplicatePlaylistPolicy = 'rename' | 'merge-into'
export type LibraryMergePhase =
  'preflight' | 'staging' | 'promoting' | 'committing' | 'deleting-source' | 'completed' | 'failed'
export type LibraryMergeStep = 'intro' | 'setup' | 'checking' | 'running' | 'completed' | 'failed'
export type LibraryMergeProgress = {
  phase: LibraryMergePhase
  copiedBytes: number
  totalBytes: number
  copiedFiles: number
  totalFiles: number
  currentPath?: string
}
export type SourceCheckIssueKind =
  | 'invalid-selection'
  | 'same-library'
  | 'nested-library'
  | 'version-incompatible'
  | 'unregistered-data'
  | 'invalid-library'
  | 'empty-curated-library'
  | 'insufficient-space'
  | 'space-unavailable'
  | 'current-library'
  | 'unavailable'
export type SourceCheckIssue = {
  kind: SourceCheckIssueKind
}
export type MergeResultSummary = {
  songListCount: number
  copiedFileCount: number
  sourceDeleteError: string
}
export type LibraryMergeBusyReason =
  | 'key-analysis'
  | 'metadata-auto-fill'
  | 'mixtape-waveform'
  | 'mixtape-raw-waveform'
  | 'background-task'
  | 'import'
  | 'audio-conversion'
  | 'playlist-batch-rename'
  | 'mixtape-stem'
  | 'mixtape-window'
  | 'recording'
  | 'unknown'
export type LibraryMergeBusyDetails = {
  blocking: LibraryMergeBusyReason[]
  cancellable: LibraryMergeBusyReason[]
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

export const getString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

export const getNumber = (value: unknown): number => {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? Math.max(0, numeric) : 0
}

export const isSuccessResponse = (value: unknown): value is Record<string, unknown> =>
  isRecord(value) && value.success === true

export const getErrorCode = (value: unknown): string =>
  isRecord(value) ? getString(value.code).toUpperCase() : ''

const KNOWN_BUSY_REASONS = new Set<LibraryMergeBusyReason>([
  'key-analysis',
  'metadata-auto-fill',
  'mixtape-waveform',
  'mixtape-raw-waveform',
  'background-task',
  'import',
  'audio-conversion',
  'playlist-batch-rename',
  'mixtape-stem',
  'mixtape-window',
  'recording'
])

export const normalizeBusyReason = (value: unknown): LibraryMergeBusyReason => {
  const reason = getString(value) as LibraryMergeBusyReason
  return KNOWN_BUSY_REASONS.has(reason) ? reason : 'unknown'
}

export const getBusyDetails = (value: unknown): LibraryMergeBusyDetails => {
  const details = isRecord(value) && isRecord(value.details) ? value.details : null
  const blockingRaw = details && Array.isArray(details.blocking) ? details.blocking : []
  const cancellableRaw = details && Array.isArray(details.cancellable) ? details.cancellable : []
  return {
    blocking: blockingRaw.map(normalizeBusyReason),
    cancellable: cancellableRaw.map(normalizeBusyReason)
  }
}

export const getSourceCheckIssueKind = (value: unknown): SourceCheckIssueKind => {
  const code = getErrorCode(value)
  if (code === 'SOURCE_MANIFEST_INVALID') return 'invalid-selection'
  if (code === 'SOURCE_EQUALS_TARGET') return 'same-library'
  if (code === 'NESTED_LIBRARY_ROOT') return 'nested-library'
  if (code === 'SOURCE_VERSION_INCOMPATIBLE' || code === 'SOURCE_SCHEMA_UNSUPPORTED') {
    return 'version-incompatible'
  }
  if (code === 'SOURCE_METADATA_UNSUPPORTED') return 'unregistered-data'
  if (code === 'SOURCE_CURATED_EMPTY') return 'empty-curated-library'
  if (code === 'INSUFFICIENT_SPACE') return 'insufficient-space'
  if (code === 'CAPACITY_UNAVAILABLE') return 'space-unavailable'
  if (code === 'TARGET_NOT_READY' || code === 'TARGET_VERSION_INCOMPATIBLE') {
    return 'current-library'
  }
  if (
    [
      'SOURCE_DATABASE_CORRUPT',
      'SOURCE_TREE_INVALID',
      'SOURCE_FILE_UNSAFE',
      'SOURCE_DATA_INVALID',
      'SOURCE_ANALYSIS_INVALID'
    ].includes(code)
  ) {
    return 'invalid-library'
  }
  return 'unavailable'
}

export const formatBytes = (value: number) => {
  const bytes = Math.max(0, Number(value) || 0)
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let index = 0
  let result = bytes
  while (result >= 1024 && index < units.length - 1) {
    result /= 1024
    index += 1
  }
  const precision = index === 0 || result >= 100 ? 0 : 1
  return `${result.toFixed(precision)} ${units[index]}`
}
