import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import emitter from './mitt'
import type {
  PioneerUsbWritePreview,
  PioneerUsbWriteRequest,
  PioneerUsbWriteResponse,
  PioneerUsbWriteSummary
} from '@shared/pioneerUsbWrite'
import { requiresPioneerUsbDeleteConfirmation } from '@shared/pioneerUsbWrite'

export const showPioneerUsbWriteError = async (
  error: unknown,
  title = t('pioneerUsb.failureTitle')
) => {
  await confirm({
    title,
    content: [error instanceof Error ? error.message : String(error)],
    confirmShow: false,
    innerWidth: 660,
    innerHeight: 0,
    textAlign: 'left',
    canCopyText: true
  })
}

/** Prepare every edit, but interrupt the normal interaction only for actual deletion. */
export const prepareAndApplyPioneerUsbWrite = async (
  request: PioneerUsbWriteRequest,
  operationLabel: string,
  options: { deviceName?: string; afterImport?: { summary: string; count: number } } = {}
): Promise<PioneerUsbWriteSummary | null> => {
  try {
    if (!requiresPioneerUsbDeleteConfirmation(request.operation.kind)) {
      const response = (await window.electron.ipcRenderer.invoke(
        'pioneer-device-library:write',
        JSON.parse(JSON.stringify(request))
      )) as PioneerUsbWriteResponse
      if (!response.ok) throw new Error(response.error)
      return response.result
    }
    const confirmDelete = (title: string, content: string[], keepByDefault = false) =>
      confirm({
        title,
        content: [...content, t('pioneerUsb.keepConnected')],
        innerWidth: 700,
        innerHeight: 0,
        textAlign: 'left',
        confirmText: t(keepByDefault ? 'pioneer.deleteUsbHistory' : 'common.delete'),
        destructive: true,
        ...(keepByDefault && { cancelText: t('pioneer.keepHistory'), confirmOnEnter: false })
      })
    const { afterImport, deviceName } = options
    const deviceLabel = t('pioneerUsb.previewDevice', { device: deviceName || request.rootPath })
    if (afterImport) {
      if (request.operation.kind !== 'delete-history' || !request.operation.expectedEntriesHash) {
        throw new Error('缺少已导入的演出历史')
      }
      const approved = await confirmDelete(
        t('pioneer.historyImportSucceeded'),
        [
          afterImport.summary,
          operationLabel,
          deviceLabel,
          t('pioneer.deleteHistoryScope', { count: afterImport.count })
        ],
        true
      )
      if (approved !== 'confirm') return null
    }
    const prepared = (await window.electron.ipcRenderer.invoke(
      'pioneer-device-library:prepare-write',
      JSON.parse(JSON.stringify(request))
    )) as PioneerUsbWriteResponse<PioneerUsbWritePreview>
    if (!prepared.ok) throw new Error(prepared.error)
    const { token, summary } = prepared.result
    if (!afterImport) {
      const approved = await confirmDelete(
        t(summary.deletedHistory ? 'pioneer.deleteHistory' : 'common.delete'),
        [
          operationLabel,
          deviceLabel,
          ...(summary.deletedHistory
            ? [t('pioneer.deleteHistoryScope', { count: summary.deletedHistory.trackCount })]
            : [
                t('pioneerUsb.previewTracks', { count: summary.deletedTrackCount }),
                t('pioneerUsb.previewShared', { count: summary.preservedSharedFileCount }),
                t('pioneerUsb.deleteWarning')
              ])
        ]
      )
      if (approved !== 'confirm') return null
    }
    const applied = (await window.electron.ipcRenderer.invoke(
      'pioneer-device-library:apply-write',
      token
    )) as PioneerUsbWriteResponse
    if (!applied.ok) throw new Error(applied.error)
    if (applied.result.deletedTrackFilePaths?.length)
      emitter.emit('pioneerUsb/tracks-deleted', {
        rootPath: request.rootPath,
        filePaths: applied.result.deletedTrackFilePaths
      })
    return applied.result
  } catch (error) {
    await showPioneerUsbWriteError(error)
    return null
  }
}
