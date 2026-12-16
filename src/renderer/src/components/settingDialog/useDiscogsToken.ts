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
  let unmounted = false

  const clearSavedNotice = () => {
    savedNotice.value = false
    if (savedTimer) {
      clearTimeout(savedTimer)
      savedTimer = null
    }
  }

  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      unmounted = true
      clearSavedNotice()
    })
  }

  const openDeveloperSettings = () => {
    // Same pattern as AcoustID: open login/register, then land on the token page.
    window.electron.ipcRenderer.send('openLocalBrowser', DISCOGS_TOKEN_LOGIN_URL)
  }

  const revertDraft = () => {
    draft.value = runtime.setting.discogsUserToken || ''
    errorText.value = ''
    clearSavedNotice()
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
            if (!unmounted) errorText.value = mapDiscogsClientError(getErrorMessage(error))
            return false
          }
        }
        if (unmounted) return false
        await persist('discogsUserToken', { discogsUserToken: value })
        if (unmounted) return true
        savedNotice.value = true
        savedTimer = setTimeout(() => {
          savedTimer = null
          if (!unmounted) savedNotice.value = false
        }, 2500)
        return true
      } catch {
        if (!unmounted) errorText.value = t('metadata.discogsTokenSaveFailed')
        return false
      } finally {
        if (!unmounted) validating.value = false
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
    handleDiscogsTokenBlur: handleBlur,
    revertDiscogsTokenDraft: revertDraft
  }
}
