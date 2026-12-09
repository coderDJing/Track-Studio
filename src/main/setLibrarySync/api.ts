import { is } from '@electron-toolkit/utils'
import store from '../store'
import { fetchWithSystemProxy } from '../fetchWithSystemProxy'
import { resolveBaseUrl } from '../serverDiscovery'
import { resolveDevCloudSyncUserKey } from '../../shared/cloudSyncDevUserKey'
import { SET_SYNC_VERSION, type SetSyncSnapshot } from '../../shared/setLibrarySync'
import { parseSetSnapshot } from './validation'

export const setSyncUserKey = (): string =>
  resolveDevCloudSyncUserKey(String(store.settingConfig.cloudSyncUserKey || '').trim(), is.dev)

export async function setSyncRequest(
  endpoint: 'pull' | 'push',
  body: Record<string, unknown>,
  signal: AbortSignal,
  userKey = setSyncUserKey(),
  assertContext?: () => void
): Promise<SetSyncSnapshot> {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(60_000)])
  const baseUrl = await resolveBaseUrl(requestSignal)
  requestSignal.throwIfAborted()
  assertContext?.()
  const response = await fetchWithSystemProxy(
    `${baseUrl}/frkbapi/v1/set-library-sync/${endpoint}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.CLOUD_SYNC_API_SECRET_KEY || ''}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ ...body, userKey, supportsAnalysisLocks: true }),
      signal: requestSignal
    }
  )
  const raw: unknown = await response.json().catch(() => null)
  requestSignal.throwIfAborted()
  if (
    !response.ok ||
    !raw ||
    typeof raw !== 'object' ||
    !('success' in raw) ||
    raw.success !== true
  ) {
    const code =
      raw && typeof raw === 'object' && 'error' in raw && typeof raw.error === 'string'
        ? raw.error
        : ''
    const statusCode = `SET_SYNC_HTTP_${response.status}`
    const message = [401, 403, 404, 429, 501].includes(response.status)
      ? statusCode
      : code || (response.ok ? 'SET_SYNC_INVALID_RESPONSE' : statusCode)
    throw Object.assign(new Error(message), {
      status: response.status
    })
  }
  const data = 'data' in raw ? raw.data : null
  if (
    data &&
    typeof data === 'object' &&
    'protocolVersion' in data &&
    Number.isInteger(data.protocolVersion) &&
    data.protocolVersion !== SET_SYNC_VERSION
  )
    throw new Error('SET_SYNC_PROTOCOL_UNSUPPORTED')
  const snapshot = parseSetSnapshot(data)
  if (!('supportsAnalysisLocks' in raw) || raw.supportsAnalysisLocks !== true)
    throw new Error('SET_SYNC_PROTOCOL_UNSUPPORTED')
  return snapshot
}
