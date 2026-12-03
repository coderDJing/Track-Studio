import { t } from '@renderer/utils/translate'
import { uniqueRendererFilePaths } from '@renderer/utils/filePathComparison'
import { fingerprintErrorLabel } from '@renderer/utils/fingerprintUi'
import { useRuntimeStore } from '@renderer/stores/runtime'
import confirm from '@renderer/components/confirmDialog'

type FingerprintActionOrigin = 'player' | 'selection' | 'playlist' | 'rekordboxLibrary'

interface AnalyzeOptions {
  origin?: FingerprintActionOrigin
}

export const analyzeFingerprintsForPaths = async (
  filePaths: string[],
  options?: AnalyzeOptions
) => {
  const runtime = useRuntimeStore()
  const normalized = uniqueRendererFilePaths(filePaths)

  if (normalized.length === 0) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('fingerprints.noTracksSelected')],
      confirmShow: false
    })
    return
  }

  if (runtime.isProgressing) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('import.waitForTask')],
      confirmShow: false
    })
    return
  }

  runtime.isProgressing = true
  try {
    await window.electron.ipcRenderer.invoke('fingerprints:addExistingFromPaths', {
      filePaths: normalized,
      origin: options?.origin || 'selection'
    })
  } catch (error) {
    await confirm({
      title: t('common.error'),
      content: [fingerprintErrorLabel(error)],
      confirmShow: false
    })
  } finally {
    runtime.isProgressing = false
  }
}

export default analyzeFingerprintsForPaths
