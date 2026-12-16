import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import { formatAnalysisRuntimeBytes } from '@renderer/utils/analysisRuntimeDownloadUi'

type DemucsUltraModelManagerState = {
  status: 'idle' | 'available' | 'downloading' | 'extracting' | 'ready' | 'failed'
  archiveSize: number
}

export type DemucsUltraModelManagerInfo = {
  archiveSize: number
  installedSize: number
  alreadyAvailable: boolean
  error: string
  state: DemucsUltraModelManagerState
}

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error || '')

const parseUltraModelInfo = (value: unknown): DemucsUltraModelManagerInfo | null => {
  if (!value || typeof value !== 'object') return null
  const source = value as Record<string, unknown>
  const stateRaw = source.state
  if (!stateRaw || typeof stateRaw !== 'object') return null
  const stateSource = stateRaw as Record<string, unknown>
  const status = stateSource.status
  if (
    status !== 'idle' &&
    status !== 'available' &&
    status !== 'downloading' &&
    status !== 'extracting' &&
    status !== 'ready' &&
    status !== 'failed'
  ) {
    return null
  }
  return {
    archiveSize: Math.max(0, Number(source.archiveSize) || 0),
    installedSize: Math.max(0, Number(source.installedSize) || 0),
    alreadyAvailable: source.alreadyAvailable === true,
    error: typeof source.error === 'string' ? source.error.trim() : '',
    state: {
      status,
      archiveSize: Math.max(0, Number(stateSource.archiveSize) || 0)
    }
  }
}

export const useUltraStemModel = () => {
  const info = ref<DemucsUltraModelManagerInfo | null>(null)
  const loading = ref(true)
  const loadError = ref(false)
  const removing = ref(false)
  let removePending = false
  let mounted = false
  let refreshRevision = 0

  const statusText = computed(() => {
    if (loading.value && !info.value) return t('settings.ultraStemModel.statusChecking')
    if (loadError.value && !info.value) return t('settings.ultraStemModel.statusUnavailable')
    if (!info.value) return t('settings.ultraStemModel.statusChecking')
    if (info.value.alreadyAvailable) {
      return t('settings.ultraStemModel.statusInstalled', {
        size: formatAnalysisRuntimeBytes(info.value.installedSize)
      })
    }
    if (info.value.error) return t('settings.ultraStemModel.statusUnavailable')
    return t('settings.ultraStemModel.statusNotInstalled')
  })

  const refresh = async () => {
    const revision = ++refreshRevision
    loading.value = true
    loadError.value = false
    try {
      const response = await window.electron.ipcRenderer.invoke('demucs-model:get-ultra-status')
      if (!mounted || revision !== refreshRevision) return
      const parsed = parseUltraModelInfo(response)
      info.value = parsed
      loadError.value = !parsed || Boolean(parsed.error)
    } catch {
      if (!mounted || revision !== refreshRevision) return
      info.value = null
      loadError.value = true
    } finally {
      if (mounted && revision === refreshRevision) loading.value = false
    }
  }

  const handleDownloadState = (_event: unknown, payload: unknown) => {
    if (!mounted || !payload || typeof payload !== 'object') return
    const source = payload as Record<string, unknown>
    const status = source.status
    if (
      status !== 'idle' &&
      status !== 'available' &&
      status !== 'downloading' &&
      status !== 'extracting' &&
      status !== 'ready' &&
      status !== 'failed'
    ) {
      return
    }
    refreshRevision += 1
    loading.value = false
    const archiveSize = Math.max(0, Number(source.archiveSize) || 0)
    info.value = {
      archiveSize: archiveSize || info.value?.archiveSize || 0,
      installedSize: status === 'ready' ? archiveSize : info.value?.installedSize || 0,
      alreadyAvailable: status === 'ready',
      error: typeof source.error === 'string' ? source.error.trim() : '',
      state: { status, archiveSize }
    }
    if (status === 'ready') void refresh()
  }

  const remove = async () => {
    if (!info.value?.alreadyAvailable || removing.value || removePending) return
    const opener =
      typeof document !== 'undefined' &&
      typeof HTMLElement !== 'undefined' &&
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    removePending = true
    try {
      const confirmed = await confirm({
        confirmText: t('settings.ultraStemModel.removeButton'),
        title: t('common.warning'),
        content: [
          t('settings.ultraStemModel.removeConfirmLine1', {
            size: formatAnalysisRuntimeBytes(info.value.installedSize)
          }),
          t('settings.ultraStemModel.removeConfirmLine2')
        ],
        destructive: true,
        confirmOnEnter: false,
        textAlign: 'left',
        innerWidth: 560,
        innerHeight: 0
      })
      if (confirmed !== 'confirm' || !mounted) return

      removing.value = true
      const result = await window.electron.ipcRenderer.invoke('demucs-model:remove-ultra')
      removing.value = false
      if (!mounted) return
      if (result?.busy === true) {
        await confirm({
          title: t('common.setting'),
          content: [t('settings.ultraStemModel.removeBusy')],
          confirmShow: false
        })
        return
      }
      if (result?.removedModel !== true) {
        await confirm({
          title: t('common.error'),
          content: [t('settings.ultraStemModel.removeFailed')],
          confirmShow: false
        })
        return
      }
      await refresh()
    } catch (error) {
      removing.value = false
      if (mounted) {
        await confirm({
          title: t('common.error'),
          content: [t('settings.ultraStemModel.removeFailed'), getErrorMessage(error)],
          confirmShow: false
        })
      }
    } finally {
      removePending = false
      removing.value = false
      if (mounted && opener && typeof document !== 'undefined') {
        await nextTick()
        if (
          mounted &&
          document.activeElement === document.body &&
          opener.isConnected &&
          !opener.matches(':disabled')
        ) {
          opener.focus({ preventScroll: true })
        }
      }
    }
  }

  onMounted(() => {
    mounted = true
    void refresh()
    window.electron.ipcRenderer.on('demucs-model-download-state', handleDownloadState)
  })

  onUnmounted(() => {
    mounted = false
    refreshRevision += 1
    window.electron.ipcRenderer.removeListener('demucs-model-download-state', handleDownloadState)
  })

  return {
    ultraModelInfo: info,
    ultraModelStatusText: statusText,
    ultraModelLoading: loading,
    ultraModelLoadError: loadError,
    ultraModelRemoving: removing,
    refreshUltraModelInfo: refresh,
    removeUltraModel: remove
  }
}
