import { ref, watch } from 'vue'
import { t } from '@renderer/utils/translate'
import { DISCOGS_TOKEN_LOGIN_URL, mapDiscogsClientError } from '@renderer/utils/discogs'
import type { SettingDialogRuntimeStore, SettingPersist } from './context'

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error || '')

export const useDiscogsToken = (
  runtime: { setting: Pick<SettingDialogRuntimeStore['setting'], 'discogsUserToken'> },
  persist: SettingPersist
) => {
  const draft = ref(runtime.setting.discogsUserToken || '')
  watch(
    () => runtime.setting.discogsUserToken,
    (value, previous) => {
      if (draft.value === (previous || '')) draft.value = value || ''
    }
  )
  const validating = ref(false)
  const errorText = ref('')

  const openDeveloperSettings = () => {
    // Same pattern as AcoustID: open login/register, then land on the token page.
    window.electron.ipcRenderer.send('openLocalBrowser', DISCOGS_TOKEN_LOGIN_URL)
  }

  const handleBlur = async () => {
    if (validating.value) return
    const value = draft.value.trim()
    draft.value = value
    errorText.value = ''
    if (value === (runtime.setting.discogsUserToken || '')) return
    validating.value = true
    try {
      if (value) {
        try {
          await window.electron.ipcRenderer.invoke('discogs:validateToken', value)
        } catch (error) {
          errorText.value = mapDiscogsClientError(getErrorMessage(error))
          return
        }
      }
      await persist('discogsUserToken', { discogsUserToken: value })
    } catch {
      errorText.value = t('metadata.discogsTokenSaveFailed')
    } finally {
      validating.value = false
    }
  }

  return {
    discogsTokenDraft: draft,
    discogsTokenValidating: validating,
    discogsTokenErrorText: errorText,
    openDiscogsDeveloperSettings: openDeveloperSettings,
    handleDiscogsTokenBlur: handleBlur
  }
}
