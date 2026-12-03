// 云同步相关共享类型
// 由 store / cloudSyncSyncDialog / cloudSyncSummaryDialog / App.vue 等复用

export type CloudSyncPhase =
  | 'waiting'
  | 'checking'
  | 'diffing'
  | 'analyzing'
  | 'pulling'
  | 'committing'
  | 'finalizing'
  | 'idle'

export type CloudSyncState = 'syncing' | 'success' | 'failed' | 'cancelled' | 'partial'

export type CloudSyncTrigger = 'manual' | 'scheduled'

export type CloudSyncResult =
  | 'success'
  | 'already_latest'
  | 'partial'
  | 'cancelled'
  | 'failed'
  | 'sync_in_progress'
  | 'rate_limited'
  | 'already_running'
  | 'not_configured'

export type CloudSyncProgressDetails = {
  clientCount?: number
  serverCount?: number
  toAddCount?: number
  pulledPages?: number
  totalPages?: number
}

export type CloudSyncProgressPayload = {
  phase: CloudSyncPhase
  percent: number
  cancelable?: boolean
  details?: CloudSyncProgressDetails
}

export type CloudSyncSummary = {
  partial?: boolean
  verifiedHashMatched?: boolean
  fingerprintMode?: import('../shared/fingerprints').FingerprintMode
  fingerprintIssue?: string
  uploadUnconfirmed?: boolean
  curatedArtistIssue?: string
  curatedArtistSkippedUnsupported?: boolean
  addedToServerCount?: number
  pulledToClientCount?: number
  curatedArtistClientInitialCount?: number
  curatedArtistClientCountAfter?: number
  curatedArtistServerInitialCount?: number
  curatedArtistServerCountAfter?: number
  durationMs?: number
  clientInitialCount?: number
  totalClientCountAfter?: number
  serverInitialCount?: number
  totalServerCountAfter?: number
}

export type CloudSyncNoticePayload = {
  code?: string
  message?: string
  retryAfterMs?: number
  currentInWindow?: number
  details?: {
    retryAfterMs?: number
  }
}

export type CloudSyncErrorPayload = {
  message?: string
  error?: {
    code?: string
    error?: string
    scope?: string
    retryAfterMs?: number
    details?: Record<string, unknown>
  }
}
