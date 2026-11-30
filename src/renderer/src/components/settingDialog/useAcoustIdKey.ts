import { ref } from 'vue'
import { mapAcoustIdClientError, ACOUSTID_USER_KEY_LOGIN_URL } from '@renderer/utils/acoustid'
import type { SettingDialogRuntimeStore, SettingPersist } from './context'

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error || '')

export const useAcoustIdKey = (runtime: SettingDialogRuntimeStore, persist: SettingPersist) => {
  const lastValidUserKey = ref(String(runtime.setting.acoustIdUserKey || '').trim())
  runtime.setting.acoustIdUserKey = lastValidUserKey.value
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
    const rawValue = runtime.setting.acoustIdUserKey || ''
    const trimmed = rawValue.trim()
    if (rawValue !== trimmed) {
      runtime.setting.acoustIdUserKey = trimmed
    }

    if (trimmed === lastValidUserKey.value) {
      errorText.value = ''
      if (rawValue !== trimmed) {
        await persist('acoustIdUserKey')
      }
      return
    }

    if (!trimmed) {
      lastValidUserKey.value = ''
      errorText.value = ''
      runtime.setting.acoustIdUserKey = ''
      await persist('acoustIdUserKey')
      return
    }

    validating.value = true
    try {
      await window.electron.ipcRenderer.invoke('acoustid:validateClientKey', trimmed)
      lastValidUserKey.value = trimmed
      errorText.value = ''
      runtime.setting.acoustIdUserKey = trimmed
      await persist('acoustIdUserKey')
    } catch (error) {
      errorText.value = mapAcoustIdClientError(getErrorMessage(error))
      runtime.setting.acoustIdUserKey = lastValidUserKey.value
    } finally {
      validating.value = false
    }
  }

  return {
    lastValidAcoustIdUserKey: lastValidUserKey,
    acoustIdKeyValidating: validating,
    acoustIdKeyErrorText: errorText,
    acoustIdHasAppKey: hasAppKey,
    openAcoustIdSite: openApplicationPage,
    handleAcoustIdKeyBlur: handleBlur
  }
}
