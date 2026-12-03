import { ref, watch } from 'vue'
import { t } from '@renderer/utils/translate'
import { mapAcoustIdClientError, ACOUSTID_USER_KEY_LOGIN_URL } from '@renderer/utils/acoustid'
import type { SettingDialogRuntimeStore, SettingPersist } from './context'

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error || '')

export const useAcoustIdKey = (
  runtime: { setting: Pick<SettingDialogRuntimeStore['setting'], 'acoustIdUserKey'> },
  persist: SettingPersist
) => {
  const draft = ref(runtime.setting.acoustIdUserKey || '')
  watch(
    () => runtime.setting.acoustIdUserKey,
    (value, previous) => {
      if (draft.value === (previous || '')) draft.value = value || ''
    }
  )
  const validating = ref(false)
  const errorText = ref('')
  const hasAppKey = ref(true)

  void window.electron.ipcRenderer
    .invoke('acoustid:getClientKeyStatus')
    .then((status: { hasAppKey?: boolean } | null) => {
      if (typeof status?.hasAppKey === 'boolean') hasAppKey.value = status.hasAppKey
    })
    .catch(() => {})

  const openApplicationPage = () => {
    window.electron.ipcRenderer.send('openLocalBrowser', ACOUSTID_USER_KEY_LOGIN_URL)
  }

  const handleBlur = async () => {
    if (validating.value) return
    const value = draft.value.trim()
    draft.value = value
    errorText.value = ''
    if (value === (runtime.setting.acoustIdUserKey || '')) return
    validating.value = true
    try {
      if (value) {
        try {
          await window.electron.ipcRenderer.invoke('acoustid:validateClientKey', value)
        } catch (error) {
          errorText.value = mapAcoustIdClientError(getErrorMessage(error))
          return
        }
      }
      await persist('acoustIdUserKey', { acoustIdUserKey: value })
    } catch {
      errorText.value = t('metadata.acoustidKeySaveFailed')
    } finally {
      validating.value = false
    }
  }

  return {
    acoustIdKeyDraft: draft,
    acoustIdKeyValidating: validating,
    acoustIdKeyErrorText: errorText,
    acoustIdHasAppKey: hasAppKey,
    openAcoustIdSite: openApplicationPage,
    handleAcoustIdKeyBlur: handleBlur
  }
}
