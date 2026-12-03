import {
  getCuratedArtistLibrarySnapshot,
  replaceCuratedArtistLibrary
} from './curatedArtistLibrary'
import { isCloudRecord, isFingerprintHash, readCloudCount } from './cloudSyncFingerprintProtocol'
import { normalizeArtistName } from '../shared/artistNames'

type LimitedFetch = (
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1]
) => Promise<Response>

type SyncConfig = {
  baseUrl: string
  apiSecretKey: string
  userKey: string
}

type CuratedArtistSyncResponse = {
  success?: boolean
  error?: string
  message?: string
}

type CuratedArtistSyncError = Error & {
  response?: unknown
}

const CURATED_ARTIST_PREFIX = '/frkbapi/v1/curated-artist-sync'

export function getCuratedArtistSyncErrorPayload(error: unknown): unknown {
  return typeof error === 'object' && error ? (error as CuratedArtistSyncError).response : undefined
}

export function isCuratedArtistSyncUnsupportedServer(payload: unknown): boolean {
  const body = payload as CuratedArtistSyncResponse | null
  const errorCode = String(body?.error || '').toUpperCase()
  const message = String(body?.message || '')
  return errorCode === 'API_ROUTE_NOT_FOUND' || message.includes('API路由不存在')
}

type RemoteArtist = string | { name: string; fingerprints?: string[] }

const isValidArtistEntry = (value: unknown): value is RemoteArtist => {
  if (typeof value === 'string') return normalizeArtistName(value).length > 0
  return (
    isCloudRecord(value) &&
    typeof value.name === 'string' &&
    normalizeArtistName(value.name).length > 0 &&
    (value.count === undefined || (readCloudCount(value.count) ?? 0) > 0) &&
    (value.fingerprints === undefined ||
      (Array.isArray(value.fingerprints) && value.fingerprints.every(isFingerprintHash)))
  )
}

function invalidArtistSnapshot(message: string): CuratedArtistSyncError {
  return Object.assign(new Error(message), {
    response: { error: 'INVALID_CURATED_ARTIST_SNAPSHOT' }
  })
}

export async function syncCuratedArtistCloudSnapshot(params: {
  config: SyncConfig
  limitedFetch: LimitedFetch
  beforeApply?: () => void
}) {
  const { config, limitedFetch } = params
  const localSnapshot = getCuratedArtistLibrarySnapshot()
  const payload = {
    userKey: config.userKey,
    artists: localSnapshot.items,
    count: localSnapshot.count,
    hash: localSnapshot.hash
  }

  const response = await limitedFetch(`${config.baseUrl}${CURATED_ARTIST_PREFIX}/sync`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiSecretKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  })
  const json = await response.json()

  if (!response.ok || json?.success !== true) {
    const error = new Error('curated artist sync failed') as CuratedArtistSyncError
    error.response = json
    throw error
  }

  const items: unknown = json?.mergedSnapshot?.items
  if (!Array.isArray(items) || !items.every(isValidArtistEntry)) {
    throw invalidArtistSnapshot('Malformed curated artist snapshot')
  }
  const reportedCount: unknown = json?.mergedSnapshot?.artistCount
  if (reportedCount !== undefined && readCloudCount(reportedCount) !== items.length) {
    throw invalidArtistSnapshot('Curated artist snapshot has an inconsistent count')
  }
  const serverArtists = new Map<string, Set<string> | undefined>()
  for (const entry of items) {
    const name = normalizeArtistName(typeof entry === 'string' ? entry : entry.name)
    if (serverArtists.has(name)) throw invalidArtistSnapshot('Duplicate artist in merged snapshot')
    const fingerprints = typeof entry === 'string' ? undefined : entry.fingerprints
    serverArtists.set(name, fingerprints && new Set(fingerprints.map((item) => item.toLowerCase())))
  }
  // The sync response is additive. Reject a snapshot that would erase a submitted entry.
  for (const artist of localSnapshot.items) {
    const name = normalizeArtistName(artist.name)
    const remoteFingerprints = serverArtists.get(name)
    if (
      !serverArtists.has(name) ||
      artist.fingerprints.some((hash) => remoteFingerprints && !remoteFingerprints.has(hash))
    ) {
      throw invalidArtistSnapshot('Curated artist merge omitted local data')
    }
  }
  params.beforeApply?.()
  if (getCuratedArtistLibrarySnapshot().hash !== localSnapshot.hash) {
    const error = new Error(
      'Curated artists were edited during synchronization'
    ) as CuratedArtistSyncError
    error.response = { error: 'CURATED_ARTIST_LOCAL_CHANGED' }
    throw error
  }
  const mergedSnapshot = replaceCuratedArtistLibrary(items)
  return {
    localSnapshot,
    mergedSnapshot,
    response: json
  }
}
