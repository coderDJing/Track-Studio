import { computed, ref } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import type { SettingDialogRuntimeStore, SettingPersist } from './context'

export const useLibraryLocation = (
  runtime: {
    isProgressing: boolean
    setting: Pick<SettingDialogRuntimeStore['setting'], 'databaseUrl'>
  },
  persist: SettingPersist,
  closeImmediately: () => void
) => {
  const currentLibraryPathText = computed(
    () => runtime.setting.databaseUrl || t('database.notConfigured')
  )

  const openInExplorer = () => {
    window.electron.ipcRenderer.send('open-current-library-root-in-explorer')
  }

  const reselecting = ref(false)
  const errorKey = ref('')
  const reselect = async () => {
    if (reselecting.value) return
    reselecting.value = true
    errorKey.value = ''
    let failureKey = 'database.reselectFailed'
    try {
      if (runtime.isProgressing) {
        errorKey.value = 'import.waitForTask'
        return
      }
      const result = await confirm({
        confirmText: t('dialog.reselect'),
        title: t('dialog.hint'),
        content: [t('database.locationRetain'), t('database.reselectConfirm')],
        confirmShow: true
      })
      if (result !== 'confirm') return
      failureKey = 'database.reselectSaveFailed'
      await persist()
      if (runtime.isProgressing) {
        errorKey.value = 'import.waitForTask'
        return
      }
      failureKey = 'database.reselectFailed'
      const response = await window.electron.ipcRenderer.invoke('reSelectLibrary')
      if (!response.ok) {
        errorKey.value = 'database.reselectRelocating'
        return
      }
      closeImmediately()
    } catch {
      errorKey.value = failureKey
    } finally {
      reselecting.value = false
    }
  }

  return {
    currentLibraryPathText,
    reselecting,
    reselectError: errorKey,
    openCurrentLibraryInExplorer: openInExplorer,
    reSelectLibrary: reselect
  }
}
