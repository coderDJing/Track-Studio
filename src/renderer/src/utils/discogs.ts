import { t } from './translate'

export const DISCOGS_DEVELOPER_SETTINGS_URL = 'https://www.discogs.com/settings/developers'
/** Open login first; after sign-in/sign-up Discogs should land on Developer settings. */
export const DISCOGS_TOKEN_LOGIN_URL = `https://www.discogs.com/login?redirect=${encodeURIComponent(
  DISCOGS_DEVELOPER_SETTINGS_URL
)}`

export type DiscogsTokenStatus = {
  hasToken: boolean
}

export function hasConfiguredDiscogsToken(setting?: { discogsUserToken?: string }): boolean {
  return String(setting?.discogsUserToken || '').trim().length > 0
}

export async function fetchDiscogsTokenStatus(): Promise<DiscogsTokenStatus> {
  try {
    const status = (await window.electron.ipcRenderer.invoke(
      'discogs:getTokenStatus'
    )) as Partial<DiscogsTokenStatus> | null
    return { hasToken: status?.hasToken === true }
  } catch {
    return { hasToken: false }
  }
}

export function mapDiscogsClientError(code?: string): string {
  if (!code) return t('metadata.discogsTokenVerifyUnknown')
  const normalized = code.match(/\bDISCOGS_[A-Z0-9_]+\b/)?.[0] || ''
  switch (normalized) {
    case 'DISCOGS_TOKEN_INVALID':
      return t('metadata.discogsTokenInvalid')
    case 'DISCOGS_TOKEN_MISSING':
      return t('metadata.discogsTokenRequired')
    case 'DISCOGS_RATE_LIMITED':
      return t('metadata.discogsRateLimited')
    case 'DISCOGS_TIMEOUT':
      return t('metadata.discogsTokenVerifyTimeout')
    case 'DISCOGS_NETWORK':
      return t('metadata.discogsTokenVerifyNetwork')
    case 'DISCOGS_ABORTED':
      return t('metadata.discogsTokenVerifyUnknown')
    default:
      if (normalized.startsWith('DISCOGS_HTTP_')) return t('metadata.discogsTokenVerifyUnknown')
      return t('metadata.discogsTokenVerifyUnknown')
  }
}
