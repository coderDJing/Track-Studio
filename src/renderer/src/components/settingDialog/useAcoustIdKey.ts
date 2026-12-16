import { computed, getCurrentInstance, onBeforeUnmount, ref, watch } from 'vue'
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
  const savedNotice = ref(false)
  const hasAppKey = ref(true)
  const isDirty = computed(() => draft.value.trim() !== (runtime.setting.acoustIdUserKey || ''))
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

  void window.electron.ipcRenderer
    .invoke('acoustid:getClientKeyStatus')
    .then((status: { hasAppKey?: boolean } | null) => {
      if (!unmounted && typeof status?.hasAppKey === 'boolean') hasAppKey.value = status.hasAppKey
    })
    .catch(() => {})

  const openApplicationPage = () => {
    window.electron.ipcRenderer.send('openLocalBrowser', ACOUSTID_USER_KEY_LOGIN_URL)
  }

  const revertDraft = () => {
    draft.value = runtime.setting.acoustIdUserKey || ''
    errorText.value = ''
    clearSavedNotice()
  }

  const handleBlur = async (): Promise<boolean> => {
    if (inFlight) return inFlight
    const value = draft.value.trim()
    draft.value = value
    errorText.value = ''
    clearSavedNotice()
    if (value === (runtime.setting.acoustIdUserKey || '')) return true
    validating.value = true
    const task = (async () => {
      try {
        if (value) {
          try {
            await window.electron.ipcRenderer.invoke('acoustid:validateClientKey', value)
          } catch (error) {
            if (!unmounted) errorText.value = mapAcoustIdClientError(getErrorMessage(error))
            return false
          }
        }
        if (unmounted) return false
        await persist('acoustIdUserKey', { acoustIdUserKey: value })
        if (unmounted) return true
        savedNotice.value = true
        savedTimer = setTimeout(() => {
          savedTimer = null
          if (!unmounted) savedNotice.value = false
        }, 2500)
        return true
      } catch {
        if (!unmounted) errorText.value = t('metadata.acoustidKeySaveFailed')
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
    acoustIdKeyDraft: draft,
    acoustIdKeyValidating: validating,
    acoustIdKeyErrorText: errorText,
    acoustIdKeySaved: savedNotice,
    acoustIdKeyDirty: isDirty,
    acoustIdHasAppKey: hasAppKey,
    openAcoustIdSite: openApplicationPage,
    handleAcoustIdKeyBlur: handleBlur,
    revertAcoustIdKeyDraft: revertDraft
  }
}
