import { computed, getCurrentInstance, onBeforeUnmount, ref, watch } from 'vue'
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
  const savedNotice = ref(false)
  const isDirty = computed(() => draft.value.trim() !== (runtime.setting.discogsUserToken || ''))
  let inFlight: Promise<boolean> | null = null
  let savedTimer: ReturnType<typeof setTimeout> | null = null

  const clearSavedNotice = () => {
    savedNotice.value = false
    if (savedTimer) {
      clearTimeout(savedTimer)
      savedTimer = null
    }
  }

  if (getCurrentInstance()) onBeforeUnmount(clearSavedNotice)

  const openDeveloperSettings = () => {
    // Same pattern as AcoustID: open login/register, then land on the token page.
    window.electron.ipcRenderer.send('openLocalBrowser', DISCOGS_TOKEN_LOGIN_URL)
  }

  const handleBlur = async (): Promise<boolean> => {
    if (inFlight) return inFlight
    const value = draft.value.trim()
    draft.value = value
    errorText.value = ''
    clearSavedNotice()
    if (value === (runtime.setting.discogsUserToken || '')) return true
    validating.value = true
    const task = (async () => {
      try {
        if (value) {
          try {
            await window.electron.ipcRenderer.invoke('discogs:validateToken', value)
          } catch (error) {
            errorText.value = mapDiscogsClientError(getErrorMessage(error))
            return false
          }
        }
        await persist('discogsUserToken', { discogsUserToken: value })
        savedNotice.value = true
        savedTimer = setTimeout(() => {
          savedTimer = null
          savedNotice.value = false
        }, 2500)
        return true
      } catch {
        errorText.value = t('metadata.discogsTokenSaveFailed')
        return false
      } finally {
        validating.value = false
        inFlight = null
      }
    })()
    inFlight = task
    return task
  }

  return {
    discogsTokenDraft: draft,
    discogsTokenValidating: validating,
    discogsTokenErrorText: errorText,
    discogsTokenSaved: savedNotice,
    discogsTokenDirty: isDirty,
    openDiscogsDeveloperSettings: openDeveloperSettings,
    handleDiscogsTokenBlur: handleBlur
  }
}
