import { t } from './translate'

export const ACOUSTID_USER_KEY_PAGE = 'https://acoustid.org/api-key'
export const ACOUSTID_USER_KEY_LOGIN_URL = `https://acoustid.org/login?return_url=${encodeURIComponent(ACOUSTID_USER_KEY_PAGE)}`

export type AcoustIdKeyStatus = {
  hasAppKey: boolean
  hasUserKey: boolean
  hasEffectiveKey: boolean
}

export function hasConfiguredAcoustIdUserKey(setting?: { acoustIdUserKey?: string }): boolean {
  return String(setting?.acoustIdUserKey || '').trim().length > 0
}

export async function fetchAcoustIdKeyStatus(): Promise<AcoustIdKeyStatus> {
  try {
    const status = (await window.electron.ipcRenderer.invoke(
      'acoustid:getClientKeyStatus'
    )) as Partial<AcoustIdKeyStatus> | null
    const hasAppKey = status?.hasAppKey === true
    const hasUserKey = status?.hasUserKey === true
    return {
      hasAppKey,
      hasUserKey,
      hasEffectiveKey: status?.hasEffectiveKey === true && hasAppKey && hasUserKey
    }
  } catch {
    return {
      hasAppKey: true,
      hasUserKey: false,
      hasEffectiveKey: false
    }
  }
}

export async function hasEffectiveAcoustIdKey(_setting?: {
  acoustIdUserKey?: string
}): Promise<boolean> {
  const status = await fetchAcoustIdKeyStatus()
  return status.hasEffectiveKey
}

export async function explainAcoustIdLookupBlock(): Promise<string[] | null> {
  const status = await fetchAcoustIdKeyStatus()
  if (status.hasEffectiveKey) return null
  if (!status.hasAppKey) return [t('metadata.acoustidAppKeyMissing')]
  return [t('metadata.autoFillFingerprintHintMissing'), t('metadata.autoFillFingerprintHintGuide')]
}

export function mapAcoustIdClientError(code?: string): string {
  if (!code) return t('metadata.acoustidKeyVerifyUnknown')
  const normalized = code.match(/\bACOUSTID_[A-Z0-9_]+\b/)?.[0] || ''
  switch (normalized) {
    case 'ACOUSTID_USER_KEY_INVALID':
    case 'ACOUSTID_CLIENT_INVALID':
      return t('metadata.acoustidKeyInvalid')
    case 'ACOUSTID_APP_KEY_MISSING':
      return t('metadata.acoustidAppKeyMissing')
    case 'ACOUSTID_RATE_LIMITED':
      return t('metadata.musicbrainzAcoustIdRateLimited')
    case 'ACOUSTID_TIMEOUT':
      return t('metadata.acoustidKeyVerifyTimeout')
    case 'ACOUSTID_NETWORK':
      return t('metadata.acoustidKeyVerifyNetwork')
    case 'ACOUSTID_ABORTED':
      return t('metadata.acoustidKeyVerifyUnknown')
    default:
      if (normalized.startsWith('ACOUSTID_HTTP_') || normalized === 'ACOUSTID_LOOKUP_FAILED') {
        return t('metadata.acoustidKeyVerifyUnknown')
      }
      return t('metadata.acoustidKeyVerifyUnknown')
  }
}
