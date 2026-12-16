import { onMounted, onUnmounted, ref } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import type { SettingDialogRuntimeStore } from './context'

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error || '')

const translateMaybeKey = (message: unknown): string => t(String(message || ''))

export const useFingerprintLibrary = (runtime: SettingDialogRuntimeStore) => {
  const songFingerprintListLength = ref(0)
  const clearing = ref(false)
  let mounted = true

  const refresh = async () => {
    try {
      const length = (await window.electron.ipcRenderer.invoke(
        'getSongFingerprintListLength'
      )) as number
      if (mounted) songFingerprintListLength.value = length
    } catch (error) {
      console.error('获取指纹库长度失败:', error)
      if (mounted) songFingerprintListLength.value = 0
    }
  }

  const clear = async () => {
    if (clearing.value) return
    clearing.value = true
    try {
      if (runtime.isProgressing) {
        await confirm({
          title: t('common.setting'),
          content: [t('import.waitForTask')],
          confirmShow: false
        })
        return
      }

      const result = await confirm({
        confirmText: t('fingerprints.clear'),
        title: t('common.warning'),
        content: [t('fingerprints.confirmClear')],
        destructive: true,
        confirmOnEnter: false
      })
      if (result !== 'confirm' || !mounted) return

      const response = await window.electron.ipcRenderer.invoke('clearTracksFingerprintLibrary')
      if (response && response.success) {
        await refresh()
        if (!mounted) return
        await confirm({
          title: t('common.setting'),
          content: [t('fingerprints.clearCompleted')],
          confirmShow: false
        })
      } else if (mounted) {
        await confirm({
          title: t('common.setting'),
          content: [t('fingerprints.clearFailed'), translateMaybeKey(response?.message || '')],
          confirmShow: false
        })
      }
    } catch (error) {
      if (mounted) {
        await confirm({
          title: t('common.setting'),
          content: [t('fingerprints.clearFailed'), translateMaybeKey(getErrorMessage(error))],
          confirmShow: false
        })
      }
    } finally {
      clearing.value = false
    }
  }

  onMounted(() => {
    mounted = true
    void refresh()
  })

  onUnmounted(() => {
    mounted = false
  })

  return {
    songFingerprintListLength,
    clearingFingerprintLibrary: clearing,
    refreshFingerprintLibraryLength: refresh,
    clearTracksFingerprintLibrary: clear
  }
}
