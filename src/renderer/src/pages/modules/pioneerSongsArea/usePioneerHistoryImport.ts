import { runSetCueImport } from '@renderer/utils/setCueSelection'
import { onUnmounted, ref } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import selectSongList from '@renderer/components/selectSongListDialog'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import {
  deletePioneerUsbHistory,
  type PioneerUsbHistorySource
} from '@renderer/utils/pioneerUsbHistory'
import type {
  PioneerHistoryImportRequest,
  PioneerHistoryImportResult
} from '@shared/pioneerUsbHistory'

type Preview = Extract<PioneerHistoryImportResult, { status: 'preview' }>

const readOrImportHistory = (request: PioneerHistoryImportRequest) =>
  window.electron.ipcRenderer.invoke(
    'pioneer-device-library:import-history',
    request
  ) as Promise<PioneerHistoryImportResult>

const showError = (error: unknown) =>
  confirm({
    title: t('pioneer.historyImportFailed'),
    content: [
      (error instanceof Error ? error.message : String(error)).replace(
        /^Error invoking remote method 'pioneer-device-library:import-history': (?:Error: )?/,
        ''
      )
    ],
    confirmShow: false
  })

async function acceptPreview(preview: Preview, changed = false) {
  const count = preview.rowKeys.length - preview.missing.length
  if (count > 0 && !preview.missing.length && !changed) return true
  const result = await confirm({
    title: t('library.addToSet'),
    content: [
      ...(changed ? [t('pioneer.historyChanged', { count: preview.rowKeys.length })] : []),
      ...(preview.missing.length || !count
        ? [
            t(count ? 'pioneer.historyMissingSummary' : 'pioneer.historyNoneAvailable', {
              count,
              missing: preview.missing.length
            })
          ]
        : []),
      ...preview.missing.map(
        ({ position, name }) => `${position}. ${name || t('pioneer.historyUnknownTrack')}`
      )
    ],
    confirmShow: count > 0,
    confirmText: preview.missing.length
      ? t('pioneer.historyImportAvailable', { count })
      : t('library.addToSet'),
    textAlign: 'left'
  })
  return count > 0 && result === 'confirm'
}

let activeHistoryImport = false

export function usePioneerHistoryImport(runtime: ReturnType<typeof useRuntimeStore>) {
  const busy = ref(false)
  const message = ref('')
  let messageTimer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  onUnmounted(() => {
    disposed = true
    clearTimeout(messageTimer)
  })

  async function addHistoryToSet(source: PioneerUsbHistorySource) {
    if (
      activeHistoryImport ||
      busy.value ||
      runtime.isProgressing ||
      runtime.selectSongListDialogShow
    ) {
      return
    }
    activeHistoryImport = true
    busy.value = true
    clearTimeout(messageTimer)
    message.value = ''
    try {
      const { rootPath, libraryType, playlistId } = source
      const request = { rootPath, libraryType, playlistId }
      const initial = await readOrImportHistory(request)
      if (disposed) return
      if (initial.status !== 'preview' || !(await acceptPreview(initial))) return
      if (disposed || runtime.isProgressing || runtime.selectSongListDialogShow) return
      const target = await selectSongList({ libraryName: 'SetLibrary', actionMode: 'copy' })
      if (disposed || target === 'cancel' || runtime.isProgressing) return

      const targetNode = libraryUtils.getLibraryTreeByUUID(target.uuid)
      if (targetNode?.type !== 'setList') {
        await showError(t('library.setDestinationUnavailable'))
        return
      }

      runtime.isProgressing = true
      try {
        let preview = initial
        for (;;) {
          const result = await runSetCueImport<
            Exclude<PioneerHistoryImportResult, { status: 'choose-cues' }>
          >((cueAnswer) =>
            readOrImportHistory({
              ...(cueAnswer ? { cueAnswer } : {}),
              ...request,
              playlistUuid: target.uuid,
              expectedRows: preview.rowKeys,
              acceptedMissingRows: preview.missing.map(({ rowKey }) => rowKey)
            })
          )
          if (!result) break
          if (result.status === 'destination-unavailable') {
            if (!disposed) await showError(t('library.setDestinationUnavailable'))
            break
          }
          if (result.status === 'imported') {
            emitter.emit('playlistContentChanged', { uuids: [target.uuid] })
            emitter.emit('setList/itemsChanged', { uuids: [target.uuid] })
            const summaryText = t('pioneer.historyImportedSummary', {
              name: targetNode.dirName,
              count: result.count
            })
            if (!disposed) {
              message.value = summaryText
              messageTimer = setTimeout(() => {
                if (!disposed) message.value = ''
              }, 3200)
            }
            if (!disposed && result.completeHistory) {
              await deletePioneerUsbHistory(runtime, source, result.completeHistory.name, {
                summary: summaryText,
                count: result.count,
                entriesHash: result.completeHistory.entriesHash
              })
            }
            break
          }
          if (disposed) break
          const changed =
            result.rowKeys.length !== preview.rowKeys.length ||
            result.rowKeys.some((key, index) => key !== preview.rowKeys[index])
          if (!(await acceptPreview(result, changed))) break
          if (disposed) break
          preview = result
        }
      } finally {
        runtime.isProgressing = false
      }
    } catch (error) {
      if (!disposed) await showError(error)
    } finally {
      activeHistoryImport = false
      busy.value = false
    }
  }

  return { busy, message, addHistoryToSet }
}
